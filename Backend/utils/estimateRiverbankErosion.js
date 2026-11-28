const { fromUrl } = require('geotiff');
const proj4 = require('proj4');

const stacSearchUrl = 'https://earth-search.aws.element84.com/v1/search';
const kakumaBounds = [34.6, 3.5, 35.1, 4.0];
const analysisRadiusMeters = 250;
const pixelSizeMeters = 10;
const analysisPixels = (analysisRadiusMeters * 2) / pixelSizeMeters;
const lowRateThreshold = 10;
const highRateThreshold = 20;
const daysPerYear = 365.25;
const dayMilliseconds = 24 * 60 * 60 * 1000;
const catalogRequestAttempts = 5;
const catalogRetryDelayMs = 500;
const retryableNetworkErrorCodes = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function formatDate(date) {
  return date.toISOString().slice(0, 10);
}

function isRetryableNetworkError(error) {
  const code = error?.cause?.code || error?.code;
  return retryableNetworkErrorCodes.has(code) || error?.name === 'TimeoutError';
}

function waitForCatalogRetry(attempt) {
  return new Promise((resolve) => setTimeout(resolve, catalogRetryDelayMs * 2 ** attempt));
}

async function retryTransientNetworkOperation(operation) {
  for (let attempt = 0; attempt < catalogRequestAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!isRetryableNetworkError(error) || attempt === catalogRequestAttempts - 1) {
        throw error;
      }

      await waitForCatalogRetry(attempt);
    }
  }

  throw new Error('Sentinel-2 imagery request failed after all retry attempts.');
}

async function fetchWithRetry(
  url,
  options,
  fetchImplementation = fetch,
  readResponse = (response) => response
) {
  for (let attempt = 0; attempt < catalogRequestAttempts; attempt += 1) {
    let response;

    try {
      response = await fetchImplementation(url, {
        ...options,
        signal: AbortSignal.timeout(20000),
      });
    } catch (error) {
      if (!isRetryableNetworkError(error) || attempt === catalogRequestAttempts - 1) {
        throw error;
      }

      await waitForCatalogRetry(attempt);
      continue;
    }

    const shouldRetry = response.status === 408 ||
      response.status === 429 ||
      response.status >= 500;
    if (shouldRetry && attempt < catalogRequestAttempts - 1) {
      await response.body?.cancel();
      await waitForCatalogRetry(attempt);
      continue;
    }

    try {
      return await readResponse(response);
    } catch (error) {
      if (!isRetryableNetworkError(error) || attempt === catalogRequestAttempts - 1) {
        throw error;
      }

      await waitForCatalogRetry(attempt);
    }
  }

  throw new Error('Sentinel-2 catalog request failed after all retry attempts.');
}

function pointInRing(longitude, latitude, ring) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const [currentLongitude, currentLatitude] = ring[index];
    const [previousLongitude, previousLatitude] = ring[previous];
    const crossesLatitude = (currentLatitude > latitude) !== (previousLatitude > latitude);
    const intersectionLongitude = ((previousLongitude - currentLongitude) *
      (latitude - currentLatitude)) / (previousLatitude - currentLatitude) + currentLongitude;
    if (crossesLatitude && longitude < intersectionLongitude) {
      inside = !inside;
    }
  }
  return inside;
}

function geometryContainsPoint(geometry, longitude, latitude) {
  if (!geometry) {
    return false;
  }

  const polygons = geometry.type === 'Polygon'
    ? [geometry.coordinates]
    : geometry.type === 'MultiPolygon'
      ? geometry.coordinates
      : [];

  return polygons.some((rings) =>
    rings.length > 0 &&
    pointInRing(longitude, latitude, rings[0]) &&
    !rings.slice(1).some((ring) => pointInRing(longitude, latitude, ring))
  );
}

function createDateWindows(now = new Date()) {
  const recentEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  const recentStart = new Date(recentEnd.getTime() - 29 * dayMilliseconds);
  const baselineEnd = new Date(recentEnd.getTime() - daysPerYear * dayMilliseconds);
  const baselineStart = new Date(recentStart.getTime() - daysPerYear * dayMilliseconds);

  return [
    { start: baselineStart, end: baselineEnd },
    { start: recentStart, end: recentEnd },
  ];
}

async function findScene(longitude, latitude, window) {
  const result = await fetchWithRetry(stacSearchUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      collections: ['sentinel-2-l2a'],
      bbox: kakumaBounds,
      datetime: `${formatDate(window.start)}T00:00:00Z/${formatDate(window.end)}T23:59:59Z`,
      limit: 100,
      query: { 'eo:cloud_cover': { lt: 40 } },
      sortby: [{ field: 'properties.eo:cloud_cover', direction: 'asc' }],
    }),
  }, fetch, async (response) => {
    if (!response.ok) {
      return { ok: false, status: response.status };
    }
    return { ok: true, data: await response.json() };
  });

  if (!result.ok) {
    throw new Error(`Sentinel-2 catalog request failed (${result.status}).`);
  }

  const items = result.data.features || [];
  const scene = items
    .filter((item) =>
      geometryContainsPoint(item.geometry, longitude, latitude) &&
      item.assets?.green?.href &&
      item.assets?.nir?.href &&
      item.assets?.scl?.href &&
      Number.isFinite(item.properties?.['proj:epsg'])
    )
    .sort((first, second) =>
      (first.properties['eo:cloud_cover'] || 0) - (second.properties['eo:cloud_cover'] || 0)
    )[0];

  if (!scene) {
    const error = new Error('No suitable cloud-filtered Sentinel-2 scene covers this location and date window.');
    error.statusCode = 422;
    throw error;
  }

  return scene;
}

function createAnalysisGrid(projectedX, projectedY) {
  const width = analysisPixels;
  const height = analysisPixels;
  return {
    left: Math.floor((projectedX - analysisRadiusMeters) / pixelSizeMeters) * pixelSizeMeters,
    top: Math.ceil((projectedY + analysisRadiusMeters) / pixelSizeMeters) * pixelSizeMeters,
    width,
    height,
  };
}

function getRasterWindow(image, grid, pixelSize) {
  const [originX, originY] = image.getOrigin();
  const [resolutionX, resolutionY] = image.getResolution();
  const colStart = Math.floor((grid.left - originX) / resolutionX);
  const colEnd = Math.ceil((grid.left + grid.width * pixelSize - originX) / resolutionX);
  const rowStart = Math.floor((grid.top - originY) / resolutionY);
  const rowEnd = Math.ceil((grid.top - grid.height * pixelSize - originY) / resolutionY);
  const window = [
    Math.max(0, Math.min(colStart, colEnd)),
    Math.max(0, Math.min(rowStart, rowEnd)),
    Math.min(image.getWidth(), Math.max(colStart, colEnd)),
    Math.min(image.getHeight(), Math.max(rowStart, rowEnd)),
  ];

  return window[2] > window[0] && window[3] > window[1] ? window : null;
}

function sampleRaster(image, raster, window, x, y) {
  const [originX, originY] = image.getOrigin();
  const [resolutionX, resolutionY] = image.getResolution();
  const column = Math.floor((x - originX) / resolutionX) - window[0];
  const row = Math.floor((y - originY) / resolutionY) - window[1];
  if (column < 0 || column >= window[2] - window[0] ||
      row < 0 || row >= window[3] - window[1]) {
    return null;
  }

  return raster[row * (window[2] - window[0]) + column];
}

function classifyErosionRate(rate) {
  return rate < lowRateThreshold ? 'Low' : rate <= highRateThreshold ? 'Medium' : 'High';
}

function projectRainfallAdjustedErosionRate(
  observedRateMetersPerYear,
  forecastRainfallMm,
  historicalAverageRainfallMm,
  periodDays
) {
  if (
    !Number.isFinite(observedRateMetersPerYear) ||
    observedRateMetersPerYear < 0 ||
    !Number.isFinite(forecastRainfallMm) ||
    forecastRainfallMm < 0 ||
    !Number.isFinite(historicalAverageRainfallMm) ||
    historicalAverageRainfallMm <= 0 ||
    !Number.isFinite(periodDays) ||
    periodDays <= 0
  ) {
    return null;
  }

  const rainfallAdjustmentFactor = forecastRainfallMm / historicalAverageRainfallMm;
  const expectedRateMetersPerYear = observedRateMetersPerYear * rainfallAdjustmentFactor;

  return {
    rainfallAdjustmentFactor,
    expectedRateMetersPerYear,
    expectedChangeMeters: expectedRateMetersPerYear * periodDays / daysPerYear,
    expectedRateLevel: classifyErosionRate(expectedRateMetersPerYear),
  };
}

function projectRainfallAdjustedErosionByDay(
  observedRateMetersPerYear,
  forecastDaily,
  historicalAverageRainfallMm
) {
  if (
    !Number.isFinite(observedRateMetersPerYear) ||
    observedRateMetersPerYear < 0 ||
    !Array.isArray(forecastDaily) ||
    forecastDaily.length === 0 ||
    forecastDaily.some((day) =>
      !day ||
      typeof day.date !== 'string' ||
      !Number.isFinite(day.precipitationMm) ||
      day.precipitationMm < 0
    ) ||
    !Number.isFinite(historicalAverageRainfallMm) ||
    historicalAverageRainfallMm <= 0
  ) {
    return null;
  }

  let cumulativeRainfallMm = 0;
  return forecastDaily.map(({ date, precipitationMm }) => {
    cumulativeRainfallMm += precipitationMm;
    return {
      date,
      cumulativeRainfallMm,
      projectedWideningMeters: observedRateMetersPerYear *
        forecastDaily.length / daysPerYear *
        cumulativeRainfallMm / historicalAverageRainfallMm,
    };
  });
}

function combineErosionAndProximityRisk(erosionRateLevel, proximityLevel) {
  const rank = { Low: 1, Medium: 2, High: 3 };
  return rank[erosionRateLevel] >= rank[proximityLevel] ? erosionRateLevel : proximityLevel;
}

async function readWaterMask(scene, longitude, latitude, grid) {
  return retryTransientNetworkOperation(async () => {
    const epsg = scene.properties['proj:epsg'];
    const [projectedX, projectedY] = proj4('EPSG:4326', `EPSG:${epsg}`, [longitude, latitude]);
    const [greenTiff, nirTiff, sclTiff] = await Promise.all(
      ['green', 'nir', 'scl'].map((band) =>
        fromUrl(scene.assets[band].href, {}, AbortSignal.timeout(30000))
      )
    );
    const [greenImage, nirImage, sclImage] = await Promise.all([
      greenTiff.getImage(),
      nirTiff.getImage(),
      sclTiff.getImage(),
    ]);
    const greenWindow = getRasterWindow(greenImage, grid, pixelSizeMeters);
    const nirWindow = getRasterWindow(nirImage, grid, pixelSizeMeters);
    const sclWindow = getRasterWindow(sclImage, grid, pixelSizeMeters * 2);

    if (!greenWindow || !nirWindow || !sclWindow) {
      const error = new Error('Sentinel-2 imagery does not cover the riverbank analysis window.');
      error.statusCode = 422;
      throw error;
    }

    const [greenRasters, nirRasters, sclRasters] = await Promise.all([
      greenImage.readRasters({ window: greenWindow }),
      nirImage.readRasters({ window: nirWindow }),
      sclImage.readRasters({ window: sclWindow }),
    ]);
    const water = new Uint8Array(grid.width * grid.height);
    const valid = new Uint8Array(grid.width * grid.height);

    for (let row = 0; row < grid.height; row += 1) {
      for (let column = 0; column < grid.width; column += 1) {
        const index = row * grid.width + column;
        const x = grid.left + (column + 0.5) * pixelSizeMeters;
        const y = grid.top - (row + 0.5) * pixelSizeMeters;
        const green = sampleRaster(greenImage, greenRasters[0], greenWindow, x, y);
        const nir = sampleRaster(nirImage, nirRasters[0], nirWindow, x, y);
        const scl = sampleRaster(sclImage, sclRasters[0], sclWindow, x, y);
        if (green === null || nir === null || scl === null ||
            ![4, 5, 6].includes(scl) || green + nir <= 0) {
          continue;
        }

        valid[index] = 1;
        water[index] = (green - nir) / (green + nir) > 0.05 ? 1 : 0;
      }
    }

    return { water, valid };
  });
}

function measureBanklineChange(baseline, recent, grid, baselineDate, recentDate) {
  let erodedPixels = 0;
  let validPixels = 0;
  let baselineWaterPixels = 0;
  let recentWaterPixels = 0;
  let boundaryEdges = 0;

  for (let row = 0; row < grid.height; row += 1) {
    for (let column = 0; column < grid.width; column += 1) {
      const index = row * grid.width + column;
      if (!baseline.valid[index] || !recent.valid[index]) {
        continue;
      }

      validPixels += 1;
      baselineWaterPixels += baseline.water[index] ? 1 : 0;
      recentWaterPixels += recent.water[index] ? 1 : 0;
      if (!baseline.water[index] && recent.water[index]) {
        erodedPixels += 1;
      }

      if (!recent.water[index]) {
        continue;
      }

      const neighbors = [
        row > 0 ? index - grid.width : -1,
        row < grid.height - 1 ? index + grid.width : -1,
        column > 0 ? index - 1 : -1,
        column < grid.width - 1 ? index + 1 : -1,
      ];
      boundaryEdges += neighbors.filter((neighbor) =>
        neighbor >= 0 && recent.valid[neighbor] && !recent.water[neighbor]
      ).length;
    }
  }

  const banklineLengthMeters = boundaryEdges * pixelSizeMeters;
  if (validPixels < grid.width * grid.height * 0.25) {
    const error = new Error('Not enough clear satellite imagery to estimate erosion at this location.');
    error.statusCode = 422;
    throw error;
  }
  if (banklineLengthMeters === 0) {
    const error = new Error(
      `No riverbank waterline was detected within 250 m of this location in the selected satellite scenes (${baselineWaterPixels} baseline and ${recentWaterPixels} recent water pixels).`
    );
    error.statusCode = 422;
    throw error;
  }

  const elapsedYears = (Date.parse(recentDate) - Date.parse(baselineDate)) /
    (daysPerYear * dayMilliseconds);
  const erodedAreaSquareMeters = erodedPixels * pixelSizeMeters * pixelSizeMeters;
  const erosionRateMetersPerYear = erodedAreaSquareMeters / banklineLengthMeters / elapsedYears;

  return {
    erosionRateMetersPerYear,
    erosionRateLevel: classifyErosionRate(erosionRateMetersPerYear),
    erodedAreaSquareMeters,
    banklineLengthMeters,
    validPixels,
  };
}

async function estimateRiverbankErosion(longitude, latitude) {
  const windows = createDateWindows();
  const [baselineScene, recentScene] = await Promise.all(
    windows.map((window) => findScene(longitude, latitude, window))
  );
  const epsg = recentScene.properties['proj:epsg'];
  if (baselineScene.properties['proj:epsg'] !== epsg) {
    const error = new Error('Sentinel-2 comparison scenes use incompatible projections.');
    error.statusCode = 422;
    throw error;
  }

  const [projectedX, projectedY] = proj4('EPSG:4326', `EPSG:${epsg}`, [longitude, latitude]);
  const grid = createAnalysisGrid(projectedX, projectedY);
  const [baselineMask, recentMask] = await Promise.all([
    readWaterMask(baselineScene, longitude, latitude, grid),
    readWaterMask(recentScene, longitude, latitude, grid),
  ]);
  const baselineDate = baselineScene.properties.datetime;
  const recentDate = recentScene.properties.datetime;
  const measurement = measureBanklineChange(
    baselineMask,
    recentMask,
    grid,
    baselineDate,
    recentDate
  );

  return {
    ...measurement,
    baselineDate: baselineDate.slice(0, 10),
    recentDate: recentDate.slice(0, 10),
    periodMonths: 12,
    resolutionMeters: pixelSizeMeters,
    thresholdsMetersPerYear: { medium: lowRateThreshold, high: highRateThreshold },
    method: 'Sentinel-2 NDWI waterline change estimate',
    advisory: 'Screening estimate from two cloud-masked 10 m waterline snapshots; seasonal water-level changes and classification uncertainty mean this is not a surveyed erosion rate.',
  };
}

module.exports = {
  classifyErosionRate,
  combineErosionAndProximityRisk,
  estimateRiverbankErosion,
  fetchWithRetry,
  measureBanklineChange,
  projectRainfallAdjustedErosionRate,
  projectRainfallAdjustedErosionByDay,
  retryTransientNetworkOperation,
};

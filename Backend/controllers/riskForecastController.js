const {
  combineErosionAndProximityRisk,
  estimateRiverbankErosion,
  projectRainfallAdjustedErosionByDay,
  projectRainfallAdjustedErosionRate,
} = require('../utils/estimateRiverbankErosion');

const kakuma = { latitude: 3.7167, longitude: 34.8667 };
const kakumaBounds = { south: 3.5, west: 34.6, north: 4.0, east: 35.1 };
const forecastDays = 90;
const cacheDurationMs = 6 * 60 * 60 * 1000;
let cachedForecast;
let forecastRequest;

function shiftDateByYears(dateString, years) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() - years);
  return date.toISOString().slice(0, 10);
}

async function fetchSeasonalForecast() {
  const url = new URL('https://seasonal-api.open-meteo.com/v1/seasonal');
  url.searchParams.set('latitude', String(kakuma.latitude));
  url.searchParams.set('longitude', String(kakuma.longitude));
  url.searchParams.set('daily', 'precipitation_sum');
  url.searchParams.set('models', 'ecmwf_seas5');
  url.searchParams.set('forecast_days', String(forecastDays));
  url.searchParams.set('timezone', 'Africa/Nairobi');

  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok) {
    throw new Error(`Seasonal forecast request failed (${response.status}).`);
  }

  const data = await response.json();
  const dates = data.daily?.time;
  const precipitation = data.daily?.precipitation_sum;
  if (!Array.isArray(dates) || !Array.isArray(precipitation) ||
      dates.length !== forecastDays || precipitation.length !== forecastDays) {
    throw new Error('Seasonal forecast returned an incomplete 90-day precipitation outlook.');
  }

  return {
    source: 'ECMWF SEAS5 via Open-Meteo',
    resolutionKm: 36,
    daily: dates.map((date, index) => {
      const precipitationMm = precipitation[index];
      if (!Number.isFinite(precipitationMm)) {
        throw new Error(`Seasonal forecast precipitation is invalid for ${date}.`);
      }
      return { date, precipitationMm: Math.max(0, precipitationMm) };
    }),
  };
}

async function fetchHistoricalRainfallClimatology(forecast) {
  const forecastStartDate = forecast.daily[0].date;
  const forecastEndDate = forecast.daily[forecast.daily.length - 1].date;
  const archiveUrl = new URL('https://archive-api.open-meteo.com/v1/archive');
  archiveUrl.searchParams.set('latitude', String(kakuma.latitude));
  archiveUrl.searchParams.set('longitude', String(kakuma.longitude));
  archiveUrl.searchParams.set('start_date', shiftDateByYears(forecastStartDate, 5));
  archiveUrl.searchParams.set('end_date', shiftDateByYears(forecastEndDate, 1));
  archiveUrl.searchParams.set('daily', 'precipitation_sum');
  archiveUrl.searchParams.set('models', 'era5');
  archiveUrl.searchParams.set('timezone', 'Africa/Nairobi');

  const response = await fetch(archiveUrl, { signal: AbortSignal.timeout(20000) });
  if (!response.ok) {
    throw new Error(`Historical rainfall request failed (${response.status}).`);
  }

  const data = await response.json();
  const dates = data.daily?.time;
  const precipitation = data.daily?.precipitation_sum;
  if (!Array.isArray(dates) || !Array.isArray(precipitation) || dates.length !== precipitation.length) {
    throw new Error('Historical rainfall returned incomplete daily data.');
  }

  const rainfallByDate = new Map(dates.map((date, index) => [date, precipitation[index]]));
  const historicalPeriodTotals = [];
  const minimumValidDays = Math.ceil(forecast.daily.length * 0.9);

  for (let yearsBack = 1; yearsBack <= 5; yearsBack += 1) {
    const periodStart = shiftDateByYears(forecastStartDate, yearsBack);
    const periodEnd = shiftDateByYears(forecastEndDate, yearsBack);
    const periodValues = [...rainfallByDate]
      .filter(([date, value]) => date >= periodStart && date <= periodEnd && Number.isFinite(value))
      .map(([, value]) => value);

    if (periodValues.length >= minimumValidDays) {
      const periodTotal = periodValues.reduce((total, value) => total + Math.max(0, value), 0);
      historicalPeriodTotals.push(periodTotal / periodValues.length * forecast.daily.length);
    }
  }

  if (historicalPeriodTotals.length < 3) {
    throw new Error('At least three comparable historical rainfall seasons are required to project an erosion rate.');
  }

  return {
    source: 'ERA5 via Open-Meteo Archive',
    periodDays: forecast.daily.length,
    comparisonYears: historicalPeriodTotals.length,
    averageRainfallMm: historicalPeriodTotals.reduce((total, value) => total + value, 0) /
      historicalPeriodTotals.length,
  };
}

async function loadRiskForecastData() {
  if (cachedForecast && cachedForecast.expiresAt > Date.now()) {
    return cachedForecast.data;
  }

  if (forecastRequest) {
    return forecastRequest;
  }

  forecastRequest = (async () => {
    const forecast = await fetchSeasonalForecast();
    let historicalRainfall = null;
    let historicalRainfallError = null;

    try {
      historicalRainfall = await fetchHistoricalRainfallClimatology(forecast);
    } catch (error) {
      historicalRainfallError = error instanceof Error
        ? error.message
        : 'Historical rainfall data is unavailable.';
      console.error('Historical rainfall baseline unavailable:', historicalRainfallError);
    }

    const result = {
      location: 'Kakuma',
      thresholds: { mediumMmPerDay: 20, highMmPerDay: 50 },
      forecast,
      historicalRainfall,
      historicalRainfallError,
      advisory: 'Expected erosion is adjusted from the observed 12-month bankline rate by the forecast rainfall compared with the average rainfall for the same dates over the previous five seasons. This assumes erosion scales with rainfall and is a screening projection, not a locally calibrated forecast.',
    };

    cachedForecast = {
      data: result,
      expiresAt: Date.now() + cacheDurationMs,
    };

    return result;
  })();

  try {
    return await forecastRequest;
  } finally {
    forecastRequest = undefined;
  }
}

function respondWithForecastError(res, error, operation) {
  const statusCode = error.statusCode || 502;
  const message = error instanceof Error
    ? error.message
    : 'Risk forecast data is unavailable.';

  if (statusCode >= 500) {
    console.error(`${operation} failed (${statusCode}):`, error);
  }

  return res.status(statusCode).json({
    message,
  });
}

function parseCoordinate(value) {
  if (typeof value === 'number') {
    return value;
  }

  return typeof value === 'string' && value.trim() ? Number(value) : NaN;
}

function getRiverProximityRisk(distanceMeters) {
  return distanceMeters < 50 ? 'High' : 'Low';
}

async function getRiskForecast(req, res) {
  try {
    return res.json(await loadRiskForecastData());
  } catch (error) {
    return respondWithForecastError(res, error, 'Risk forecast request');
  }
}

async function getRiskAtLocation(req, res) {
  const latitudeInput = req.body?.latitude;
  const longitudeInput = req.body?.longitude;
  const latitude = parseCoordinate(latitudeInput);
  const longitude = parseCoordinate(longitudeInput);
  const riverDistanceMeters = parseCoordinate(req.body?.riverDistanceMeters);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    !Number.isFinite(riverDistanceMeters) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180 ||
    riverDistanceMeters < 0 ||
    riverDistanceMeters > 20000000
  ) {
    return res.status(400).json({
      message: 'Provide valid latitude, longitude, and riverbank distance measurements.',
    });
  }

  try {
    if (
      latitude < kakumaBounds.south ||
      latitude > kakumaBounds.north ||
      longitude < kakumaBounds.west ||
      longitude > kakumaBounds.east
    ) {
      return res.status(422).json({
        message: 'Satellite risk data is currently available only for Kakuma and nearby mapped areas.',
      });
    }

    const [erosionResult, forecastResult] = await Promise.allSettled([
      estimateRiverbankErosion(longitude, latitude),
      loadRiskForecastData(),
    ]);
    if (erosionResult.status === 'rejected') {
      throw erosionResult.reason;
    }

    const erosion = erosionResult.value;
    const forecastData = forecastResult.status === 'fulfilled' ? forecastResult.value : null;
    if (!forecastData) {
      const forecastError = forecastResult.reason instanceof Error
        ? forecastResult.reason.message
        : 'Seasonal rainfall forecast is unavailable.';
      console.error('Rainfall-adjusted erosion projection unavailable:', forecastError);
    }
    const riverProximityRiskLevel = getRiverProximityRisk(riverDistanceMeters);
    const riskLevel = combineErosionAndProximityRisk(
      erosion.erosionRateLevel,
      riverProximityRiskLevel
    );
    const forecastRainfallMm = forecastData?.forecast.daily.reduce(
      (total, day) => total + day.precipitationMm,
      0
    );
    const historicalAverageRainfallMm = forecastData?.historicalRainfall?.averageRainfallMm;
    const erosionProjection = projectRainfallAdjustedErosionRate(
      erosion.erosionRateMetersPerYear,
      forecastRainfallMm,
      historicalAverageRainfallMm,
      forecastData?.forecast.daily.length
    );
    const dailyErosionProjection = forecastData?.historicalRainfall
      ? projectRainfallAdjustedErosionByDay(
          erosion.erosionRateMetersPerYear,
          forecastData.forecast.daily,
          historicalAverageRainfallMm
        )
      : null;
    const forecastedErosion = erosionProjection && dailyErosionProjection
      ? {
          status: 'available',
          ...erosionProjection,
          dailyProjection: dailyErosionProjection,
          riskLevel: combineErosionAndProximityRisk(
            erosionProjection.expectedRateLevel,
            riverProximityRiskLevel
          ),
          baselineRateMetersPerYear: erosion.erosionRateMetersPerYear,
          forecastRainfallMm,
          historicalAverageRainfallMm,
          historicalComparisonYears: forecastData.historicalRainfall.comparisonYears,
          periodDays: forecastData.forecast.daily.length,
          advisory: forecastData.advisory,
        }
      : {
          status: 'unavailable',
          reason: forecastData?.historicalRainfallError ||
            (forecastResult.status === 'rejected' && forecastResult.reason instanceof Error
              ? forecastResult.reason.message
              : null) ||
            'A positive historical rainfall baseline is required to project an erosion rate.',
        };
    const guidance = {
      Low: 'Low estimated riverbank erosion risk based on the 12-month bankline change and distance to the mapped river; this is not a guarantee of safety.',
      Medium: 'Medium estimated riverbank erosion risk. Monitor river conditions and local alerts, and avoid unstable banks.',
      High: 'High estimated riverbank erosion risk. Move away from riverbanks and follow local emergency guidance.',
    };
    const riskFactors = [];
    if (erosion.erosionRateLevel !== 'Low') {
      riskFactors.push(`Bankline change rate: ${erosion.erosionRateLevel}`);
    }
    if (riverProximityRiskLevel !== 'Low') {
      riskFactors.push(`Riverbank proximity: ${riverProximityRiskLevel}`);
    }
    if (!riskFactors.length) {
      riskFactors.push('Low estimated bankline change and at least 50 m from the mapped river');
    }

    return res.json({
      riskLevel,
      erosionRateLevel: erosion.erosionRateLevel,
      erosionRateMetersPerYear: erosion.erosionRateMetersPerYear,
      forecastedErosion,
      riverProximityRiskLevel,
      riverDistanceMeters,
      comparison: {
        baselineDate: erosion.baselineDate,
        recentDate: erosion.recentDate,
        periodMonths: erosion.periodMonths,
        resolutionMeters: erosion.resolutionMeters,
        method: erosion.method,
      },
      thresholds: {
        erosionRateMetersPerYear: erosion.thresholdsMetersPerYear,
        riverDistanceMeters: { highBelow: 50 },
      },
      riskFactors,
      guidance: guidance[riskLevel],
      advisory: erosion.advisory,
    });
  } catch (error) {
    return respondWithForecastError(res, error, 'Pinned location risk assessment');
  }
}

module.exports = { getRiverProximityRisk, getRiskAtLocation, getRiskForecast };

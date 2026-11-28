const assert = require('node:assert/strict');
const test = require('node:test');
const {
  classifyErosionRate,
  combineErosionAndProximityRisk,
  fetchWithRetry,
  measureBanklineChange,
  projectRainfallAdjustedErosionByDay,
  projectRainfallAdjustedErosionRate,
  retryTransientNetworkOperation,
} = require('../utils/estimateRiverbankErosion');

test('retries a transient catalog network reset and succeeds', async () => {
  let attempts = 0;
  const response = await fetchWithRetry('https://catalog.example/search', {}, async () => {
    attempts += 1;
    if (attempts === 1) {
      const error = new TypeError('fetch failed');
      error.cause = { code: 'ECONNRESET' };
      throw error;
    }

    return { status: 200 };
  });

  assert.equal(attempts, 2);
  assert.equal(response.status, 200);
});

test('retries a catalog connection timeout and succeeds', async () => {
  let attempts = 0;
  const response = await fetchWithRetry('https://catalog.example/search', {}, async () => {
    attempts += 1;
    if (attempts === 1) {
      const error = new TypeError('fetch failed');
      error.cause = { code: 'UND_ERR_CONNECT_TIMEOUT' };
      throw error;
    }

    return { status: 200 };
  });

  assert.equal(attempts, 2);
  assert.equal(response.status, 200);
});

test('retries a transient socket reset while reading the catalog response body', async () => {
  let attempts = 0;
  const result = await fetchWithRetry(
    'https://catalog.example/search',
    {},
    async () => {
      attempts += 1;
      return {
        ok: true,
        json: async () => {
          if (attempts === 1) {
            const error = new TypeError('fetch failed');
            error.cause = { code: 'UND_ERR_SOCKET' };
            throw error;
          }
          return { features: [] };
        },
      };
    },
    async (response) => ({ ok: true, data: await response.json() })
  );

  assert.equal(attempts, 2);
  assert.deepEqual(result, { ok: true, data: { features: [] } });
});

test('retries transient socket failures while loading satellite imagery', async () => {
  let attempts = 0;
  const result = await retryTransientNetworkOperation(async () => {
    attempts += 1;
    if (attempts === 1) {
      const error = new TypeError('fetch failed');
      error.cause = { code: 'UND_ERR_SOCKET' };
      throw error;
    }
    return 'imagery loaded';
  });

  assert.equal(attempts, 2);
  assert.equal(result, 'imagery loaded');
});

test('does not retry a non-transient catalog response', async () => {
  let attempts = 0;
  const response = await fetchWithRetry('https://catalog.example/search', {}, async () => {
    attempts += 1;
    return { status: 400 };
  });

  assert.equal(attempts, 1);
  assert.equal(response.status, 400);
});

test('classifies estimated erosion rates at the provisional screening thresholds', () => {
  assert.equal(classifyErosionRate(9.9), 'Low');
  assert.equal(classifyErosionRate(10), 'Medium');
  assert.equal(classifyErosionRate(20), 'Medium');
  assert.equal(classifyErosionRate(20.1), 'High');
});

test('combined risk uses the higher bankline-rate or river-proximity level', () => {
  assert.equal(combineErosionAndProximityRisk('Low', 'Medium'), 'Medium');
  assert.equal(combineErosionAndProximityRisk('High', 'Low'), 'High');
  assert.equal(combineErosionAndProximityRisk('Low', 'Low'), 'Low');
});

test('projects erosion rate by the forecast rainfall anomaly against the historical season', () => {
  const projection = projectRainfallAdjustedErosionRate(8, 45, 30, 90);

  assert.equal(projection.expectedRateMetersPerYear, 12);
  assert.equal(projection.expectedRateLevel, 'Medium');
  assert.ok(Math.abs(projection.expectedChangeMeters - 2.96) < 0.01);
  assert.equal(projection.rainfallAdjustmentFactor, 1.5);
});

test('does not project an erosion rate when no positive historical rainfall baseline exists', () => {
  assert.equal(projectRainfallAdjustedErosionRate(8, 45, 0, 90), null);
});

test('projects cumulative bankline widening by forecast day in proportion to cumulative rain', () => {
  const projection = projectRainfallAdjustedErosionByDay(
    12,
    [
      { date: 'day-1', precipitationMm: 0 },
      { date: 'day-2', precipitationMm: 10 },
      { date: 'day-3', precipitationMm: 20 },
    ],
    30
  );
  const fullPeriodProjection = projectRainfallAdjustedErosionRate(12, 30, 30, 3);

  assert.equal(projection.length, 3);
  assert.equal(projection[0].projectedWideningMeters, 0);
  assert.ok(projection[1].projectedWideningMeters > 0);
  assert.ok(Math.abs(
    projection[2].projectedWideningMeters - fullPeriodProjection.expectedChangeMeters
  ) < 0.000001);
});

test('estimates annual bankline change from land-to-water transitions', () => {
  const grid = { width: 3, height: 3 };
  const valid = new Uint8Array(9).fill(1);
  const baseline = { valid, water: new Uint8Array(9) };
  const recentWater = new Uint8Array(9);
  recentWater[1] = 1;
  recentWater[4] = 1;
  recentWater[7] = 1;

  const result = measureBanklineChange(
    baseline,
    { valid, water: recentWater },
    grid,
    '2024-01-01T00:00:00Z',
    '2025-01-01T00:00:00Z'
  );

  assert.equal(result.erosionRateLevel, 'Low');
  assert.ok(Math.abs(result.erosionRateMetersPerYear - 4.99) < 0.02);
  assert.equal(result.erodedAreaSquareMeters, 300);
  assert.equal(result.banklineLengthMeters, 60);
});

test('does not classify a location without enough clear imagery or a riverbank edge', () => {
  const valid = new Uint8Array(9);
  assert.throws(
    () => measureBanklineChange(
      { valid, water: new Uint8Array(9) },
      { valid, water: new Uint8Array(9) },
      { width: 3, height: 3 },
      '2024-01-01T00:00:00Z',
      '2025-01-01T00:00:00Z'
    ),
    { statusCode: 422 }
  );
});

const assert = require('node:assert/strict');
const test = require('node:test');
const { getRiverProximityRisk } = require('../controllers/riskForecastController');

test('classifies locations less than 50 m from the river as high proximity risk', () => {
  assert.equal(getRiverProximityRisk(0), 'High');
  assert.equal(getRiverProximityRisk(49.99), 'High');
  assert.equal(getRiverProximityRisk(50), 'Low');
  assert.equal(getRiverProximityRisk(75), 'Low');
});

const express = require('express');
const { getWeather } = require('../controllers/weatherController');
const { getRiskAtLocation, getRiskForecast } = require('../controllers/riskForecastController');

const router = express.Router();

router.get('/', getWeather);
router.get('/risk-forecast', getRiskForecast);
router.post('/risk-at-location', getRiskAtLocation);

module.exports = router;

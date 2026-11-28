const cacheDurationMs = 5 * 60 * 1000;
let cachedWeather;

function isValidWeatherResponse(data) {
  const condition = Array.isArray(data.weather) ? data.weather[0] : null;

  return (
    typeof data.name === 'string' &&
    typeof data.sys?.country === 'string' &&
    Number.isFinite(data.main?.temp) &&
    Number.isFinite(data.main?.feels_like) &&
    Number.isFinite(data.main?.temp_min) &&
    Number.isFinite(data.main?.temp_max) &&
    Number.isFinite(data.main?.humidity) &&
    Number.isFinite(data.wind?.speed) &&
    Number.isFinite(data.dt) &&
    typeof condition?.main === 'string' &&
    typeof condition.description === 'string'
  );
}

async function getWeather(req, res) {
  const apiKey = process.env.OPEN_WEATHER_API_KEY;

  if (!apiKey) {
    return res.status(503).json({ message: 'Weather service is not configured.' });
  }

  if (cachedWeather && cachedWeather.expiresAt > Date.now()) {
    return res.json(cachedWeather.data);
  }

  const url = new URL('https://api.openweathermap.org/data/2.5/weather');
  url.searchParams.set('q', 'Kakuma,KE');
  url.searchParams.set('units', 'metric');
  url.searchParams.set('appid', apiKey);

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });

    if (!response.ok) {
      if (response.status === 404) {
        return res.status(404).json({ message: 'Weather data for Kakuma was not found.' });
      }

      if (response.status === 429) {
        return res.status(503).json({ message: 'Weather service rate limit reached. Try again later.' });
      }

      if (response.status === 401) {
        return res.status(502).json({ message: 'Weather service rejected the configured API key.' });
      }

      console.error(`OpenWeather request failed with status ${response.status}`);
      return res.status(502).json({ message: 'Weather service request failed.' });
    }

    const data = await response.json();

    if (!isValidWeatherResponse(data)) {
      console.error('OpenWeather returned an unexpected response shape');
      return res.status(502).json({ message: 'Weather service returned invalid data.' });
    }

    const condition = data.weather[0];
    const weather = {
      location: {
        name: data.name,
        country: data.sys.country,
      },
      temperature: {
        current: data.main.temp,
        feelsLike: data.main.feels_like,
        minimum: data.main.temp_min,
        maximum: data.main.temp_max,
      },
      condition: {
        summary: condition.main,
        description: condition.description,
        icon: condition.icon,
      },
      humidity: data.main.humidity,
      windSpeed: data.wind.speed,
      observedAt: data.dt,
    };

    cachedWeather = {
      data: weather,
      expiresAt: Date.now() + cacheDurationMs,
    };

    return res.json(weather);
  } catch (error) {
    console.error('OpenWeather request failed:', error.name || 'Unknown error');
    return res.status(502).json({ message: 'Weather service is unavailable.' });
  }
}

module.exports = { getWeather };

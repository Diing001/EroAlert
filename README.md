# EroAlert

**Community-focused riverbank erosion awareness for Kakuma.**

EroAlert brings local guidance, interactive mapping, satellite observations, and rainfall outlooks together to help people understand changing riverbank conditions. It is designed to make risk information easier to explore and discuss—not to replace field assessments, official emergency alerts, or local expertise.

## What EroAlert offers

- **A practical community dashboard.** The dashboard shares field guidance on runoff, erosion indicators, and safe observation. Its educational content is currently static rather than live community submissions.
- **An interactive Kakuma risk map.** Explore the map, select a location, or—with browser permission—use your current location to request an assessment near the mapped River Tarach.
- **Location-based screening.** The API estimates recent riverbank change from Sentinel-2 imagery and combines the result with distance to the mapped river.
- **A 90-day rainfall outlook.** View the seasonal precipitation forecast by day and, when historical data is available, a rainfall-adjusted erosion projection.
- **Optional SMS alerts.** The backend can send a supplied message to registered users marked high risk or located within a configured high-risk zone.

The experience is focused on Kakuma and nearby mapped areas in Kenya. Risk values are screening estimates; they are not a guarantee of safety or a substitute for guidance from local authorities.

## How it works

### Map and location assessment

The map uses OpenStreetMap tiles and River Tarach geometry retrieved from OpenStreetMap's Nominatim service. Select a point on the map or request browser geolocation. The selected coordinates and measured distance to the mapped river are sent to the backend for assessment; this assessment route does not save the selected coordinates.

For locations in its Kakuma coverage bounds, the backend queries Sentinel-2 L2A imagery through the Earth Search STAC catalog. It compares recent and approximately year-prior waterline observations to estimate annualized bankline change. The analysis uses 10-metre imagery and a local analysis area around the selected point. The map displays the resulting screening level alongside river proximity.

The current proximity threshold is **High below 50 metres** and **Low at 50 metres or farther**. Estimated annual bankline-change levels use provisional thresholds of **Low below 10 m/year**, **Medium from 10 to below 20 m/year**, and **High at 20 m/year or more**. The combined screening level considers both bankline change and river proximity.

### Rainfall outlook and projections

The backend requests a 90-day daily precipitation outlook from the ECMWF SEAS5 seasonal model through Open-Meteo (approximately 36-km resolution). It also requests ERA5 historical precipitation for comparable dates in previous seasons. Forecast data is cached in memory for six hours.

When a sufficient historical rainfall baseline is available, the backend scales the observed annualized bankline-change rate by forecast rainfall relative to the historical average and calculates a daily projection. The underlying code describes this as a screening projection that assumes erosion scales with rainfall; it is **not locally calibrated**. If the historical baseline is unavailable, the precipitation outlook may still be shown, but the rainfall-adjusted erosion projection is marked unavailable.

For the map's daily rainfall context, precipitation below 20 mm per day is Low, 20–50 mm is Medium, and above 50 mm is High. These are screening thresholds, not official warning levels.

### SMS delivery

The alert endpoint selects registered users whose risk level is `High` or whose coordinates fall within a stored high-risk zone. A zone's default radius is 300 metres. Phone numbers are deduplicated and must use international E.164 format. SMS delivery requires Africa's Talking credentials.

## Technology

| Area | Technologies and services |
| --- | --- |
| Frontend | React 19, Vite 8, React Router, React Leaflet, Leaflet |
| Backend | Node.js, Express 5, Mongoose |
| Data storage | MongoDB (`User` and `Zone` models) |
| Current weather | OpenWeather |
| Seasonal and historical rainfall | Open-Meteo seasonal API and ERA5 archive |
| Satellite imagery | Sentinel-2 L2A via Earth Search STAC, GeoTIFF, and `proj4` |
| Maps and river geometry | Leaflet, OpenStreetMap tiles, Nominatim |
| SMS | Africa's Talking |

## Project structure

```text
EroAlert/
├── Backend/
│   ├── controllers/       # Weather and location risk APIs
│   ├── models/            # MongoDB User and Zone schemas
│   ├── routes/            # Weather and SMS alert routes
│   ├── test/              # Node.js test-runner tests
│   ├── utils/             # Erosion estimation and SMS helpers
│   └── server.js
├── frontend/
│   └── src/
│       ├── Pages/         # Dashboard and risk map
│       └── App.jsx
└── README.md
```

## Run locally

### Requirements

- Node.js **20.19+** or **22.12+** and npm
- MongoDB, either a local instance or a hosted connection string
- API credentials for the integrations you plan to use

The backend requires MongoDB to start, even if you only want to explore frontend pages. OpenWeather is needed for the current-weather endpoint, and Africa's Talking credentials are needed to send SMS. Satellite and rainfall services are requested over the internet by the risk features.

### 1. Configure the backend

Create `Backend/.env`:

```dotenv
PORT=5000
CLIENT_ORIGIN=http://localhost:5173
MONGO_URI=mongodb://127.0.0.1:27017/eroalert

# Required only for GET /api/weather (current weather)
OPEN_WEATHER_API_KEY=your_openweather_api_key

# Required only for POST /api/alerts/send-alert
AT_USERNAME=your_africas_talking_username
AT_API_KEY=your_africas_talking_api_key
```

Keep real credentials private. Do not commit `.env` files or put secrets in frontend variables; Vite variables are exposed to the browser.

Install dependencies and start the API:

```powershell
cd Backend
npm install
npm start
```

For automatic server restarts during development:

```powershell
npm run dev
```

The API listens on `http://localhost:5000` by default. Its root health check is `GET /`.

### 2. Configure and run the frontend

The frontend defaults to `http://localhost:5000` for the API. To use a different backend URL, create `frontend/.env`:

```dotenv
VITE_API_URL=http://localhost:5000
```

In a separate terminal:

```powershell
cd frontend
npm install
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`). The backend's `CLIENT_ORIGIN` must match the frontend origin.

Useful frontend commands:

```powershell
npm run lint
npm run build
npm run preview
```

## API reference

The API is served by the backend, normally at `http://localhost:5000`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/` | API health message |
| `GET` | `/api/weather` | Current weather for Kakuma |
| `GET` | `/api/weather/risk-forecast` | 90-day rainfall outlook and historical baseline |
| `POST` | `/api/weather/risk-at-location` | Satellite-based erosion and proximity screening for a point |
| `POST` | `/api/alerts/send-alert` | Send an SMS to users meeting the high-risk criteria |

### `GET /api/weather`

Returns current Kakuma weather from OpenWeather. Requires `OPEN_WEATHER_API_KEY`. Successful responses include `location`, `temperature`, `condition`, `humidity`, `windSpeed`, and `observedAt`. Results are cached in memory for five minutes.

### `GET /api/weather/risk-forecast`

Returns a 90-day daily precipitation forecast, its source and resolution, and a historical rainfall comparison when available. Seasonal forecast data is cached in memory for six hours.

### `POST /api/weather/risk-at-location`

Request JSON:

```json
{
  "latitude": 3.7167,
  "longitude": 34.8667,
  "riverDistanceMeters": 120
}
```

Coordinates must be valid latitude/longitude values, and `riverDistanceMeters` must be a non-negative number. Requests outside the currently supported Kakuma bounds are rejected. The response includes the screening `riskLevel`, estimated annualized erosion rate, proximity level and distance, comparison dates and imagery resolution, guidance, and the status of the rainfall-adjusted projection.

### `POST /api/alerts/send-alert`

Optional request JSON:

```json
{
  "message": "High riverbank erosion risk in your area. Follow local emergency guidance."
}
```

If `message` is omitted, the backend uses its default erosion-risk message. The response reports the number of unique phone numbers submitted for delivery. This endpoint requires MongoDB user/zone records and Africa's Talking configuration.

## Data models

- **User:** requires a name, unique phone number, and unique email. Optional location fields include `[longitude, latitude]` coordinates or separate latitude/longitude values. Risk level is `High`, `Medium`, or `Low` and defaults to `Low`.
- **Zone:** has a name, `[longitude, latitude]` center coordinates, a risk level, and a radius in metres (default 300).

There are currently no public API routes for user registration, zone management, or community observation submissions. Provision and manage records through a trusted administrative process.

## Tests

Backend tests use Node's built-in test runner. From `Backend/`:

```powershell
node --test
```

Frontend lint and production-build checks are available from `frontend/`:

```powershell
npm run lint
npm run build
```

## Safety, privacy, and deployment notes

- EroAlert provides **risk awareness**, not official flood or evacuation alerts. Satellite snapshots can be affected by cloud cover, water levels, image availability, and classification uncertainty. Forecasts and screening thresholds are not locally calibrated.
- Encourage users to follow local authorities and emergency services, keep away from unstable banks, and never approach dangerous ground to collect observations.
- Map location coordinates are sent to the backend for assessment and are not saved by that route. Browser geolocation requires the user's permission and a secure context (HTTPS or localhost). Review applicable privacy requirements before deployment.
- **Protect the SMS endpoint before exposing the API publicly.** The current `/api/alerts/send-alert` route has no authentication or authorization and can trigger messages to stored recipients. Add appropriate access controls, abuse prevention, and operational safeguards before production use.
- Configure production CORS with the exact trusted frontend origin, use HTTPS, keep database/API credentials server-side, and monitor third-party service availability and SMS costs.

## Contributing

Contributions that improve accessibility, reliability, data quality, or the clarity of safety guidance are welcome. Keep risk claims evidence-based, preserve the distinction between screening estimates and official warnings, and never include real credentials or personal data in commits.

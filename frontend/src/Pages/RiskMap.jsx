import { useEffect, useState } from 'react';
import {MapContainer, TileLayer, Polyline, CircleMarker, Popup, useMap, useMapEvents} from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import './RiskMap.css';

const KAKUMA = [3.7167, 34.8667];
const earthRadiusMeters = 6371008.8;
const riverSearchUrl = 'https://nominatim.openstreetmap.org/search?format=jsonv2&q=River%20Tarach%2C%20Kenya&polygon_geojson=1&limit=40';
const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000';

 const colors = {
    High: '#bd5148',
    Medium: '#b98735',
    Low: '#3f7655',
};

 function LocationPicker({ onLocationSelect }) {
     useMapEvents({
         click(event) {
             onLocationSelect(event.latlng);
         },
     });

     return null;
 }

function MapFocus({ location }) {
    const map = useMap();

    useEffect(() => {
        map.flyTo([location.lat, location.lng], Math.max(map.getZoom(), 10), { duration: 0.5 });
    }, [location, map]);

    return null;
}

function ProjectedRiskCorridor({ riverLines, radiusMeters }) {
    const map = useMap();
    const [zoom, setZoom] = useState(map.getZoom());

    useEffect(() => {
        const updateZoom = () => setZoom(map.getZoom());
        map.on('zoomend', updateZoom);
        return () => map.off('zoomend', updateZoom);
    }, [map]);

    const metersPerPixel = 40075016.686 *
        Math.cos(KAKUMA[0] * Math.PI / 180) /
        (256 * 2 ** zoom);
    const corridorWidthPixels = radiusMeters * 2 / metersPerPixel;

    return riverLines.map((line, index) => (
        <Polyline
            key={`projected-risk-corridor-${index}`}
            positions={line.map(([longitude, latitude]) => [latitude, longitude])}
            pathOptions={{
                color: colors.High,
                opacity: 0.3,
                weight: corridorWidthPixels,
                lineCap: 'round',
                lineJoin: 'round',
                interactive: false,
            }}
        />
    ));
}

 function distanceToRiverSegmentMeters(location, start, end) {
     const latitudeRadians = location.lat * Math.PI / 180;
     const project = ([longitude, latitude]) => ({
         x: earthRadiusMeters * (longitude - location.lng) * Math.PI / 180 * Math.cos(latitudeRadians),
         y: earthRadiusMeters * (latitude - location.lat) * Math.PI / 180,
     });
     const startPoint = project(start);
     const endPoint = project(end);
     const segmentX = endPoint.x - startPoint.x;
     const segmentY = endPoint.y - startPoint.y;
     const segmentLengthSquared = segmentX * segmentX + segmentY * segmentY;
     const projection = segmentLengthSquared === 0
         ? 0
         : Math.max(0, Math.min(1, -(startPoint.x * segmentX + startPoint.y * segmentY) / segmentLengthSquared));
     const closestX = startPoint.x + projection * segmentX;
     const closestY = startPoint.y + projection * segmentY;

     return Math.hypot(closestX, closestY);
 }

 function getRiverDistanceMeters(location, riverLines) {
     let nearestDistance = Infinity;

     riverLines.forEach((line) => {
         for (let index = 1; index < line.length; index += 1) {
             nearestDistance = Math.min(
                 nearestDistance,
                 distanceToRiverSegmentMeters(location, line[index - 1], line[index])
             );
         }
     });

     return Number.isFinite(nearestDistance) ? nearestDistance : null;
 }

 function getRainfallProximityContext(location, riverLines, precipitationMm) {
     const nearestDistance = getRiverDistanceMeters(location, riverLines);
     if (nearestDistance === null) {
         return null;
     }

     const riverProximityLevel = nearestDistance < 50
         ? 'High'
         : 'Low';
     const rainfallLevel = precipitationMm > 50
         ? 'High'
         : precipitationMm >= 20
             ? 'Medium'
             : 'Low';
     const riskRank = { Low: 1, Medium: 2, High: 3 };
     const level = riskRank[riverProximityLevel] >= riskRank[rainfallLevel]
         ? riverProximityLevel
         : rainfallLevel;

     return {
         level,
         distance: nearestDistance,
         precipitationMm,
         rainfallLevel,
         riverProximityLevel,
     };
 }

function RiskMap() {
     const [selectedLocation, setSelectedLocation] = useState(null);
     const [locationToFocus, setLocationToFocus] = useState(null);
     const [locationRiskData, setLocationRiskData] = useState(null);
     const [locationRiskError, setLocationRiskError] = useState('');
     const [isLocationRiskLoading, setIsLocationRiskLoading] = useState(false);
     const [isLocating, setIsLocating] = useState(false);
     const [riverLines, setRiverLines] = useState([]);
     const [isRiverLoading, setIsRiverLoading] = useState(true);
     const [riverError, setRiverError] = useState('');
     const [forecastData, setForecastData] = useState(null);
     const [selectedForecastDate, setSelectedForecastDate] = useState('');
     const [isForecastLoading, setIsForecastLoading] = useState(true);
     const [forecastError, setForecastError] = useState('');
     const selectedForecast = forecastData?.forecast.daily.find(
         (day) => day.date === selectedForecastDate
     );
     const forecastErosionRisk = selectedLocation && riverLines.length && selectedForecast
        ? getRainfallProximityContext(selectedLocation, riverLines, selectedForecast.precipitationMm)
         : null;
     const selectedDayErosionProjection = locationRiskData?.forecastedErosion?.status === 'available'
         ? locationRiskData.forecastedErosion.dailyProjection?.find(
             (day) => day.date === selectedForecastDate
         )
         : null;
     const projectedWideningMeters = selectedDayErosionProjection?.projectedWideningMeters;
     const projectedRiskCorridorRadiusMeters = Number.isFinite(projectedWideningMeters)
         ? 50 + projectedWideningMeters
         : null;
     const pinnedRiskLevel = locationRiskData?.forecastedErosion?.riskLevel ||
        forecastErosionRisk?.level ||
        locationRiskData?.riskLevel;

     function handleLocationSelect(location) {
        setSelectedLocation(location);
        setLocationRiskData(null);
        setLocationRiskError('');
     }

     function requestUserLocation() {
        if (!navigator.geolocation) {
            setLocationRiskError('Location access requires a browser with geolocation support and a secure page (HTTPS or localhost).');
            return;
        }

        setLocationRiskError('');
        setIsLocating(true);
        navigator.geolocation.getCurrentPosition(
            ({ coords }) => {
                const location = { lat: coords.latitude, lng: coords.longitude };
                handleLocationSelect(location);
                setLocationToFocus(location);
                setIsLocating(false);
            },
            (error) => {
                const message = error.code === 1
                    ? 'Location permission was denied. Allow access in your browser settings or pin a location on the map.'
                    : error.code === 2
                        ? 'Your current location could not be determined. Try pinning it on the map.'
                        : 'Location request timed out. Try again or pin a location on the map.';
                setLocationRiskError(message);
                setIsLocating(false);
            },
            { enableHighAccuracy: false, maximumAge: 60000, timeout: 15000 }
        );
     }

     useEffect(() => {
        if (!selectedLocation) {
            return undefined;
        }
        if (!riverLines.length) {
            return undefined;
        }

        const controller = new AbortController();
        const riverDistanceMeters = getRiverDistanceMeters(selectedLocation, riverLines);

        async function loadLocationRisk() {
            setIsLocationRiskLoading(true);
            try {
                const response = await fetch(`${apiUrl}/api/weather/risk-at-location`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        latitude: selectedLocation.lat,
                        longitude: selectedLocation.lng,
                        riverDistanceMeters,
                    }),
                    signal: controller.signal,
                });
                const result = await response.json();
                if (!response.ok) {
                    throw new Error(result.message || 'Unable to assess risk at this location.');
                }

                setLocationRiskData(result);
            } catch (error) {
                if (error.name !== 'AbortError') {
                    setLocationRiskError(
                        error instanceof Error ? error.message : 'Unable to assess risk at this location.'
                    );
                }
            } finally {
                if (!controller.signal.aborted) {
                    setIsLocationRiskLoading(false);
                }
            }
        }

        loadLocationRisk();
        return () => controller.abort();
     }, [selectedLocation, riverLines]);

     useEffect(() => {
         const controller = new AbortController();

         async function loadRiskForecast() {
             try {
                 const response = await fetch(`${apiUrl}/api/weather/risk-forecast`, {
                     signal: controller.signal,
                 });
                 const result = await response.json();
                 if (!response.ok) {
                     throw new Error(result.message || 'Unable to load the risk forecast.');
                 }

                 setForecastData(result);
                 setSelectedForecastDate(result.forecast.daily[0]?.date || '');
             } catch (error) {
                 if (error.name !== 'AbortError') {
                     setForecastError(
                         error instanceof Error ? error.message : 'Unable to load the risk forecast.'
                     );
                 }
             } finally {
                 if (!controller.signal.aborted) {
                     setIsForecastLoading(false);
                 }
             }
         }

         loadRiskForecast();

         return () => controller.abort();
     }, []);

     useEffect(() => {
         const controller = new AbortController();

         async function loadRiverGeometry() {
             try {
                 const response = await fetch(riverSearchUrl, { signal: controller.signal });
                 if (!response.ok) {
                     throw new Error('Unable to load River Tarach data.');
                 }

                 const features = await response.json();
                 const lines = features.flatMap(({ name, geojson }) => {
                     if (!/tarach/i.test(name || '') || !geojson) {
                         return [];
                     }
                     if (geojson.type === 'LineString') {
                         return [geojson.coordinates];
                     }
                     if (geojson.type === 'MultiLineString') {
                         return geojson.coordinates;
                     }
                     return [];
                 }).filter((line) => Array.isArray(line) && line.length > 1);

                 if (!lines.length) {
                     throw new Error('No River Tarach geometry was found.');
                 }

                 setRiverLines(lines);
             } catch (error) {
                 if (error.name !== 'AbortError') {
                     setRiverError(error instanceof Error ? error.message : 'Unable to load River Tarach data.');
                 }
             } finally {
                 if (!controller.signal.aborted) {
                     setIsRiverLoading(false);
                 }
             }
         }

         loadRiverGeometry();

         return () => controller.abort();
     }, []);

    return (
        <main className="risk-map-page">
            <MapContainer className="risk-map-canvas" center={KAKUMA} zoom={9}>
                 <LocationPicker onLocationSelect={handleLocationSelect} />
                 {locationToFocus && <MapFocus location={locationToFocus} />}
                <TileLayer
                    url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                    attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                />
                {projectedRiskCorridorRadiusMeters !== null && riverLines.length > 0 && (
                    <ProjectedRiskCorridor
                        riverLines={riverLines}
                        radiusMeters={projectedRiskCorridorRadiusMeters}
                    />
                )}
                {selectedLocation && (
                    <CircleMarker
                        center={selectedLocation}
                        radius={9}
                        pathOptions={{
                            color: '#fff',
                            fillColor: pinnedRiskLevel ? colors[pinnedRiskLevel] : '#2457a7',
                            fillOpacity: 1,
                            weight: 3,
                        }}
                    >
                        <Popup>
                            <div className="risk-map-popup">
                                <strong>Your selected location</strong>
                                <p>
                                    Rainfall-adjusted 90-day riverbank erosion risk: {locationRiskData?.forecastedErosion?.riskLevel ||
                                        (isLocationRiskLoading ? 'Checking…' : 'Unavailable')}
                                </p>
                                {locationRiskData && (
                                    <p>Measured bankline/proximity risk: {locationRiskData.riskLevel}</p>
                                )}
                                {locationRiskData && (
                                    <p>
                                        Estimated bankline change: {locationRiskData.erosionRateMetersPerYear.toFixed(1)} m/year
                                        ({locationRiskData.erosionRateLevel})
                                    </p>
                                )}
                                {locationRiskData?.forecastedErosion && (
                                    <p>
                                        Expected 90-day erosion rate:{' '}
                                        {locationRiskData.forecastedErosion.status === 'available'
                                            ? `${locationRiskData.forecastedErosion.expectedRateMetersPerYear.toFixed(1)} m/year (${locationRiskData.forecastedErosion.riskLevel})`
                                            : locationRiskData.forecastedErosion.reason}
                                    </p>
                                )}
                                {locationRiskData?.forecastedErosion?.status === 'available' && (
                                    <p>
                                        Expected retreat over {locationRiskData.forecastedErosion.periodDays} days:{' '}
                                        {locationRiskData.forecastedErosion.expectedChangeMeters.toFixed(2)} m
                                    </p>
                                )}
                                {locationRiskData && (
                                    <p>
                                        Distance to riverbank: {Math.round(locationRiskData.riverDistanceMeters)} m
                                        · Bank proximity: {locationRiskData.riverProximityRiskLevel}
                                    </p>
                                )}
                                {locationRiskData && (
                                    <p>
                                        Comparison: {locationRiskData.comparison.baselineDate} to{' '}
                                        {locationRiskData.comparison.recentDate} ({locationRiskData.comparison.resolutionMeters} m imagery)
                                    </p>
                                )}
                                {locationRiskData && <p>{locationRiskData.guidance}</p>}
                                {locationRiskData && <p>{locationRiskData.advisory}</p>}
                                <p>
                                    Weather-based erosion risk for {selectedForecastDate || 'selected day'}:{' '}
                                    {forecastErosionRisk?.level || 'Unavailable'}
                                </p>
                                {forecastErosionRisk && (
                                    <>
                                        <p>Expected rainfall: {forecastErosionRisk.precipitationMm.toFixed(1)} mm / 24 hours</p>
                                        <p>
                                            Rainfall: {forecastErosionRisk.rainfallLevel} · River proximity: {forecastErosionRisk.riverProximityLevel}
                                            {' '}({Math.round(forecastErosionRisk.distance)} m)
                                        </p>
                                    </>
                                )}
                            </div>
                        </Popup>
                    </CircleMarker>
                )}
            </MapContainer>
            <section
                aria-label="Select your location"
                role="status"
                className="risk-map-panel risk-map-controls"
            >
                <strong className="risk-panel-title">90-day rainfall-driven risk outlook</strong>
                {forecastData && (
                    <>
                        <label className="risk-field">
                            Forecast day
                            <select
                                aria-label="Forecast day"
                                className="risk-select"
                                onChange={(event) => setSelectedForecastDate(event.target.value)}
                                value={selectedForecastDate}
                            >
                                {forecastData.forecast.daily.map((day) => (
                                    <option key={day.date} value={day.date}>{day.date}</option>
                                ))}
                            </select>
                        </label>
                        {selectedForecast && (
                            <div className="risk-forecast-reading">
                                Expected rainfall: {selectedForecast.precipitationMm.toFixed(1)} mm / 24 hours
                            </div>
                        )}
                        <div className="risk-meta">
                            Forecast source: {forecastData.forecast.source} (~{forecastData.forecast.resolutionKm} km)
                        </div>
                        {forecastData.historicalRainfall ? (
                            <div className="risk-meta">
                                Past-season rainfall baseline: {forecastData.historicalRainfall.averageRainfallMm.toFixed(1)} mm
                                {' '}over {forecastData.historicalRainfall.periodDays} days, averaged across{' '}
                                {forecastData.historicalRainfall.comparisonYears} seasons
                                {' '}({forecastData.historicalRainfall.source}).
                            </div>
                        ) : (
                            <div className="risk-alert" role="status">
                                Expected erosion rate unavailable: {forecastData.historicalRainfallError}
                            </div>
                        )}
                        <div className="risk-note">
                            River proximity is High less than 50 m from the river.
                        </div>
                        <div className="risk-meta">
                            Pin a location to measure its recent erosion rate. The selected rate is applied uniformly along the mapped river, and the high-risk corridor widens with cumulative forecast rain.
                        </div>
                        <div className="risk-advisory">
                            {forecastData.advisory}
                        </div>
                    </>
                )}
                {isForecastLoading && (
                    <div className="risk-loading">Loading seasonal rainfall forecast…</div>
                )}
                {forecastError && (
                    <div className="risk-alert" role="alert">
                        {forecastError}
                    </div>
                )}
                <strong className="risk-panel-subtitle">Pin your location</strong>
                <button
                    className="risk-location-button"
                    disabled={isLocating}
                    onClick={requestUserLocation}
                    type="button"
                >
                    {isLocating ? 'Requesting location…' : 'Use my current location'}
                </button>
                <div className="risk-help-text">
                    Your browser will ask permission. Coordinates are used to request public satellite imagery for this check and are not saved. You can also click the map.
                </div>
                {selectedLocation ? (
                    <>
                        <div className="risk-status-row">
                            <span>Selected-day rainfall risk ({selectedForecastDate || 'selected day'})</span>
                            <strong className="risk-status-value">
                                {forecastErosionRisk?.level ||
                                    (isForecastLoading || isRiverLoading ? 'Checking…' : 'Unavailable')}
                            </strong>
                        </div>
                        <div className="risk-status-row">
                            <span>Riverbank erosion risk (bankline rate + proximity)</span>
                            <strong className="risk-status-value">
                                {locationRiskData?.riskLevel ||
                                    (isLocationRiskLoading ? 'Checking…' : 'Unavailable')}
                            </strong>
                        </div>
                        <div className="risk-status-row">
                            <span>Expected 90-day erosion rate</span>
                            <strong className="risk-status-value">
                                {locationRiskData?.forecastedErosion?.status === 'available'
                                    ? `${locationRiskData.forecastedErosion.expectedRateMetersPerYear.toFixed(1)} m/year`
                                    : isLocationRiskLoading ? 'Checking…' : 'Unavailable'}
                            </strong>
                        </div>
                        <div className="risk-coordinates">
                            {selectedLocation.lat.toFixed(5)}, {selectedLocation.lng.toFixed(5)}
                        </div>
                        {locationRiskData && (
                            <div className="risk-location-details">
                                <div className="risk-detail-line">
                                    Estimated bankline change: {locationRiskData.erosionRateMetersPerYear.toFixed(1)} m/year
                                    {' '}({locationRiskData.erosionRateLevel}) · River proximity: {locationRiskData.riverProximityRiskLevel}
                                </div>
                                <div className="risk-detail-line">
                                    Compared {locationRiskData.comparison.baselineDate} to {locationRiskData.comparison.recentDate}
                                    {' '}using {locationRiskData.comparison.resolutionMeters} m satellite imagery.
                                </div>
                                <div className="risk-detail-line">{locationRiskData.guidance}</div>
                                <div className="risk-detail-line">{locationRiskData.advisory}</div>
                                <div className="risk-detail-line">
                                    Expected erosion over the outlook: {locationRiskData.forecastedErosion?.status === 'available'
                                        ? `${locationRiskData.forecastedErosion.expectedChangeMeters.toFixed(2)} m in ${locationRiskData.forecastedErosion.periodDays} days, with ${locationRiskData.forecastedErosion.riskLevel} forecast risk.`
                                        : locationRiskData.forecastedErosion?.reason || 'Historical rainfall baseline is unavailable.'}
                                </div>
                                {locationRiskData.forecastedErosion?.status === 'available' && (
                                    <div className="risk-detail-line">
                                        Rainfall adjustment: {locationRiskData.forecastedErosion.rainfallAdjustmentFactor.toFixed(2)}×
                                        {' '}the observed rate ({locationRiskData.forecastedErosion.baselineRateMetersPerYear.toFixed(1)} m/year).
                                    </div>
                                )}
                            </div>
                        )}
                        {forecastErosionRisk && (
                            <div className="risk-selected-rainfall">
                                Expected rainfall: {forecastErosionRisk.precipitationMm.toFixed(1)} mm / 24 hours ·{' '}
                                {forecastErosionRisk.rainfallLevel} rainfall · {forecastErosionRisk.riverProximityLevel} proximity
                            </div>
                        )}
                        {projectedRiskCorridorRadiusMeters !== null && (
                            <div className="risk-selected-rainfall">
                                Projected high-risk corridor for {selectedForecastDate}: extends about{' '}
                                {projectedRiskCorridorRadiusMeters.toFixed(1)} m from the mapped river
                                {' '}({projectedWideningMeters.toFixed(2)} m of widening from{' '}
                                {selectedDayErosionProjection.cumulativeRainfallMm.toFixed(1)} mm cumulative forecast rain).
                            </div>
                        )}
                        {riverError && (
                            <div className="risk-alert" role="alert">
                                {riverError}
                            </div>
                        )}
                    </>
                ) : <div className="risk-empty-state">Use your current location or click the map to see its risk information.</div>}
                {locationRiskError && (
                    <div className="risk-alert" role="alert">
                        {locationRiskError}
                    </div>
                )}
                <div className="risk-threshold-note">
                    Rain: Low &lt;20 mm · Medium 20–50 mm · High &gt;50 mm per 24 hours
                </div>
                {riverError && (
                    <div className="risk-alert" role="alert">
                        {riverError}
                    </div>
                )}
            </section>
            <section
                aria-label="Risk level legend"
                className="risk-map-panel risk-map-legend"
            >
                <strong className="risk-panel-title">Rainfall-driven risk levels</strong>
                {Object.keys(colors).map((level) => (
                    <div className="risk-legend-row" key={level}>
                        <span
                            aria-hidden="true"
                            className={`risk-legend-swatch risk-legend-swatch-${level.toLowerCase()}`}
                        />
                        <span>
                            {level === 'Low' ? 'Low / lower relative risk' : `${level} risk`}
                        </span>
                    </div>
                ))}
                <div className="risk-legend-note">
                    Rain: Low &lt;20 mm · Medium 20–50 mm · High &gt;50 mm / 24 hours
                </div>
                <div className="risk-legend-note">
                    Riverbank proximity: High &lt;50 m · Low at 50 m or farther
                </div>
                <div className="risk-legend-note">
                    Red corridor: projected high-risk zone for the selected forecast day.
                </div>
                <div className="risk-legend-note">
                    Pinned marker: selected-day rainfall/proximity forecast when available. Bankline-rate estimate is shown separately.
                </div>
            </section>
        </main>
    );
}
export default RiskMap;
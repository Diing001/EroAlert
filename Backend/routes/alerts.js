const express = require('express');
const router = express.Router();
const User = require('../models/Users');
const Zone = require('../models/Zone');
const sendSms = require('../utils/sendSms');

const EARTH_RADIUS_METERS = 6371000;

function toRadians(degrees) {
  return degrees * Math.PI / 180;
}

function distanceMeters(first, second) {
  const latitudeDelta = toRadians(second[1] - first[1]);
  const longitudeDelta = toRadians(second[0] - first[0]);
  const firstLatitude = toRadians(first[1]);
  const secondLatitude = toRadians(second[1]);

  const haversine = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(firstLatitude) * Math.cos(secondLatitude) *
    Math.sin(longitudeDelta / 2) ** 2;

  return 2 * EARTH_RADIUS_METERS * Math.atan2(
    Math.sqrt(haversine),
    Math.sqrt(1 - haversine)
  );
}

function getUserCoordinates(user) {
  if (Array.isArray(user.coordinates) && user.coordinates.length === 2) {
    return user.coordinates;
  }
  if (Array.isArray(user.location?.coordinates) && user.location.coordinates.length === 2) {
    return user.location.coordinates;
  }
  if (Number.isFinite(user.longitude) && Number.isFinite(user.latitude)) {
    return [user.longitude, user.latitude];
  }
  return null;
}

// Endpoint to send SMS alerts only to users inside high-risk zones.
router.post('/send-alert', async (req, res) => {
  try {
    const message = typeof req.body?.message === 'string' && req.body.message.trim()
      ? req.body.message.trim()
      : 'High riverbank erosion risk in your area. Move away from unstable riverbanks and follow local emergency guidance.';
    const highRiskZones = await Zone.find({ riskLevel: 'High' });
    const users = await User.find(
      {},
      'PhoneNumber coordinates location latitude longitude riskLevel'
    );

    const phoneNumbers = [];
    const sentPhoneNumbers = new Set();
    for (const user of users) {
      const userCoordinates = getUserCoordinates(user);
      let isInHighRiskZone = user.riskLevel === 'High';

      if (!isInHighRiskZone && userCoordinates) {
        const longitude = Number(userCoordinates[0]);
        const latitude = Number(userCoordinates[1]);

        if (Number.isFinite(longitude) && Number.isFinite(latitude)) {
          isInHighRiskZone = highRiskZones.some((zone) => {
            if (!Array.isArray(zone.coordinates) || zone.coordinates.length !== 2) {
              return false;
            }
            const zoneLongitude = Number(zone.coordinates[0]);
            const zoneLatitude = Number(zone.coordinates[1]);
            const radius = Number.isFinite(Number(zone.radius)) ? Number(zone.radius) : 300;
            return Number.isFinite(zoneLongitude) &&
              Number.isFinite(zoneLatitude) &&
              distanceMeters([zoneLongitude, zoneLatitude], [longitude, latitude]) <= radius;
          });
        }
      }

      if (
        isInHighRiskZone &&
        typeof user.PhoneNumber === 'string' &&
        !sentPhoneNumbers.has(user.PhoneNumber)
      ) {
        sentPhoneNumbers.add(user.PhoneNumber);
        phoneNumbers.push(user.PhoneNumber);
      }
    }

    if (phoneNumbers.length) {
      await sendSms(phoneNumbers, message);
    }
    res.json({ sent: phoneNumbers.length, message: "Alert sent successfully." });
  } catch (error) {
    console.error(
      'Error sending alert:',
      error instanceof Error ? error.message : 'Unknown error'
    );
    res.status(500).json({ message: "Failed to send alert." });
  }
});
module.exports = router;
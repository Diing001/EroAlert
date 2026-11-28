const express = require('express');
const router = express.Router();
const User = require('../models/Users');
const sendSms = require('../utils/sendSms');

// Endpoint to send SMS alerts to all users
router.post('/send-alert', async (req, res) => {
  try {
    const { message } = req.body;
    const users = await User.find({}, 'PhoneNumber'); // Fetch all users' phone numbers

    const phoneNumbers = users.map(user => user.PhoneNumber);
    await sendSms(phoneNumbers, message);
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
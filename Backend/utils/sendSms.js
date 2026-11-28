require('dotenv').config();
const Africastalking = require('africastalking');

async function sendSms(numbers, message) {
    const recipients = Array.isArray(numbers) ? numbers : [numbers];
    if (
        recipients.length === 0 ||
        recipients.some((number) => typeof number !== 'string' || !/^\+[1-9]\d{7,14}$/.test(number))
    ) {
        throw new Error('SMS recipients must be valid phone numbers in international format.');
    }

    if (typeof message !== 'string' || !message.trim()) {
        throw new Error('An SMS message is required.');
    }

    const apiKey = process.env.AT_API_KEY;
    const username = process.env.AT_USERNAME;
    if (!apiKey || !username) {
        throw new Error("Africa's Talking SMS credentials are not configured.");
    }

    const sms = Africastalking({ apiKey, username }).SMS;
    return sms.send({ to: recipients, message: message.trim() });
}

module.exports = sendSms;
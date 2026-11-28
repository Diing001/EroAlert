const mongoose = require('mongoose');

const zoneSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true
    },
    coordinates: {
        type: [Number], // [longitude, latitude]
        required: true
    },
    riskLevel: {
        type: String,
        enum: ['High', 'Medium', 'Low'],
        default: 'Low',
        required: true
    },
    radius: {
        type: Number,
        default: 300 // Default radius in meters
    }
});

module.exports = mongoose.model('Zone', zoneSchema);
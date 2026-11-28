require('dotenv').config();
const cors = require('cors');
const express = require('express');
const mongoose = require('mongoose');
const weatherRoutes = require('./routes/weatherRoutes');
const alertsRoutes = require('./routes/alerts');

const app = express();
const port = process.env.PORT || 5000;

app.use(cors({
  origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173',
  credentials: true,
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use('/api/weather', weatherRoutes);
app.use('/api/alerts', alertsRoutes);

app.get('/', (req, res) => {
  res.json({ message: 'EroAlert API is running' });
});

async function startServer() {
  const mongoUri = process.env.MONGO_URI;

  if (!mongoUri) {
    throw new Error('MONGO_URI is not configured');
  }
  await mongoose.connect(mongoUri);

  app.listen(port, () => {
    console.log(`EroAlert API is running on port ${port}`);
  });
}

app.use((error, req, res, next) => {
  console.error('Request failed:', error);
  res.status(500).json({ message: 'An unexpected server error occurred.' });
});

if (require.main === module) {
  startServer().catch((error) => {
    console.error('Failed to start server:', error);
    process.exitCode = 1;
  });
}

module.exports = app;
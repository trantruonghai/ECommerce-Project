require('dotenv').config();
const path = require('path');
const express = require('express');
const app = require('./src/app');

// Serve the frontend (index.html at the repo root, admin pages in CODE/admin)
app.use(express.static(path.join(__dirname, '..')));
app.use('/admin', express.static(path.join(__dirname, 'admin')));

app.listen(3000, () => console.log('Server running at http://localhost:3000'));
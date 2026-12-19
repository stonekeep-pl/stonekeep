const express = require('express');
const sellers = require('./routes/sellers');

const app = express();
app.use(express.json());
app.use('/api', sellers);

module.exports = app;

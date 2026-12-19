// Opinie klientów w drugiej bazie. Tego zapisu Stonekeep nie umie odczytać i mówi to w wyniku.
const mongoose = require('mongoose');

module.exports = mongoose.model(
  'Opinia',
  new mongoose.Schema({ autor: String, email: String, tresc: String }),
);

// Opinie klientów w drugiej bazie. Tego zapisu Stonekeep nie umie odczytać i mówi to w wyniku.
const { DataTypes } = require('sequelize');

module.exports = (sequelize) =>
  sequelize.define('Opinia', {
    autor: DataTypes.STRING,
    email: DataTypes.STRING,
    tresc: DataTypes.TEXT,
  });

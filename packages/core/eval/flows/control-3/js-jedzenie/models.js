const { DataTypes } = require('sequelize');
const sequelize = require('./db');

const Klient = sequelize.define('Klient', {
  email: DataTypes.STRING,
  phone: DataTypes.STRING,
  firstName: DataTypes.STRING,
  lastName: DataTypes.STRING,
  address: DataTypes.STRING,
});

const Zamowienie = sequelize.define('Zamowienie', {
  numer: DataTypes.STRING,
  status: DataTypes.STRING,
  suma: DataTypes.DECIMAL,
  klientId: DataTypes.INTEGER,
  adres: DataTypes.STRING,
});

module.exports = { Klient, Zamowienie };

'use strict';
const { Sequelize, DataTypes } = require('sequelize');

const sequelize = new Sequelize(process.env.DB_URL || 'sqlite::memory:');

const Reader = sequelize.define('Reader', {
  firstName: DataTypes.STRING,
  lastName: DataTypes.STRING,
  email: DataTypes.STRING,
  phone: DataTypes.STRING,
  city: DataTypes.STRING,
  cardNo: DataTypes.STRING,
});

const Loan = sequelize.define('Loan', {
  bookId: DataTypes.INTEGER,
  readerId: DataTypes.INTEGER,
  dueDate: DataTypes.STRING,
  returned: DataTypes.BOOLEAN,
});

module.exports = { sequelize, Reader, Loan };

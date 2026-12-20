const { Sequelize, DataTypes, Model } = require('sequelize');
const sequelize = new Sequelize('sqlite::memory:');
class Member extends Model {}
Member.init({ firstName: DataTypes.STRING, email: DataTypes.STRING, phone: DataTypes.STRING, lockerNo: DataTypes.INTEGER }, { sequelize });
const Trainer = sequelize.define('Trainer', { email: DataTypes.STRING, level: DataTypes.INTEGER });
module.exports = { sequelize, Member, Trainer };

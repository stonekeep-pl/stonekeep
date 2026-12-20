import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../db';

export class Klient extends Model {
  declare id: number;
  declare email: string;
  declare telefon: string;
  declare imie: string;
  declare nazwisko: string;
  declare nr_konta: string;
  declare data_urodzenia: string;
  declare segment: string;
}

Klient.init(
  {
    email: DataTypes.STRING,
    telefon: DataTypes.STRING,
    imie: DataTypes.STRING,
    nazwisko: DataTypes.STRING,
    nr_konta: DataTypes.STRING,
    data_urodzenia: DataTypes.STRING,
    segment: DataTypes.STRING,
  },
  { sequelize, modelName: 'klient' },
);

import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../db';

export class Faktura extends Model {
  declare id: number;
  declare numer: string;
  declare kwota: number;
  declare nabywca_email: string;
  declare nabywca_nazwisko: string;
  declare termin: string;
}

Faktura.init(
  {
    numer: DataTypes.STRING,
    kwota: DataTypes.DECIMAL,
    nabywca_email: DataTypes.STRING,
    nabywca_nazwisko: DataTypes.STRING,
    termin: DataTypes.STRING,
  },
  { sequelize, modelName: 'faktura' },
);

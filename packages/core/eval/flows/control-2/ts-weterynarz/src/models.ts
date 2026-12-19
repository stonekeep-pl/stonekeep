import { DataTypes, Model, Sequelize } from 'sequelize';

export const sequelize = new Sequelize(process.env.DATABASE_URL ?? 'sqlite::memory:');

export class Owner extends Model {
  declare id: number;
  declare firstName: string;
  declare lastName: string;
  declare email: string;
  declare phone: string | null;
  declare city: string | null;
}

export class Pet extends Model {
  declare id: number;
  declare species: string;
  declare weightKg: number;
  declare ownerId: number;
}

export class Visit extends Model {
  declare id: number;
  declare petId: number;
  declare day: string;
  declare note: string;
  declare price: number;
}

Owner.init(
  {
    firstName: DataTypes.STRING,
    lastName: DataTypes.STRING,
    email: DataTypes.STRING,
    phone: DataTypes.STRING,
    city: DataTypes.STRING,
  },
  { sequelize, modelName: 'owner' },
);
Pet.init({ species: DataTypes.STRING, weightKg: DataTypes.FLOAT, ownerId: DataTypes.INTEGER }, { sequelize, modelName: 'pet' });
Visit.init(
  { petId: DataTypes.INTEGER, day: DataTypes.STRING, note: DataTypes.TEXT, price: DataTypes.FLOAT },
  { sequelize, modelName: 'visit' },
);

import { DataSource } from 'typeorm';
import { Zamowienie } from './entities/Zamowienie';
import { Wysylka } from './entities/Wysylka';

export const AppDataSource = new DataSource({
  type: 'postgres',
  url: process.env.DATABASE_URL,
  entities: [Zamowienie, Wysylka],
});

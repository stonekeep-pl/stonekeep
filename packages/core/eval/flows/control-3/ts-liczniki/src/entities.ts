import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity()
export class Klient {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  email!: string;

  @Column()
  phone!: string;

  @Column()
  fullName!: string;

  @Column()
  address!: string;

  @Column()
  meterNo!: string;
}

@Entity()
export class Odczyt {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  meterNo!: string;

  @Column('float')
  kwh!: number;
}

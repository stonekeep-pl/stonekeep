import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity()
export class Zamowienie {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column()
  numer_zamowienia!: string;

  @Column()
  telefon!: string;

  @Column()
  email!: string;

  @Column()
  imie!: string;

  @Column()
  nazwisko!: string;

  @Column()
  miasto!: string;

  @Column({ nullable: true })
  pesel?: string;

  @Column()
  kwota!: number;

  @Column()
  status!: string;
}

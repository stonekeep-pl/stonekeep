import { Entity, PrimaryGeneratedColumn, Column } from 'typeorm';

@Entity()
export class Wysylka {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ nullable: true })
  odbiorca_telefon?: string;

  @Column({ nullable: true })
  odbiorca_miasto?: string;

  @Column({ nullable: true })
  numer_przesylki?: string;

  @Column({ nullable: true })
  waga?: number;
}

import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('tenants')
export class Tenant {
  @PrimaryGeneratedColumn()
  id: number;
  @Column()
  fullName: string;
  @Column()
  email: string;
  @Column()
  phone: string;
  @Column({ name: 'iban' })
  iban: string;
  @Column()
  floorLevel: number;
  @Column()
  active: boolean;
}

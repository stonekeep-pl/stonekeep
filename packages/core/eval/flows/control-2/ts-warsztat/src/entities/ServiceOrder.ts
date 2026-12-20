import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity()
export class ServiceOrder {
  @PrimaryGeneratedColumn() id!: number;
  @Column() orderNo!: string;
  @Column({ default: 'open' }) status!: string;
  @Column('float') laborTotal!: number;
  @Column() customerId!: number;
  @Column() day!: string;
  @Column({ default: 0 }) mileage!: number;
}

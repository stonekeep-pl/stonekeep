import { BaseEntity, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity()
export class Customer extends BaseEntity {
  @PrimaryGeneratedColumn() id!: number;
  @Column() firstName!: string;
  @Column() lastName!: string;
  @Column() email!: string;
  @Column({ nullable: true }) phone!: string;
  @Column({ nullable: true }) city!: string;
  @Column({ default: 0 }) visits!: number;
}

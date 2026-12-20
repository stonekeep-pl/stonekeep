import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import axios from 'axios';
import { Tenant } from './tenant.entity';
import { InsurerClient } from './insurer.client';
import { CreateTenantDto } from './create-tenant.dto';

@Injectable()
export class TenantsService {
  private readonly logger = new Logger(TenantsService.name);
  private lastEmail = '';

  constructor(
    @InjectRepository(Tenant) private readonly tenants: Repository<Tenant>,
    private readonly insurer: InsurerClient,
  ) {}

  async create(dto: CreateTenantDto): Promise<Tenant> {
    const saved = await this.tenants.save(dto); // EXPECT: contact -> storage; identity -> storage; financial -> storage
    this.logger.log(`Nowy najemca ${saved.id}`); // EXPECT-NONE
    this.logger.log(`Nowy najemca ${saved.fullName}`); // EXPECT: identity -> log
    await this.insurer.register(saved);
    return saved;
  }

  async remember(id: number): Promise<void> {
    const t = await this.tenants.findOneByOrFail({ id });
    this.lastEmail = t.email;
  }

  dump(): void {
    this.logger.debug(this.lastEmail); // EXPECT: contact -> log
  }

  async debts(): Promise<void> {
    const all = await this.tenants.find({ where: { active: true } });
    all
      .filter((t) => t.floorLevel > 3)
      .forEach((t) => this.logger.warn('zaległość', t.iban)); // EXPECT: financial -> log
    this.logger.warn(`Razem ${all.length}`); // EXPECT-NONE
    const byFlat = all.map(({ floorLevel, active }) => ({ floorLevel, active }));
    this.logger.verbose(JSON.stringify(byFlat)); // EXPECT-NONE
  }

  async iban(id: number) {
    const t = await this.tenants.findOneBy({ id });
    if (!t) {
      this.logger.error(`Brak najemcy ${id}`); // EXPECT-NONE
      return null;
    }
    this.logger.log(`Rachunek **** ${t.iban.slice(-4)}`); // EXPECT: financial -> log [mask]
    return t.iban;
  }
}

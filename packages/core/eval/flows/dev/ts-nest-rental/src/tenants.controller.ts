import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { TenantsService } from './tenants.service';
import { CreateTenantDto } from './create-tenant.dto';

@Controller('tenants')
export class TenantsController {
  constructor(private readonly service: TenantsService) {}

  @Post()
  add(@Body() dto: CreateTenantDto) {
    console.log('nowy', dto.email); // EXPECT: contact -> log
    console.log('mieszkanie', dto.floorLevel); // EXPECT-NONE
    return this.service.create(dto);
  }

  @Get(':id')
  one(@Param('id') id: string) {
    console.log('odczyt', id); // EXPECT-NONE
    return this.service.iban(Number(id));
  }
}

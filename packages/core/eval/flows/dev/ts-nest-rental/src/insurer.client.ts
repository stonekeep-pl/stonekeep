import { Injectable } from '@nestjs/common';
import axios, { type AxiosInstance } from 'axios';
import { insurer } from './config';
import { Tenant } from './tenant.entity';

@Injectable()
export class InsurerClient {
  private readonly http: AxiosInstance = axios.create({ baseURL: insurer.url });

  async register(tenant: Tenant): Promise<void> {
    await this.http.post('/policies', { name: tenant.fullName, mail: tenant.email }); // EXPECT: identity -> http; contact -> http
    await this.http.post('/flats', { flat: tenant.floorLevel }); // EXPECT-NONE
  }

  async cancel(tenant: Tenant) {
    const body = { ...tenant, phone: undefined, email: undefined, iban: undefined, fullName: undefined };
    await this.http.delete('/policies', { data: body }); // EXPECT-NONE
  }

  async quote(tenant: Tenant) {
    return axios.get(insurer.url + '/quote', { params: { tel: tenant.phone } }); // EXPECT: contact -> http
  }
}

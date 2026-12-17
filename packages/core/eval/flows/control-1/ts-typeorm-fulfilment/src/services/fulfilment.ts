import axios from 'axios';
import { AppDataSource } from '../data-source';
import { Zamowienie } from '../entities/Zamowienie';
import { Wysylka } from '../entities/Wysylka';
import { audit } from './audit';

export class FulfilmentService {
  private readonly log = console;
  private readonly crm = process.env.CRM_ENDPOINT as string;
  private readonly orders = AppDataSource.getRepository(Zamowienie);
  private readonly shipments = AppDataSource.getRepository(Wysylka);

  async pack(id: number) {
    const zam = await this.orders.findOneBy({ id });
    if (!zam) return;

    this.log.info(`pakowanie ${zam.numer_zamowienia} kwota ${zam.kwota}`); // EXPECT-NONE
    this.log.warn(`brak adresu dla ${zam.imie} ${zam.nazwisko}`); // EXPECT: identity -> log
    audit.info('telefon klienta', zam.telefon); // EXPECT: contact -> log
    audit.info('status', zam.status); // EXPECT-NONE

    const w = new Wysylka();
    w.odbiorca_telefon = zam.telefon;
    w.odbiorca_miasto = zam.miasto;
    await this.shipments.save(w); // EXPECT: contact -> storage; location -> storage

    const bare = new Wysylka();
    bare.numer_przesylki = `P-${zam.numer_zamowienia}`;
    bare.waga = 2;
    await this.shipments.save(bare); // EXPECT-NONE

    await axios.post(this.crm, { numer: zam.numer_zamowienia, email: zam.email }); // EXPECT: contact -> http
    await axios.post(this.crm, { numer: zam.numer_zamowienia, kwota: zam.kwota, status: zam.status }); // EXPECT-NONE
  }

  async sendSms(zam: Zamowienie) {
    const phone = zam.telefon;
    await axios.post(process.env.SMS_GATEWAY_URL as string, { to: phone, text: 'Paczka w drodze' }); // EXPECT: contact -> http
    const notAPhone = zam.numer_zamowienia;
    await axios.post(process.env.SMS_GATEWAY_URL as string, { to: notAPhone, text: 'Paczka w drodze' }); // EXPECT-NONE
  }

  async peselCheck(zam: Zamowienie) {
    if (zam.pesel && zam.pesel.length === 11) {
      console.log('pesel ma 11 znakow'); // EXPECT-NONE
    }
    console.log('pesel', zam.pesel); // EXPECT: government_id -> log
    const { telefon, email, ...bezDanych } = zam;
    console.log('rekord', bezDanych); // EXPECT: identity -> log; location -> log; government_id -> log
    void telefon; void email;
  }

  async dump(zams: Zamowienie[]) {
    zams.map((z) => audit.info('lista', z.nazwisko)); // EXPECT: identity -> log
    zams.map((z) => audit.info('lista', z.numer_zamowienia)); // EXPECT-NONE
  }
}

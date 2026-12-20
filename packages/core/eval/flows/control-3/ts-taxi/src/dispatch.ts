import type { Przejazd } from '@prisma/client';

const DRIVER_PUSH_URL = process.env.DRIVER_PUSH_URL as string;

export class Dispatcher {
  private kolejka = new Map<number, { adres: string; tel: string }>();

  dodaj(p: Przejazd) {
    this.kolejka.set(p.id, { adres: p.pickupAddress, tel: p.phone });
  }

  ile() {
    return this.kolejka.size;
  }

  async rozeslij() {
    for (const [id, wpis] of this.kolejka) {
      await fetch(DRIVER_PUSH_URL, { // EXPECT: location -> http
        method: 'POST',
        body: JSON.stringify({ id, odbior: wpis.adres }),
      });
    }
  }

  async przypomnij(lista: Przejazd[]) {
    await Promise.all(lista.map((p) => fetch(DRIVER_PUSH_URL + '/remind', { method: 'POST', body: JSON.stringify({ do: p.phone, status: p.status }) }))); // EXPECT: contact -> http
  }
}

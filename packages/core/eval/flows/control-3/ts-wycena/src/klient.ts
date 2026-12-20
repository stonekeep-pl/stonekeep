import type { Wycena } from '@prisma/client';
import { logger } from './logger';

const OPERAT_URL = process.env.OPERAT_URL as string;

export class KlientOperatu {
  private kontakt: string;
  private podpis: string;
  numer: string;

  constructor(zlecenie: Wycena) {
    this.kontakt = zlecenie.email;
    this.podpis = `${zlecenie.firstName} ${zlecenie.lastName}`;
    this.numer = zlecenie.numer;
  }

  async powiadom() {
    await fetch(OPERAT_URL + '/powiadom', { method: 'POST', body: JSON.stringify({ do: this.kontakt, podpis: this.podpis }) }); // EXPECT: contact -> http; identity -> http
    logger.info({ numer: this.numer }); // EXPECT-NONE
  }
}

export function powiadomPoZapisie(z: Wycena) {
  if (!z.email) return;
  return fetch(OPERAT_URL + '/ping', { method: 'POST', body: z.email }).then((r) => { // EXPECT: contact -> http
    logger.info({ status: r.status, wlasciciel: z.lastName }); // EXPECT: identity -> log
  });
}

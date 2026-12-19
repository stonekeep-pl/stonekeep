import axios from 'axios';
import { ASYSTENT_URL } from './adresy';
import { dziennik } from './dziennik';
import type { Zamowienie } from './modele';

export async function zapytajAsystenta(zamowienie: Zamowienie, pytanie: string): Promise<void> {
  dziennik.info({ pytanie, telefon: zamowienie.telefon_odbiorcy });
  await axios.post(ASYSTENT_URL, {
    pytanie,
    status: zamowienie.status,
    telefon: zamowienie.telefon_odbiorcy,
  });
}

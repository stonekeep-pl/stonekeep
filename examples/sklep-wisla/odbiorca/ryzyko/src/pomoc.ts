import axios from 'axios';
import { ASYSTENT_URL } from './adresy';
import type { Klient, Zamowienie } from './modele';

export async function zapytajAsystenta(klient: Klient, zamowienie: Zamowienie): Promise<void> {
  await axios.post(ASYSTENT_URL, { status: zamowienie.status, telefon: klient.telefon });
}

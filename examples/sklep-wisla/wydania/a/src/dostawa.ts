import axios from 'axios';
import { KURIER_URL } from './adresy';
import type { Klient, Zamowienie } from './modele';

export async function zlecDostawe(klient: Klient, zamowienie: Zamowienie): Promise<void> {
  await axios.post(KURIER_URL, { telefon: klient.telefon, adres: zamowienie.adres_dostawy });
}

import axios from 'axios';
import { ASYSTENT_URL } from './adresy';
import type { Zamowienie } from './modele';

export async function zapytajAsystenta(zamowienie: Zamowienie): Promise<void> {
  await axios.post(ASYSTENT_URL, { status: zamowienie.status });
}

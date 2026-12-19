import axios from 'axios';
import type { Przejazd } from '@prisma/client';

const MAPY_URL = process.env.MAPY_URL as string;

export async function geokoduj(p: Przejazd) {
  const odp = await axios.get(MAPY_URL + '/geokoduj', { params: { q: p.dropoffAddress } }); // EXPECT: location -> http
  return odp.data;
}

export async function opisTrasy(p: Przejazd) {
  let opis = p.fullName;
  opis = `przejazd #${p.id} (${p.status})`;
  await axios.post(MAPY_URL + '/opis', { opis }); // EXPECT-NONE
}

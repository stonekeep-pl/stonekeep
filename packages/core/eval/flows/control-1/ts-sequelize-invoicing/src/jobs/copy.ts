import { Klient } from '../models/Klient';
import { Faktura } from '../models/Faktura';

export async function copyBuyer(klientId: number) {
  const k = await Klient.findByPk(klientId);
  if (!k) return;
  await Faktura.create({ numer: 'FV/X', nabywca_email: k.email, kwota: 0 }); // EXPECT: contact -> storage
  await Faktura.create({ numer: 'FV/Y', nabywca_nazwisko: k.nazwisko }); // EXPECT: identity -> storage
  await Faktura.create({ numer: 'FV/Z', termin: '2026-12-31', kwota: 12 }); // EXPECT-NONE
  await Faktura.update({ kwota: 10 }, { where: { id: k.id } }); // EXPECT-NONE
}

import fs from 'fs';
import { writeFileSync, appendFileSync } from 'node:fs';
import { Klient } from '../models/Klient';
import { Faktura } from '../models/Faktura';

const OUT = './out/faktury.csv';

export async function exportInvoices() {
  const k = await Klient.findByPk(1);
  if (!k) return;

  fs.writeFileSync(OUT, `numer;kwota\nFV/1;100\n`); // EXPECT-NONE
  const header = ['numer', 'nabywca', 'nr_konta'].join(';');
  fs.writeFileSync(OUT, header + '\n' + k.nr_konta); // EXPECT: financial -> export

  const f = await Faktura.findOne({ where: { numer: 'FV/2026/12' } });
  if (!f) return;
  const line = [f.numer, f.kwota, f.termin].join(';');
  appendFileSync(OUT, line + '\n'); // EXPECT-NONE
  const line2 = [f.numer, f.kwota, f.nabywca_email].join(';');
  appendFileSync(OUT, line2 + '\n'); // EXPECT: contact -> export
  const stream = fs.createWriteStream('./out/klienci.txt');
  stream.write(`${k.imie};${k.nazwisko}\n`); // EXPECT: identity -> export
  stream.write(`${k.segment}\n`); // EXPECT-NONE
  stream.end();
}

export async function archiveAll() {
  const wszyscy = await Klient.findAll();
  for (const klient of wszyscy) {
    const urodz = klient.data_urodzenia;
    writeFileSync(`./out/${klient.id}.txt`, urodz); // EXPECT: demographic -> export
    writeFileSync(`./out/seg-${klient.id}.txt`, klient.segment); // EXPECT-NONE
  }
  const masked = wszyscy.map((w) => w.telefon.slice(-3));
  writeFileSync('./out/telefony.txt', masked.join('\n')); // EXPECT: contact -> export [mask]
  const maskedConst = wszyscy.map((w) => 'xxx');
  writeFileSync('./out/telefony2.txt', maskedConst.join('\n')); // EXPECT-NONE
}

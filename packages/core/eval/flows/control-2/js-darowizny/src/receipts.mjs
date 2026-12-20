import { createCipheriv, createHash } from 'node:crypto';
import fs from 'node:fs';
import { prisma } from './prisma.mjs';

const RECEIPT_KEY = Buffer.from(process.env.RECEIPT_KEY || '', 'hex');

function encryptPesel(pesel) {
  const cipher = createCipheriv('aes-256-ecb', RECEIPT_KEY, null);
  return Buffer.concat([cipher.update(pesel, 'utf8'), cipher.final()]).toString('hex');
}

export async function writePitFile(path, year) {
  const donations = await prisma.donation.findMany({ where: { status: 'paid' } });
  for (const don of donations) {
    const d = await prisma.donor.findUnique({ where: { id: don.donorId } });
    if (!d || !d.pesel) continue;
    fs.appendFileSync(path, [d.lastName, d.firstName, d.pesel, don.kwota, year].join(';') + '\n'); // EXPECT: identity -> export; government_id -> export
    fs.appendFileSync(path + '.enc', encryptPesel(d.pesel) + ';' + don.kwota + '\n'); // EXPECT: government_id -> export [encrypt]
    fs.appendFileSync(path + '.sum', `${don.campaign};${don.kwota}\n`); // EXPECT-NONE
  }
  console.log(`PIT ${year}: ${donations.length} donations`); // EXPECT-NONE
}

export async function fingerprint(donorId, posthog) {
  const donor = await prisma.donor.findUnique({ where: { id: donorId } });
  const id = createHash('sha1').update(donor.email).digest('hex');
  posthog.capture({ distinctId: id, event: 'receipt_sent' }); // EXPECT: contact -> analytics [hash]
}

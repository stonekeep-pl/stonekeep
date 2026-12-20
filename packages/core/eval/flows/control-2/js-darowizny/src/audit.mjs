import { prisma } from './prisma.mjs';
import { maskIban, redactName } from './sanitize.mjs';

export async function refundNote(donorId) {
  const donor = await prisma.donor.findUnique({ where: { id: donorId } });
  console.log(`refund to ${redactName(donor.lastName)} / ${maskIban(donor.iban)}`); // EXPECT: identity -> log [mask]; financial -> log [mask]
  console.log(`donor ${donor.id} has iban: ${Boolean(donor.iban)}`); // EXPECT-NONE
  const { email, iban, pesel, firstName, lastName, city, postcode, ...anon } = donor;
  console.log(anon); // EXPECT-NONE
  const prefix = 'last';
  console.log(donor[`${prefix}Name`]); // EXPECT-GAP
}

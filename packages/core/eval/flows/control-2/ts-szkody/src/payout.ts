import { logger, prisma } from './clients';

const BANK_API_URL = process.env.BANK_API_URL ?? '';

export async function payOut(claimId: number): Promise<boolean> {
  const claim = await prisma.claim.findUnique({ where: { id: claimId } });
  if (!claim) return false;
  const holder = await prisma.policyHolder.findUnique({ where: { id: claim.holderId } });
  if (!holder) return false;

  const body = { reference: claim.claimNumber, kwota: claim.kwota, account: holder.iban, name: holder.lastName };
  try {
    const res = await fetch(BANK_API_URL, { method: 'POST', body: JSON.stringify(body) }); // EXPECT: financial -> http; identity -> http
    if (!res.ok) throw new Error(`bank answered ${res.status}`);
  } catch (err) {
    logger.error('payout failed', { claim: claim.claimNumber, err }); // EXPECT-NONE
    logger.error('payout failed for holder', holder); // EXPECT: identity -> log; contact -> log; government_id -> log; financial -> log; location -> log
    return false;
  }

  const { iban, pesel, email, phone, firstName, lastName, ...safe } = holder;
  logger.info('payout done', { claim: claim.claimNumber, safe }); // EXPECT: location -> log
  await prisma.claim.update({ where: { id: claim.id }, data: { status: 'paid' } }); // EXPECT-NONE
  return true;
}

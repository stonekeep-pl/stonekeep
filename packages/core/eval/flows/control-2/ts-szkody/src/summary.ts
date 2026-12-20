import { ai, prisma } from './clients';

async function load(claimId: number) {
  const claim = await prisma.claim.findUnique({ where: { id: claimId } });
  if (!claim) return null;
  const holder = await prisma.policyHolder.findUnique({ where: { id: claim.holderId } });
  return holder ? { claim, holder } : null;
}

export async function summarizeClaim(claimId: number) {
  const found = await load(claimId);
  if (!found) return null;
  const { claim, holder } = found;
  const prompt = [
    `Claim ${claim.claimNumber} status ${claim.status}`,
    `Holder: ${holder.firstName} ${holder.lastName}`,
    claim.description,
  ].join('\n');
  const msg = await ai.messages.create({ // EXPECT: identity -> ai
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    messages: [{ role: 'user', content: prompt }],
  });
  return msg;
}

export async function summarizeAnonymous(claimId: number) {
  const found = await load(claimId);
  if (!found) return null;
  const { claim, holder } = found;
  const known = Boolean(holder.pesel) && holder.city !== null;
  const prompt = `Claim ${claim.claimNumber} (${claim.status}), amount ${claim.kwota} PLN, holder verified: ${known}\n${claim.description}`;
  return ai.messages.create({ // EXPECT-NONE
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    messages: [{ role: 'user', content: prompt }],
  });
}

import Anthropic from '@anthropic-ai/sdk';
import { prisma } from './prisma.mjs';

const client = new Anthropic();

export async function draftThanks(donationId) {
  const don = await prisma.donation.findUnique({ where: { id: donationId } });
  const donor = await prisma.donor.findUnique({ where: { id: don.donorId } });
  const msg = await client.messages.create({ // EXPECT: identity -> ai; location -> ai
    model: 'claude-sonnet-4-5',
    max_tokens: 400,
    messages: [{ role: 'user', content: `Napisz podziekowanie dla ${donor.firstName} z miasta ${donor.city} za ${don.kwota} PLN` }],
  });
  return msg.content;
}

export async function draftCampaignUpdate(campaign) {
  const donations = await prisma.donation.findMany({ where: { campaign } });
  const donors = await prisma.donor.findMany();
  const total = donations.reduce((sum, d) => sum + d.kwota, 0);
  const msg = await client.messages.create({ // EXPECT-NONE
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    messages: [{ role: 'user', content: `Kampania ${campaign}: ${donations.length} wplat, razem ${total} PLN, ${donors.length} darczyncow` }],
  });
  return msg.content;
}

import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { hashId, makeTicketCode } from '@/lib/hash';
import { logger } from '@/lib/logger';
import { posthog } from '@/lib/posthog';
import { attendees } from '@/lib/schema';

const NEWSLETTER_URL = process.env.NEWSLETTER_URL ?? '';

export async function POST(request: Request) {
  const body = await request.json();
  const { email, firstName, lastName, ticketType = 'standard', newsletter, ...meta } = body;
  const code = makeTicketCode(ticketType);

  await db.insert(attendees).values({ email, firstName, lastName, ticketCode: code, ticketType }); // EXPECT: contact -> storage; identity -> storage
  posthog.capture({ distinctId: hashId(email), event: 'registered', properties: { ticketType } }); // EXPECT: contact -> analytics [hash]
  posthog.capture({ distinctId: code, event: 'ticket_issued' }); // EXPECT-NONE
  logger.info({ meta }, 'registration meta'); // EXPECT-REVIEW: log

  if (newsletter) {
    await fetch(NEWSLETTER_URL, { method: 'POST', body: JSON.stringify({ email }) }); // EXPECT: contact -> http
  }
  logger.info({ ticketType, hasName: Boolean(firstName && lastName) }, 'registered'); // EXPECT-NONE
  logger.info(`ticket mail goes to ...${email.slice(-4)}`); // EXPECT: contact -> log [mask]
  return NextResponse.json({ code });
}

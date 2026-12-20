import { eq } from 'drizzle-orm';
import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { logger } from '@/lib/logger';
import { posthog } from '@/lib/posthog';
import { attendees } from '@/lib/schema';

const PRINTER_URL = process.env.PRINTER_URL ?? '';

export async function POST(request: Request) {
  const { code, gate, field } = await request.json();
  const rows = await db.select().from(attendees).where(eq(attendees.ticketCode, code));
  const attendee = rows[0];
  if (!attendee) {
    logger.warn({ code, gate }, 'unknown ticket'); // EXPECT-NONE
    return NextResponse.json({ ok: false }, { status: 404 });
  }

  logger.info({ gate, ticket: attendee.ticketCode, who: attendee.lastName }, 'entry'); // EXPECT: identity -> log
  logger.info({ gate, ticket: attendee.ticketCode, used: attendee.used }, 'entry ok'); // EXPECT-NONE

  let who = attendee.lastName;
  who = 'gosc';
  logger.info({ who, gate }, 'badge label'); // EXPECT-NONE

  await fetch(PRINTER_URL, { // EXPECT: identity -> http
    method: 'POST',
    body: JSON.stringify({ line1: `${attendee.firstName} ${attendee.lastName}`, line2: attendee.ticketType }),
  });

  posthog.capture({ distinctId: 'scanner', event: 'scan', properties: { value: (attendee as any)[field] } }); // EXPECT-GAP
  return NextResponse.json({ ok: true });
}

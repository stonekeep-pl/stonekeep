import { NextResponse } from 'next/server';
import { logger } from '@/lib/logger';

const WAITLIST_URL = process.env.WAITLIST_URL ?? '';
const queue: string[] = [];

export async function POST(request: Request) {
  const form = await request.formData();
  const email = String(form.get('email'));
  const city = String(form.get('city'));
  const ticketType = String(form.get('ticketType'));

  queue.push(ticketType);
  const position = queue.length;
  logger.info({ position, ticketType }, 'waitlist position'); // EXPECT-NONE

  await fetch(WAITLIST_URL, { method: 'POST', body: JSON.stringify({ email, city, ticketType }) }); // EXPECT: contact -> http; location -> http
  const known = email.includes('@');
  logger.info({ known }, 'waitlist email looked valid'); // EXPECT-NONE
  return NextResponse.json({ position });
}

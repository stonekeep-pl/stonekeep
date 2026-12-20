import { logger } from './logger';

const SMS_GATEWAY_URL = process.env.SMS_GATEWAY_URL ?? '';

export async function wyslijSms(to: string, text: string): Promise<boolean> {
  const res = await fetch(SMS_GATEWAY_URL, { method: 'POST', body: JSON.stringify({ to, text }) }); // EXPECT: contact -> http; identity -> http
  logger.info({ status: res.status }, 'sms gateway answered'); // EXPECT-NONE
  return res.ok;
}

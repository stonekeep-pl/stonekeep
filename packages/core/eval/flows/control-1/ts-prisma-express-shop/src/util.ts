import { createHash } from 'crypto';

export function maskPhone(phone: string): string {
  return phone.replace(/\d(?=\d{3})/g, '*');
}

export function sha(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

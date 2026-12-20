import { createHash, randomBytes } from 'node:crypto';

export function hashId(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function makeTicketCode(type: string): string {
  return `${type.slice(0, 3).toUpperCase()}-${randomBytes(4).toString('hex')}`;
}

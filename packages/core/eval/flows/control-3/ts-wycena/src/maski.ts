export function maskPhone(v: string): string {
  return '***' + v.slice(-3);
}

export function maskujEmail(v: string): string {
  return v.replace(/^[^@]+/, '***');
}

export function ileZnakow(v: string | null | undefined): number {
  return v ? v.length : 0;
}

export function maTelefon(v?: string | null): boolean {
  return Boolean(v && v.length > 6);
}

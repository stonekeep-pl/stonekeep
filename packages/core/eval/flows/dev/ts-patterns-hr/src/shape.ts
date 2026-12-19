import type { Candidate } from './types';

export function invite(c: Candidate, send: (text: string) => void): void {
  console.log('zaproszenie', c.stage); // EXPECT-NONE
  console.log('zaproszenie', c.person.phone); // EXPECT: contact -> log
  console.log(hide(c.person.email)); // EXPECT: contact -> log [mask]
  send(c.person.email);
}

const hide = (email: string): string => email.replace(/^[^@]+/, '***');

export async function upload(list: Candidate[]): Promise<void> {
  const body = new FormData();
  body.append('ile', String(list.length));
  await fetch(process.env.PAYROLL_URL!, { method: 'POST', body }); // EXPECT-NONE
  body.append('kontakt', list.map(({ person }) => person.phone).join());
  await fetch(process.env.PAYROLL_URL!, { method: 'POST', body }); // EXPECT: contact -> http
}

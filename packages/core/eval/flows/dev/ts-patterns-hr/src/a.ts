import { PrismaClient, type Employee } from '@prisma/client';
import { GoogleGenAI } from '@google/genai';
import { request } from 'undici';
import pino, { type Logger } from 'pino';
import fs from 'node:fs';
import { z } from 'zod';
import { EmployeeRepo } from './repo';
import * as fmt from './fmt';

const prisma = new PrismaClient();
const PAYROLL_URL = process.env.PAYROLL_URL ?? '';
const base: Logger = pino();
enum Level { Low, High }

abstract class Job<T> {
  protected readonly logger = base.child({ job: this.constructor.name });
  abstract load(): Promise<T[]>;
  abstract line(row: T): string;
  async run(): Promise<void> {
    for (const row of await this.load()) this.logger.info(this.line(row)); // EXPECT: identity -> log
    this.logger.info('koniec'); // EXPECT-NONE
  }
}

class NameJob extends Job<Employee> {
  load() {
    return prisma.employee.findMany();
  }
  line(row: Employee): string {
    return `${row.last_name}`;
  }
}

export async function transfer(id: number) {
  const repo = new EmployeeRepo(prisma);
  const e = await repo.byId(id);
  if (!e) return;
  await request(PAYROLL_URL, { method: 'POST', body: JSON.stringify(fmt.payment(e)) }); // EXPECT: financial -> http; identity -> http
  await request(PAYROLL_URL, { method: 'POST', body: JSON.stringify({ seats: e.seats, level: Level.High }) }); // EXPECT-NONE
  const { pesel = '' } = e;
  base.info(pesel.substring(0, 2)); // EXPECT: government_id -> log [mask]
  base.info({ ok: pesel.length === 11 }); // EXPECT-NONE
  const ai = new GoogleGenAI({ apiKey: 'x' });
  await ai.models.generateContent({ model: 'g', contents: `Oceń: ${fmt.initials(e)}` }); // EXPECT: identity -> ai [mask]
  await ai.models.generateContent({ model: 'g', contents: `Zespół ${e.team}` }); // EXPECT-NONE
  const out = fs.createWriteStream('x.csv');
  out.write(`${e.team};${e.seats}\n`); // EXPECT-NONE
  out.write(`${e.team};${e.work_email}\n`); // EXPECT: contact -> export
  await new NameJob().run();
}

const schema = z.object({ email: z.string().email(), seats: z.number() });
export async function accept(req: import('express').Request) {
  const data = schema.parse(req.body);
  base.info({ email: data.email }); // EXPECT: contact -> log
  base.info({ seats: data.seats }); // EXPECT-NONE
}

export async function bulk(ids: number[]) {
  const [staff, count] = await Promise.all([prisma.employee.findMany({ where: { id: { in: ids } } }), prisma.employee.count()]);
  base.info({ count }); // EXPECT-NONE
  const byTeam = new Map<string, Employee[]>();
  for (const s of staff) {
    const list = byTeam.get(s.team) ?? [];
    list.push(s);
    byTeam.set(s.team, list);
  }
  base.info([...byTeam.keys()].join()); // EXPECT-NONE
  const mails = Object.fromEntries(staff.map((s) => [s.id, s.work_email]));
  base.info(mails); // EXPECT: contact -> log
  const index: Record<number, string> = {};
  staff.forEach((s) => {
    index[s.id] = s.pesel;
  });
  base.info(index); // EXPECT: government_id -> log
  const teams = new Set(staff.map((s) => s.team));
  base.info([...teams]); // EXPECT-NONE
  const first = staff.find((s) => s.seats > 3);
  base.warn(first?.iban); // EXPECT: financial -> log
  const sorted = staff.sort((a, b) => a.last_name.localeCompare(b.last_name));
  base.warn(sorted.map((s) => s.id)); // EXPECT-NONE
  switch (staff[0].seats) {
    case 1:
      base.info(staff[0].team); // EXPECT-NONE
      break;
    default:
      base.info(staff[0].first_name); // EXPECT: identity -> log
  }
}

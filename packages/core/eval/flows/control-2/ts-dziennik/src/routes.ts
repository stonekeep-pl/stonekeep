import fs from 'node:fs';
import { Router } from 'express';
import type { Student } from '@prisma/client';
import { prisma } from './db';
import { logger } from './logger';

export const router = Router();

router.post('/enrol', async (req, res) => {
  const { firstName, lastName, pesel, parentEmail, parentPhone = '', className, ...extra } = req.body;
  const created = await prisma.student.create({ // EXPECT: identity -> storage; government_id -> storage; contact -> storage
    data: { firstName, lastName, pesel, parentEmail, parentPhone, className },
  });
  logger.info({ id: created.id, className }, 'enrolled'); // EXPECT-NONE
  logger.warn(extra, 'unknown fields in enrol form'); // EXPECT-REVIEW: log
  res.status(201).json({ id: created.id });
});

export async function exportRegister(className: string, file: string) {
  const rows = await prisma.student.findMany({ where: { className } });
  const lines = rows.map((r) => [r.id, r.lastName, r.className].join(';'));
  fs.writeFileSync(file, lines.join('\n')); // EXPECT: identity -> export
  const idsOnly = rows.map((r) => r.id).join(',');
  fs.writeFileSync(file + '.ids', idsOnly); // EXPECT-NONE
}

export function stripForArchive(s: Student) {
  const copy: any = { ...s };
  delete copy.pesel;
  delete copy.parentEmail;
  delete copy.parentPhone;
  delete copy.firstName;
  delete copy.lastName;
  delete copy.city;
  logger.info(copy, 'archive row'); // EXPECT-NONE
  return copy;
}

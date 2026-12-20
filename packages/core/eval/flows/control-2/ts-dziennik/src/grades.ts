import type { Student } from '@prisma/client';
import { prisma } from './db';
import { logger } from './logger';

export function publicView(student: Student) {
  const { pesel, parentEmail, parentPhone, ...rest } = student;
  logger.debug(rest, 'public view'); // EXPECT: identity -> log; location -> log
  return rest;
}

export async function classReport(className: string) {
  const students = await prisma.student.findMany({ where: { className } });
  const total = students.length;
  const withPesel = students.filter((s) => s.pesel).length;
  const avg = students.reduce((sum, s) => sum + s.average, 0) / (total || 1);
  logger.info({ className, total, withPesel, avg }, 'class report'); // EXPECT-NONE
  const names = students.map((s) => `${s.firstName} ${s.lastName}`);
  logger.info({ className, names }, 'roster'); // EXPECT: identity -> log
  return { total, avg };
}

export function pick(student: Student, key: string) {
  logger.info({ value: (student as any)[key] }, 'picked field'); // EXPECT-GAP
}

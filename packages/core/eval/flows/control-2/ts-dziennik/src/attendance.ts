import { prisma } from './db';
import { logger } from './logger';
import { wyslijSms } from './sms';

export async function markAbsent(studentId: number, day: string): Promise<boolean> {
  const student = await prisma.student.findUnique({ where: { id: studentId } });
  if (!student) return false;
  await prisma.attendance.create({ data: { studentId: student.id, day, present: false } }); // EXPECT-NONE
  logger.info({ studentId: student.id, klasa: student.className }, 'absence noted'); // EXPECT-NONE
  await wyslijSms(student.parentPhone, `Uczen ${student.firstName} byl nieobecny ${day}`);
  return true;
}

export async function absenceStreak(studentId: number): Promise<number> {
  const rows = await prisma.attendance.findMany({ where: { studentId }, orderBy: { day: 'desc' } });
  let streak = 0;
  for (const r of rows) {
    if (r.present) break;
    streak += 1;
  }
  const student = await prisma.student.findUnique({ where: { id: studentId } });
  logger.info({ streak, hasParentPhone: Boolean(student?.parentPhone) }, 'streak'); // EXPECT-NONE
  return streak;
}

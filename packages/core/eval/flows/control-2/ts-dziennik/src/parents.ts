import { prisma } from './db';
import { logger } from './logger';
import { maskPhone } from './mask';
import { wyslijSms } from './sms';

export function notifyParents(className: string, text: string) {
  return prisma.student.findMany({ where: { className } }).then((list) => {
    list.forEach((s) => {
      logger.info(`sms to ${maskPhone(s.parentPhone)} for ${s.lastName}`); // EXPECT: contact -> log [mask]; identity -> log
      void wyslijSms(s.parentPhone, text);
    });
    logger.info(`sent ${list.length} messages to class ${className}`); // EXPECT-NONE
  });
}

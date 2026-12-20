import winston from 'winston';
const logger = winston.createLogger({});
export function log(text, extra) {
  logger.info(text, { extra }); // EXPECT: contact -> log
}

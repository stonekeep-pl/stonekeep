import winston from 'winston';

const logger = winston.createLogger({ transports: [new winston.transports.Console()] });

export function maskPhone(v: string): string {
  return v.slice(-3).padStart(v.length, '*');
}

export function log(tekst: string) {
  logger.info(tekst); // EXPECT: identity -> log; contact -> log [mask]
}

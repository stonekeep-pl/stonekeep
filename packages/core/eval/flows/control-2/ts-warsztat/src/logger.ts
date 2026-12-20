import pino from 'pino';

export type Logger = ReturnType<typeof pino>;
export const rootLogger: Logger = pino();

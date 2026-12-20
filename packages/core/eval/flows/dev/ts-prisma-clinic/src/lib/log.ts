import winston from 'winston';
const root = winston.createLogger({ level: 'info', transports: [new winston.transports.Console()] });
export const log = root.child({ app: 'clinic' });
export default log;

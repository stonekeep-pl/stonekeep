import Anthropic from '@anthropic-ai/sdk';
import { PrismaClient } from '@prisma/client';
import { Analytics } from '@segment/analytics-node';
import winston from 'winston';

export const prisma = new PrismaClient();
export const ai = new Anthropic();
export const analytics = new Analytics({ writeKey: process.env.SEGMENT_KEY ?? '' });
export const logger = winston.createLogger({
  level: 'info',
  transports: [new winston.transports.Console()],
});

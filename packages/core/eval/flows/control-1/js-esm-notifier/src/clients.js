import pino from 'pino';
import OpenAI from 'openai';
import { Analytics } from '@segment/analytics-node';
import { PrismaClient } from '@prisma/client';

export const log = pino({ level: 'info' });
export const openai = new OpenAI();
export const analytics = new Analytics({ writeKey: 'test' });
export const prisma = new PrismaClient();

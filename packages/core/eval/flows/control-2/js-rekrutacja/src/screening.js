import { prisma } from './db.js';
import { Screener } from './ai.js';

const screener = new Screener();

export async function scoreCandidate(id) {
  const c = await prisma.candidate.findUnique({ where: { id } });
  const review = await screener.ask(`Kandydat ${c.firstName} ${c.lastName} z ${c.city}: ${c.cvText}`);
  const anon = await screener.ask(`Stanowisko ${c.position}, dotychczasowa ocena ${c.score}`);
  return { review, anon };
}

export async function pipelineStats() {
  const all = await prisma.candidate.findMany();
  const total = all.length;
  const avg = total ? all.reduce((s, c) => s + c.score, 0) / total : 0;
  return screener.digest({ total, avg });
}

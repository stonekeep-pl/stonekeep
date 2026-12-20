import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { czyMaRachunek, zleceniePlatnosci } from '@/lib/oplaty';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const d = await prisma.dziecko.findUnique({ where: { id: Number(params.id) } });
  if (!d) return NextResponse.json({ blad: 'brak' }, { status: 404 });
  console.log('odczyt', d.id, d.grupa); // EXPECT-NONE
  console.log('ma diagnozę:', d.diagnosis !== null); // EXPECT-NONE
  const ok = await czyMaRachunek(d.rodzicId);
  console.log('rachunek', ok); // EXPECT-NONE
  if (d.grupa === 'Z') console.warn(`${d.firstName} ${d.lastName}: ${d.diagnosis}`); // EXPECT: identity -> log; health -> log
  await zleceniePlatnosci(d.rodzicId, 350);
  return NextResponse.json({ id: d.id, grupa: d.grupa });
}

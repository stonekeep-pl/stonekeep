import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/db';
import { zapiszListe, eksportDlaUrzedu } from '@/lib/eksport';

export async function POST(request: NextRequest) {
  const dane = await request.json();
  const { rodzic = {}, dziecko = {} } = dane;
  const { email, phone } = rodzic;
  const zapis = await prisma.rodzic.create({ // EXPECT: contact -> storage; identity -> storage
    data: { email, phone, firstName: rodzic.firstName ?? '', lastName: rodzic.lastName ?? '', iban: null },
  });
  console.log('zapis rodzica', zapis.id); // EXPECT-NONE
  const d = await prisma.dziecko.create({ // EXPECT: identity -> storage; government_id -> storage; health -> storage
    data: { firstName: dziecko.firstName, lastName: dziecko.lastName, pesel: dziecko.pesel, diagnosis: dziecko.diagnosis ?? null, grupa: 'A', rodzicId: zapis.id },
  });
  console.log(`dziecko ${d.grupa}`); // EXPECT-NONE
  console.log(`pesel dziecka *******${d.pesel.slice(-4)}`); // EXPECT: government_id -> log [mask]
  const sekcja = String(dane.sekcja);
  console.log(rodzic[sekcja]); // EXPECT-GAP
  console.log(dane); // EXPECT-REVIEW: log
  await zapiszListe(d.grupa);
  await eksportDlaUrzedu();
  return NextResponse.json({ id: d.id }, { status: 201 });
}

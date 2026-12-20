import { prisma } from './db.js';

const CALENDAR_URL = process.env.CALENDAR_URL;
const HR_WEBHOOK_URL = process.env.HR_WEBHOOK_URL;

export async function scheduleInterview(id, when) {
  const c = await prisma.candidate.findUnique({ where: { id } });
  return fetch(CALENDAR_URL, { // EXPECT: contact -> http
    method: 'POST',
    body: JSON.stringify({ attendees: [c.email], title: `Rozmowa: ${c.position}`, when }),
  })
    .then((r) => r.json())
    .then((data) => {
      console.log(`calendar event ${data.id} for ${c.lastName}`); // EXPECT: identity -> log
      return data.id;
    });
}

export async function moveStage(id, stage) {
  const c = await prisma.candidate.update({ where: { id }, data: { stage } }); // EXPECT-NONE
  await fetch(HR_WEBHOOK_URL, { method: 'POST', body: JSON.stringify({ id: c.id, stage: c.stage, score: c.score }) }); // EXPECT-NONE
  const hasPhone = Boolean(c.phone);
  console.log(`candidate ${c.id} moved to ${stage}, phone known: ${hasPhone}`); // EXPECT-NONE
}

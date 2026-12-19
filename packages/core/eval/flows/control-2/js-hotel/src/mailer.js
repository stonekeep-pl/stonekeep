const MAIL_URL = process.env.MAIL_URL || '';

export async function sendMail(to, subject, body) {
  await fetch(MAIL_URL, { method: 'POST', body: JSON.stringify({ to, subject, body }) }); // EXPECT: contact -> http; identity -> http
}

export async function alertFrontDesk(text) {
  await sendMail('recepcja@hotel.example', 'Alert', text);
}

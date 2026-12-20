const SEKRETARIAT_URL = process.env.SEKRETARIAT_URL as string;

export async function POST(request: Request) {
  const form = await request.formData();
  const email = form.get('email');
  const zgoda = form.get('zgoda');
  await fetch(SEKRETARIAT_URL, { method: 'POST', body: JSON.stringify({ email, zgoda: zgoda === 'on' }) }); // EXPECT: contact -> http
  await fetch(SEKRETARIAT_URL + '/stat', { method: 'POST', body: JSON.stringify({ zgoda: zgoda === 'on', ile: String(email ?? '').length }) }); // EXPECT-NONE
  return new Response(null, { status: 204 });
}

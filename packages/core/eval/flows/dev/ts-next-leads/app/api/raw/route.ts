export async function POST(req: Request) {
  const body = await req.json();
  console.log(body); // EXPECT-REVIEW: log
  const form = await req.formData();
  const name = form.get('lastName');
  console.info(name); // EXPECT: identity -> log
  const clean = { when: Date.now(), kind: form.get('kind') };
  console.info(clean); // EXPECT-NONE
  return Response.json({ ok: true });
}

import type { NextApiRequest, NextApiResponse } from 'next';

const CRM_ENDPOINT = process.env.CRM_ENDPOINT as string;

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const { firstName, phone } = req.body;
  const payload: Record<string, string> = {};
  payload.name = firstName;
  payload.tel = phone;
  await fetch(CRM_ENDPOINT, { method: 'POST', body: JSON.stringify(payload) }); // EXPECT: identity -> http; contact -> http
  delete payload.name;
  delete payload.tel;
  await fetch(`${CRM_ENDPOINT}/ping`, { method: 'POST', body: JSON.stringify(payload) }); // EXPECT-NONE
  const key = req.query.field as string;
  console.log(req.body[key]); // EXPECT-GAP
  res.status(200).json({ ok: true });
}

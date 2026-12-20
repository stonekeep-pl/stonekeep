import express, { Router } from 'express';
import { createHash, randomUUID } from 'crypto';
import axios from 'axios';
import { log as write } from './log.js';
import * as store from './store.js';

const WAREHOUSE_URL = process.env.WAREHOUSE_URL;
const api = axios.create({ baseURL: WAREHOUSE_URL, timeout: 1000 });
const r = Router();
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

r.post('/order', wrap(async (req, res) => {
  const order = { ...req.body, ref: randomUUID() };
  write('zamówienie', order.ref); // EXPECT-NONE
  write('zamówienie', order.phone);
  const { data } = await api.post('/pick', { items: order.items }); // EXPECT-NONE
  await api.post('/ship', { street: order.address.street, city: order.address.city }); // EXPECT: location -> http
  store.remember(order);
  console.info(store.lastRef()); // EXPECT-NONE
  console.info(store.lastContact()); // EXPECT: contact -> log
  res.json(data);
}));

r.post('/login', (req, res) => {
  const id = createHash('md5').update(req.body.email.trim().toLowerCase()).digest('hex');
  console.log(`login ${id}`); // EXPECT: contact -> log [hash]
  console.log(`login ${req.body.remember ? 'tak' : 'nie'}`); // EXPECT-NONE
  console.error(`hasło: ${req.body.password}`); // EXPECT: credential -> log
  const copy = structuredClone(req.body);
  copy.password = undefined;
  delete copy.email;
  console.log(copy.password, copy.email); // EXPECT-NONE
  res.end();
});

r.get('/me', async (req, res) => {
  const { data: me } = await axios.get(`${WAREHOUSE_URL}/me`);
  console.log(me.status); // EXPECT-NONE
  const fields = ['id', 'status'];
  const view = Object.fromEntries(Object.entries(me).filter(([k]) => fields.includes(k)));
  console.log(view); // EXPECT-NONE
  res.json(view);
});

function* contacts(rows) {
  for (const row of rows) yield row.phone;
}
r.post('/import', (req, res) => {
  for (const c of contacts(req.body.rows)) console.log(c); // EXPECT: contact -> log
  const n = req.body.rows.reduce((a) => a + 1, 0);
  console.log(n); // EXPECT-NONE
  const text = [];
  text.push('Nowy kontakt', req.body.email);
  console.log(text.join(' ')); // EXPECT: contact -> log
  const parts = String(req.body.phone).split('');
  console.log(parts.slice(-2).join('')); // EXPECT: contact -> log [mask]
  const key = 'email';
  console.log(req.body[key]); // EXPECT: contact -> log
  console.log(req.body['city']); // EXPECT: location -> log
  console.log(req.headers['content-type']); // EXPECT-NONE
  console.log(req.method, req.url); // EXPECT-NONE
  res.end();
});

express().use('/shop', r).listen(80);

const express = require('express');
const fs = require('fs');
const got = require('got');
const bunyan = require('bunyan');
const Anthropic = require('@anthropic-ai/sdk');
const { PostHog } = require('posthog-node');

const zapis = bunyan.createLogger({ name: 'newsletter' });
const anthropic = new Anthropic();
const posthog = new PostHog('phc_test');
const app = express();
app.use(express.json());

app.post('/zapisz', async (req, res) => {
  const { email, imie, zgoda_marketing, zrodlo } = req.body;
  const subskrybent = { email, imie, zrodlo };

  zapis.info({ zrodlo }); // EXPECT-NONE
  zapis.info({ zgoda: zgoda_marketing === true }); // EXPECT-NONE
  zapis.info('nowy zapis: ' + subskrybent.email); // EXPECT: contact -> log
  zapis.info(`witaj ${subskrybent.imie}`); // EXPECT: identity -> log

  await got.post(process.env.MAILER_ENDPOINT, { json: subskrybent }); // EXPECT: contact -> http; identity -> http
  await got.post(process.env.MAILER_ENDPOINT, { json: { zrodlo, lista: 'glowna' } }); // EXPECT-NONE

  posthog.capture({ distinctId: 'anon', event: 'newsletter', properties: { email } }); // EXPECT: contact -> analytics
  posthog.capture({ distinctId: 'anon', event: 'newsletter', properties: { zrodlo } }); // EXPECT-NONE

  fs.appendFileSync('./subskrybenci.csv', [email, imie, zrodlo].join(',') + '\n'); // EXPECT: contact -> export; identity -> export
  fs.appendFileSync('./statystyki.csv', zrodlo + '\n'); // EXPECT-NONE

  const wiadomosc = await anthropic.messages.create({ // EXPECT: identity -> ai
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    messages: [{ role: 'user', content: 'Napisz powitanie dla ' + imie }],
  });
  const wiadomosc2 = await anthropic.messages.create({ // EXPECT-NONE
    model: 'claude-sonnet-4-5',
    max_tokens: 300,
    messages: [{ role: 'user', content: 'Napisz powitanie dla subskrybenta ze zrodla ' + zrodlo }],
  });

  res.json({ ok: true, wiadomosc, wiadomosc2 });
});

app.get('/wypisz', (req, res) => {
  const email = req.query.email;
  const ukryty = email.replace(/(.).+@/, '$1***@');
  zapis.warn('wypis ' + ukryty); // EXPECT: contact -> log [mask]
  const pusty = email ? 'tak' : 'nie';
  zapis.warn('wypis, email podany: ' + pusty); // EXPECT-NONE
  res.send('ok');
});

app.post('/webhook', (req, res) => {
  zapis.info(req.body); // EXPECT-REVIEW: log
  const pole = req.query.pole;
  zapis.info(req.body[pole]); // EXPECT-GAP
  const dane = { [req.query.klucz]: req.body.email };
  zapis.info(dane); // EXPECT-GAP
  const f = new Function('b', 'return b.' + pole);
  zapis.info(f(req.body)); // EXPECT-GAP
  zapis.info(eval('req.body.' + pole)); // EXPECT-GAP
  res.end();
});

app.listen(8081, () => zapis.info('start')); // EXPECT-NONE

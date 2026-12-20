const router = require('express').Router();
const fs = require('fs');
const axios = require('axios');
const _ = require('lodash');
const crypto = require('crypto');
const Mixpanel = require('mixpanel');
const { Member, Trainer } = require('../lib/models');
const { notify, describe } = require('../lib/notify');

const GATE_URL = process.env.GATE_URL;
const mixpanel = Mixpanel.init('token');
const cache = {};

router.post('/', async (req, res) => {
  const { email, phone, goal } = req.body;
  console.log('cel', goal); // EXPECT-NONE
  console.log('nowy członek', email); // EXPECT: contact -> log
  const member = await Member.create({ email, phone }); // EXPECT: contact -> storage
  mixpanel.track('join', { goal }); // EXPECT-NONE
  mixpanel.people.set('1', { $email: member.email }); // EXPECT: contact -> analytics
  await axios.post(GATE_URL, { card: member.lockerNo }); // EXPECT-NONE
  await axios.post(GATE_URL, { phone: member.phone }); // EXPECT: contact -> http
  await axios({ method: 'post', url: GATE_URL, data: { mail: member.email } }); // EXPECT: contact -> http
  await notify(member);
  res.json({ id: member.id });
});

router.get('/:id', async (req, res) => {
  const member = await Member.findByPk(req.params.id);
  if (!member) {
    console.warn('brak członka', req.params.id); // EXPECT-NONE
    return res.status(404).end();
  }
  const safe = _.omit(member.toJSON(), ['email', 'phone', 'firstName']);
  console.log(safe); // EXPECT-NONE
  const digest = crypto.createHmac('sha256', 'k').update(member.email).digest('hex');
  console.log('użytkownik', digest); // EXPECT: contact -> log [hash]
  cache.last = member.phone;
  console.log(describe(member)); // EXPECT: identity -> log; contact -> log
  res.json(safe);
});

router.delete('/:id', async (req, res) => {
  const member = await Member.findOne({ where: { id: req.params.id } });
  const copy = Object.assign({}, { phone: member.phone, card: member.lockerNo });
  delete copy.phone;
  console.log('usuwam', copy); // EXPECT-NONE
  console.log('ostatni', cache.last); // EXPECT: contact -> log
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv());
  const sealed = cipher.update(member.email, 'utf8', 'base64') + cipher.final('base64');
  fs.appendFileSync('usuniete.log', sealed); // EXPECT: contact -> export [encrypt]
  fs.appendFileSync('usuniete.log', 'ok\n'); // EXPECT-NONE
  res.end();
});

router.get('/trainers/all', async (req, res) => {
  const trainers = await Trainer.findAll();
  trainers.forEach(function (t) {
    console.log(t.level); // EXPECT-NONE
    console.log(t.email); // EXPECT: contact -> log
  });
  const field = req.query.sort;
  console.log(trainers.map((t) => t[field])); // EXPECT-GAP
  res.end();
});

function key() { return Buffer.alloc(32); }
function iv() { return Buffer.alloc(12); }
module.exports = router;

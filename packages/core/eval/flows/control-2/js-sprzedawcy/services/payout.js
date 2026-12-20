const axios = require('axios');
const logger = require('../lib/logger');

const PAYOUT_API = process.env.PAYOUT_API;

async function payOne(seller, total) {
  const title = `Wyplata ${seller.shopSlug}`;
  await axios.post(PAYOUT_API, { iban: seller.iban, amount: total, title }); // EXPECT: financial -> http
  logger.info('payout sent', { slug: seller.shopSlug, amount: total }); // EXPECT-NONE
}

async function payBatch(sellers) {
  const lines = sellers.map((s) => ({ iban: s.iban, amount: s.total }));
  const summary = { count: sellers.length, total: sellers.reduce((n, s) => n + s.total, 0) };
  logger.info('batch prepared', summary); // EXPECT-NONE
  await axios.post(PAYOUT_API, { batch: lines }); // EXPECT: financial -> http
}

module.exports = { payOne, payBatch };

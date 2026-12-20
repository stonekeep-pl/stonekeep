const fs = require('fs');
const express = require('express');
const analytics = require('../lib/segment');
const logger = require('../lib/logger');
const { encryptIban } = require('../lib/crypto');
const kyc = require('../services/kyc');
const payout = require('../services/payout');

const router = express.Router();

router.post('/sellers', async (req, res) => {
  const {
    shopSlug,
    plan = 'basic',
    owner: { firstName, lastName, pesel },
    contact: { email, phone },
    bank: { iban },
    ...settings
  } = req.body;

  const passed = await kyc.verify({ firstName, lastName, pesel });
  if (!passed) {
    logger.warn('kyc failed', { shopSlug, plan }); // EXPECT-NONE
    return res.status(422).json({ error: 'kyc' });
  }

  const profile = { owner: { lastName }, contacts: [email, phone] };
  logger.debug('profile built', profile); // EXPECT: identity -> log; contact -> log
  logger.warn('unknown settings', settings); // EXPECT-REVIEW: log

  analytics.identify({ userId: shopSlug, traits: { email, firstName } }); // EXPECT: contact -> analytics; identity -> analytics
  analytics.track({ userId: shopSlug, event: 'seller_onboarded', properties: { plan } }); // EXPECT-NONE

  fs.writeFileSync(`vault/${shopSlug}.iban`, encryptIban(iban)); // EXPECT: financial -> export [encrypt]
  fs.writeFileSync(`vault/${shopSlug}.meta`, JSON.stringify({ plan, createdAt: Date.now() })); // EXPECT-NONE

  await payout.payOne({ shopSlug, iban }, 0);
  return res.status(201).json({ shopSlug });
});

router.get('/sellers/:slug/receipt', (req, res) => {
  const seller = { shopSlug: req.params.slug, lastName: req.query.lastName, email: req.query.email };
  let holder = seller.lastName;
  holder = String(seller.shopSlug);
  logger.info('receipt requested', { holder }); // EXPECT-NONE
  logger.info('receipt requested by ' + seller.email); // EXPECT: contact -> log
  const field = req.query.field;
  logger.info('field value', { value: seller[field] }); // EXPECT-GAP
  res.json({ ok: true });
});

module.exports = router;

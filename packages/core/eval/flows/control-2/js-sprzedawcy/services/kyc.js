const axios = require('axios');
const logger = require('../lib/logger');

const KYC_URL = process.env.KYC_URL;

async function verify(payload) {
  const res = await axios.post(KYC_URL, payload); // EXPECT: identity -> http; government_id -> http
  logger.info('kyc answered', { status: res.status, passed: res.data.passed }); // EXPECT-NONE
  return Boolean(res.data.passed);
}

module.exports = { verify };

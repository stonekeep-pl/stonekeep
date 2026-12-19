const got = require('got');
const { log } = require('./log');

const CARRIER_URL = process.env.CARRIER_URL;

async function createShipment(subscriber, box) {
  const payload = {
    recipient: {
      name: subscriber.firstName + ' ' + subscriber.lastName,
      phone: subscriber.phone,
      address: { line: subscriber.address1, postcode: subscriber.postcode, city: subscriber.city },
    },
    parcel: { code: box.boxCode, weightKg: box.weightKg },
  };
  const res = await got.post(CARRIER_URL, { json: payload }).json(); // EXPECT: identity -> http; contact -> http; location -> http
  log('carrier ref ' + res.reference + ' status ' + subscriber.status);
  return res.reference;
}

module.exports = { createShipment };

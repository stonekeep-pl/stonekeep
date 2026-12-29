const axios = require('axios');

const RESTAURACJA_URL = process.env.RESTAURACJA_URL;

async function powiadomRestauracje(zam, klient) {
  const paczka = { numer: zam.numer, dostawa: klient.address, kontakt: klient.phone };
  await axios.post(RESTAURACJA_URL, paczka); // EXPECT: location -> http; contact -> http
  const publiczne = { numer: zam.numer, status: zam.status };
  await axios.post(RESTAURACJA_URL + '/status', publiczne); // EXPECT-NONE
  const { kontakt, ...bezKontaktu } = paczka;
  await axios.post(RESTAURACJA_URL + '/kuchnia', bezKontaktu); // EXPECT: location -> http
}

module.exports = { powiadomRestauracje };

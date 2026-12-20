const got = require('got');
const prisma = require('./db');

const KURIA_URL = process.env.KURIA_URL;

async function raportDlaKurii(rok) {
  const wpisy = await prisma.parafianin.findMany();
  const statystyka = wpisy.reduce((acc, w) => {
    acc.ogolem += 1;
    if (w.email) acc.zEmailem += 1;
    return acc;
  }, { ogolem: 0, zEmailem: 0 });
  await got.post(KURIA_URL, { json: { rok, ...statystyka } }); // EXPECT-NONE
  const zgloszenia = wpisy.map((w) => ({ nazwisko: w.lastName, adres: w.address }));
  await got.post(KURIA_URL + '/wykaz', { json: zgloszenia }); // EXPECT: identity -> http; location -> http
}

module.exports = { raportDlaKurii };

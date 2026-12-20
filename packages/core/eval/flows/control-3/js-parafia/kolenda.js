const fs = require('fs');
const prisma = require('./db');
const logger = require('./logger');

async function planTrasy(ulica) {
  const rodziny = await prisma.parafianin.findMany({ where: { address: { contains: ulica } } });
  const trasa = rodziny.map((r, i) => `${i + 1}. ${r.address} (${r.lastName})`);
  fs.writeFileSync(`trasa-${ulica}.txt`, trasa.join('\n')); // EXPECT: location -> export; identity -> export
  const licznik = {};
  for (const r of rodziny) licznik[r.lastName] = (licznik[r.lastName] || 0) + 1;
  logger.info({ rodzin: rodziny.length, nazwisk: Object.keys(licznik).length }); // EXPECT-NONE
  const kontaktowe = rodziny.filter((r) => r.phone && r.email).map((r) => ({ tel: r.phone }));
  logger.debug({ kontaktowe }); // EXPECT: contact -> log
  fs.appendFileSync('audyt.log', `trasa ${ulica}: ${rodziny.length} adresów\n`); // EXPECT-NONE
  return trasa;
}

module.exports = { planTrasy };

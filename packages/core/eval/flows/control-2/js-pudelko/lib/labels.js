const fs = require('fs');
const prisma = require('./prisma');
const { log, maskPhone } = require('./log');

async function printLabels(file) {
  const subs = await prisma.subscriber.findMany({ where: { status: 'active' } });
  const lines = subs.map((s) => `${s.lastName}\n${s.address1}\n${s.postcode} ${s.city}\n`);
  fs.writeFile(file, lines.join('\n'), () => {}); // EXPECT: identity -> export; location -> export

  const shipments = await prisma.shipment.findMany();
  const manifest = shipments.map((sh) => ({ code: sh.boxCode, weightKg: sh.weightKg }));
  fs.writeFileSync(file + '.manifest', JSON.stringify(manifest)); // EXPECT-NONE

  console.log('labels written: ' + subs.length); // EXPECT-NONE
  subs.forEach((s) => {
    log('label for phone ' + s.phone);
    log('label for phone ' + maskPhone(s.phone));
    log('label for status ' + s.status);
  });
}

module.exports = { printLabels };

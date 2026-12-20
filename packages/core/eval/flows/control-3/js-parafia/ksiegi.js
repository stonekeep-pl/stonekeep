const fs = require('fs');
const prisma = require('./db');

async function eksportKsiegi(rok) {
  const wpisy = await prisma.parafianin.findMany();
  const strumien = fs.createWriteStream(`ksiega-${rok}.csv`);
  for (const w of wpisy) {
    strumien.write([w.firstName, w.lastName, w.pesel].join(';') + '\n'); // EXPECT: identity -> export; government_id -> export
  }
  strumien.write('razem;' + wpisy.length + '\n'); // EXPECT-NONE
  strumien.end();
}

module.exports = { eksportKsiegi };

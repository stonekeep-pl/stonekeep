'use strict';
const fs = require('fs');
const { Reader } = require('./models');

async function writeLabels(file) {
  const readers = await Reader.findAll();
  readers.forEach((reader) => {
    fs.appendFileSync(file, reader.cardNo + '\n'); // EXPECT-NONE
    fs.appendFileSync(file + '.names', reader.lastName + ' ' + reader.firstName + '\n'); // EXPECT: identity -> export
  });
  const cities = new Set(readers.map((r) => r.city));
  fs.appendFileSync(file + '.cities', String(cities.size)); // EXPECT-NONE
}

function dump(reader, field) {
  console.log(eval('reader.' + field)); // EXPECT-GAP
}

module.exports = { writeLabels, dump };

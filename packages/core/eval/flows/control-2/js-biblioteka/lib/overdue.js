'use strict';
const axios = require('axios');
const { Reader, Loan } = require('./models');
const { maskPhone } = require('./mask');

const SMS_API = process.env.SMS_API;

async function notifyOverdue() {
  const loans = await Loan.findAll({ where: { returned: false } });
  for (const loan of loans) {
    const reader = await Reader.findByPk(loan.readerId);
    if (!reader) continue;
    const text = 'Przypomnienie: ksiazka ' + loan.bookId + ' do zwrotu ' + loan.dueDate;
    await axios.post(SMS_API, { to: reader.phone, text: text }); // EXPECT: contact -> http
    console.log('overdue: ' + reader.lastName + ' (' + reader.cardNo + ')'); // EXPECT: identity -> log
    console.log('sms to ' + maskPhone(reader.phone) + ' for book ' + loan.bookId); // EXPECT: contact -> log [mask]
  }
  console.log('loans checked: ' + loans.length); // EXPECT-NONE
}

async function personalReminder(readerId) {
  const reader = await Reader.findByPk(readerId);
  const hello = 'Dzien dobry ' + reader.firstName + ', pamietaj o zwrocie.';
  const res = await axios.post(SMS_API, { to: 'kolejka-sms', text: hello }); // EXPECT: identity -> http
  const withEmail = [reader].reduce((n, r) => n + (r.email ? 1 : 0), 0);
  console.log('with email: ' + withEmail + ', status ' + res.status); // EXPECT-NONE
  let target = reader.email;
  target = 'czytelnia';
  console.log('reminder target ' + target); // EXPECT-NONE
}

module.exports = { notifyOverdue, personalReminder };

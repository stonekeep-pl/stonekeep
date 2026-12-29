function log(text) {
  console.log('[pudelko] ' + text); // EXPECT: contact -> log; contact -> log [mask]
}

function maskPhone(phone) {
  return phone.slice(0, 3) + ' *** ' + phone.slice(-3);
}

module.exports = { log, maskPhone };

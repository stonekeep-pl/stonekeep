'use strict';

function maskPhone(phone) {
  return phone.substr(0, 3) + 'xxxxxx';
}

module.exports = { maskPhone };

'use strict';

function maskEmail(email) {
  const [user, host] = email.split('@');
  return user[0] + '***@' + host;
}

function redactPhone(phone) {
  return phone.replace(/\d/g, '*');
}

module.exports = { maskEmail, redactPhone };

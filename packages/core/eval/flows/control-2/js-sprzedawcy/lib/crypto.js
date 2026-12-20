const crypto = require('crypto');

const KEY = Buffer.from(process.env.IBAN_KEY || '', 'hex');

function encryptIban(iban) {
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', KEY, iv);
  return Buffer.concat([iv, cipher.update(iban, 'utf8'), cipher.final()]).toString('base64');
}

module.exports = { encryptIban };

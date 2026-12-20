export function maskIban(iban) {
  return iban.slice(0, 4) + ' **** ' + iban.slice(-4);
}

export function redactName(name) {
  return name.charAt(0) + '.';
}

export function money(value) {
  return Number(value).toFixed(2);
}

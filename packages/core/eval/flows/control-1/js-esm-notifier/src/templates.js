export function greeting(klient) {
  return `Dzien dobry ${klient.imie}, dziekujemy za zakupy!`;
}

export function shortInfo(zamowienie) {
  return `Zamowienie ${zamowienie.numer_zamowienia} (${zamowienie.status})`;
}

export const maskTail = (value) => '***' + String(value).slice(-3);

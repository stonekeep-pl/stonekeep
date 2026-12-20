'use strict';

exports.opisKlienta = function opisKlienta(zamowienie) {
  return zamowienie.imie + ' ' + zamowienie.nazwisko + ' (' + zamowienie.telefon + ')';
};

exports.opisZamowienia = function opisZamowienia(zamowienie) {
  return 'ZAM ' + zamowienie.numer_zamowienia + ' / ' + zamowienie.kwota + ' PLN / ' + zamowienie.status;
};

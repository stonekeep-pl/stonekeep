export interface CheckoutForm {
  numer_zamowienia: string;
  telefon: string;
  email: string;
  imie: string;
  nazwisko: string;
  kod_pocztowy: string;
  kwota: number;
}

export function buildPrompt(form: CheckoutForm): string {
  return `Napisz krotkie podziekowanie dla klienta ${form.imie} ${form.nazwisko}, zamowienie ${form.numer_zamowienia}, kontakt: ${form.telefon}`;
}

export function buildNeutralPrompt(form: CheckoutForm): string {
  return 'Napisz krotkie podziekowanie za zamowienie ' + form.numer_zamowienia + ' na kwote ' + form.kwota + ' PLN';
}

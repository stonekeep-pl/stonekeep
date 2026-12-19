export interface Klient {
  id: number;
  email: string;
  imie_nazwisko: string;
  telefon: string;
}

export interface Zamowienie {
  id: number;
  adres_dostawy: string;
  status: string;
}

export interface Klient {
  id: number;
  email: string;
  imie_nazwisko: string;
  telefon: string;
  pesel: string | null;
}

export interface Zamowienie {
  id: number;
  adres_dostawy: string;
  telefon_odbiorcy: string;
  uwagi: string;
  status: string;
}

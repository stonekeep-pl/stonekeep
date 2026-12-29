<?php

function opis_klienta(array $klient)
{
    return $klient['imie'] . ' ' . $klient['nazwisko'] . ' <' . $klient['email'] . '>';
}

function opis_zamowienia(array $zam)
{
    return 'Zamowienie ' . $zam['numer_zamowienia'] . ' kwota ' . $zam['kwota'] . ' status ' . $zam['status'];
}

function zaslon_telefon($telefon)
{
    return str_repeat('*', max(0, strlen($telefon) - 3)) . substr($telefon, -3);
}

function zapisz_log($tekst)
{
    error_log($tekst); // EXPECT-NONE
}

function zapisz_log_klienta($tekst)
{
    error_log($tekst); // EXPECT: contact -> log
}

<?php
namespace Stonekeep\Hurt\Eksport;

class CsvEksport
{
    public static function zapisz(array $klienci, $plik)
    {
        $h = fopen($plik, 'w');
        foreach ($klienci as $i => $k) {
            fputcsv($h, [$i + 1, $k->firstname, $k->lastname, $k->email]); // EXPECT: identity -> export; contact -> export
        }
        fputcsv($h, ['razem', count($klienci)]); // EXPECT-NONE
        fclose($h);
    }

    public static function zapiszBezDanych(array $klienci, $plik)
    {
        $h = fopen($plik, 'w');
        foreach ($klienci as $k) {
            $wiersz = ['id' => $k->id, 'email' => $k->email, 'imie' => $k->firstname, 'grupa' => $k->id_default_group];
            unset($wiersz['email']);
            unset($wiersz['imie']);
            fputcsv($h, $wiersz); // EXPECT-NONE
        }
        fclose($h);
    }
}

<?php
if (!defined('_PS_VERSION_')) {
    exit;
}

class Wysylka
{
    public static function wyslij($karta, $adres)
    {
        $ch = curl_init(KARTY_API_URL . '/wysylka');
        $tresc = ['kod' => $karta->kod, 'miasto' => $adres->city, 'kod_pocztowy' => $adres->postcode];
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($tresc)); // EXPECT: location -> http
        curl_exec($ch);
        curl_close($ch);

        $ch2 = curl_init(KARTY_API_URL . '/status');
        curl_setopt($ch2, CURLOPT_POSTFIELDS, json_encode(['kod' => $karta->kod, 'czas' => time()])); // EXPECT-NONE
        curl_exec($ch2);
        curl_close($ch2);
    }
}

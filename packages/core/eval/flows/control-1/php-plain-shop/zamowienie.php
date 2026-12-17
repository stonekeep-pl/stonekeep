<?php
require_once __DIR__ . '/inc/funkcje.php';

define('SKLEP_PRZELEWY_URL', 'https://platnosci.example.test/zlecenie');

$klient = array(
    'imie' => $_POST['imie'],
    'nazwisko' => $_POST['nazwisko'],
    'email' => $_POST['email'],
);
$zam = array(
    'numer_zamowienia' => $_POST['numer_zamowienia'],
    'kwota' => $_POST['kwota'],
    'status' => 'nowe',
);
$telefon = $_POST['telefon'];
$nr_konta = $_POST['nr_konta'];
$kod = $_GET['kod_pocztowy'];

error_log(opis_zamowienia($zam)); // EXPECT-NONE
error_log(opis_klienta($klient)); // EXPECT: identity -> log; contact -> log
error_log('telefon ' . zaslon_telefon($telefon)); // EXPECT: contact -> log [mask]
error_log("kod pocztowy: $kod"); // EXPECT: location -> log
error_log('numer konta ' . $nr_konta); // EXPECT: financial -> log
zapisz_log(opis_zamowienia($zam));
zapisz_log_klienta('nowy klient ' . $klient['email']);

if (!empty($telefon) && strlen($telefon) === 9) {
    error_log('telefon ma 9 cyfr'); // EXPECT-NONE
}
$czy_firma = isset($_POST['nip']) ? 'firma' : 'osoba';
error_log('typ klienta ' . $czy_firma); // EXPECT-NONE

$ch = curl_init(SKLEP_PRZELEWY_URL);
curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query(array('konto' => $nr_konta, 'kwota' => $zam['kwota']))); // EXPECT: financial -> http
curl_exec($ch);
$ch = curl_init(SKLEP_PRZELEWY_URL);
curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query(array('kwota' => $zam['kwota'], 'tytul' => $zam['numer_zamowienia']))); // EXPECT-NONE
curl_exec($ch);

$plik = fopen(__DIR__ . '/zamowienia.csv', 'a');
fputcsv($plik, array($zam['numer_zamowienia'], $zam['kwota'], $klient['email'])); // EXPECT: contact -> export
fputcsv($plik, array($zam['numer_zamowienia'], $zam['kwota'], $zam['status'])); // EXPECT-NONE
fwrite($plik, password_hash($klient['email'], PASSWORD_DEFAULT) . "\n"); // EXPECT: contact -> export [hash]
fclose($plik);

global $wpdb;
$wpdb->insert('klienci', array('nazwisko' => $klient['nazwisko'], 'telefon' => $telefon)); // EXPECT: identity -> storage; contact -> storage
$wpdb->insert('statystyki', array('data' => date('Y-m-d'), 'liczba' => 1)); // EXPECT-NONE

$wynik = $zam;
$wynik['email'] = $klient['email'];
unset($wynik['email']);
file_put_contents(__DIR__ . '/ostatni.json', json_encode($wynik)); // EXPECT-NONE
file_put_contents(__DIR__ . '/ostatni_klient.json', json_encode($klient)); // EXPECT: identity -> export; contact -> export

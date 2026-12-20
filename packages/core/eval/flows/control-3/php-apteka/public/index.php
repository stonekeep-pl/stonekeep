<?php
declare(strict_types=1);

require __DIR__ . '/../src/autoload.php';

use Apteka\Recepta\ReceptaService;
use Apteka\Support\Dziennik;
use Apteka\Support\Maski;

define('E_RECEPTA_URL', 'https://erecepta.example.invalid/api');
define('LOG_PLIK', __DIR__ . '/../var/apteka.log');

$pesel = $_POST['pesel'] ?? '';
$telefon = $_POST['telefon'] ?? '';
$email = $_POST['email'] ?? '';
$ilosc = $_POST['ilosc'] ?? '1';
$imie = $_POST['firstName'] ?? '';
$diagnoza = $_POST['diagnosis'] ?? '';

error_log('recepta od ' . Maski::maskPesel($pesel)); // EXPECT: government_id -> log [mask]
error_log("ilość: {$ilosc}"); // EXPECT-NONE
error_log('długość numeru: ' . Maski::dlugosc($pesel)); // EXPECT-NONE

Dziennik::zapisz('kontakt ' . $email);
Dziennik::zapisz('pacjent ' . Maski::maskName($imie));
Dziennik::zapisz('pozycji: ' . $ilosc);

$dane = ['pesel' => $pesel, 'telefon' => $telefon, 'email' => $email, 'diagnosis' => $diagnoza, 'ilosc' => $ilosc];
$service = new ReceptaService(new \Apteka\Support\StderrLogger());
$service->zrealizuj($dane);
$service->archiwizuj($dane, __DIR__ . '/../var/archiwum.csv');

$nazwa = $_GET['pole'] ?? 'imie';
error_log($$nazwa); // EXPECT-GAP
error_log(json_encode($_POST)); // EXPECT-REVIEW: log

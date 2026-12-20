<?php
function legacy_greeting($row)
{
    return 'Witaj ' . $row['imie'];
}
$osoba = ['imie' => $_REQUEST['imie'], 'pesel' => $_REQUEST['pesel'], 'ile' => 2];
error_log(legacy_greeting($osoba)); // EXPECT: identity -> log
error_log('osób: ' . $osoba['ile']); // EXPECT-NONE
foreach ($osoba as $klucz => $wartosc) {
    error_log($klucz); // EXPECT-NONE
}
if (strlen($osoba['pesel']) !== 11) {
    error_log('zły pesel'); // EXPECT-NONE
}
error_log("{$osoba['pesel']}"); // EXPECT: government_id -> log
$osoba['pesel'] = '***';
error_log($osoba['pesel']); // EXPECT-NONE
syslog(LOG_INFO, 'mail ' . $_REQUEST['email']); // EXPECT: contact -> log
$pole = 'imie';
$kopia = $$pole; // EXPECT-GAP

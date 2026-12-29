<?php
declare(strict_types=1);

namespace Apteka\Recepta;

use Psr\Log\LoggerInterface;

class ReceptaService
{
    public function __construct(private LoggerInterface $logger)
    {
    }

    public function zrealizuj(array $dane): bool
    {
        ['pesel' => $pesel, 'telefon' => $tel, 'diagnosis' => $diag, 'ilosc' => $ilosc] = $dane;
        $this->logger->info('Realizacja recepty', ['tel' => $tel, 'ilosc' => $ilosc]); // EXPECT: contact -> log
        $this->logger->info('Realizacja bez danych', ['ilosc' => $ilosc, 'maDiagnoze' => $diag !== '']); // EXPECT-NONE

        $ch = curl_init(E_RECEPTA_URL);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(['pesel' => $pesel, 'diagnoza' => $diag])); // EXPECT: government_id -> http; health -> http
        curl_exec($ch);
        curl_close($ch);

        $ch = curl_init(E_RECEPTA_URL . '/licznik');
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(['ilosc' => (int) $ilosc, 'dlugoscPesel' => strlen($pesel)])); // EXPECT-NONE
        curl_exec($ch);
        curl_close($ch);
        return true;
    }

    public function archiwizuj(array $dane, string $plik): void
    {
        $h = fopen($plik, 'a');
        $kopia = $dane;
        unset($kopia['pesel']);
        unset($kopia['diagnosis']);
        unset($kopia['telefon']);
        unset($kopia['email']);
        fputcsv($h, $kopia); // EXPECT-NONE
        fputcsv($h, [$dane['email']]); // EXPECT: contact -> export
        fclose($h);
    }
}

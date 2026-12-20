<?php
namespace Stonekeep\Porzucone;

use GuzzleHttp\Client;

class Przypomnienia
{
    use Logowanie;

    public function wyslij($user_id)
    {
        $klient = new \WC_Customer($user_id);
        $client = new Client();
        $client->post(MAILER_URL, [ // EXPECT: contact -> http; identity -> http
            'json' => ['do' => $klient->get_email(), 'imie' => $klient->get_first_name(), 'kupon' => 'POWROT10'],
        ]);
        $client->post(MAILER_URL . '/stat', ['json' => ['wyslane' => 1, 'user' => $klient->get_id()]]); // EXPECT-NONE
        $client->request('POST', ANALITYKA_URL, ['json' => ['uid' => hash('sha256', $klient->get_email())]]); // EXPECT: contact -> http [hash]
    }

    public function raport(array $ids)
    {
        $adresy = [];
        foreach ($ids as $i => $id) {
            $k = new \WC_Customer($id);
            $adresy[$i] = $k->get_billing_address_1();
        }
        error_log('adresy: ' . implode('; ', $adresy)); // EXPECT: location -> log
        error_log('liczba adresów: ' . count($adresy)); // EXPECT-NONE
        $telefony = array_filter(array_map(fn($id) => (new \WC_Customer($id))->get_billing_phone(), $ids));
        error_log('z telefonem: ' . count($telefony)); // EXPECT-NONE
    }

    public function podsumowanie(array $ids)
    {
        $razem = 0;
        $zEmailem = 0;
        foreach ($ids as $id) {
            $k = new \WC_Customer($id);
            $razem++;
            if ($k->get_email() !== '') {
                $zEmailem++;
            }
        }
        error_log("klientów: $razem, z e-mailem: $zEmailem"); // EXPECT-NONE

        $klient = new \WC_Customer($ids[0]);
        $dane = ['email' => $klient->get_email(), 'id' => $klient->get_id()];
        $publiczne = ['id' => $dane['id']];
        error_log(json_encode($publiczne)); // EXPECT-NONE
        error_log('pola: ' . implode(',', array_keys($dane))); // EXPECT-NONE
        $client = new Client();
        $client->post(MAILER_URL . '/liczba', ['json' => ['n' => count($ids)]]); // EXPECT-NONE
    }
}

<?php
namespace Stonekeep\Hurt\Service;

use Psr\Log\LoggerInterface;
use Stonekeep\Hurt\Helpers\Maskowanie;

class ZatwierdzanieService
{
    private LoggerInterface $logger;

    public function __construct(LoggerInterface $logger)
    {
        $this->logger = $logger;
    }

    public function zglos($klient)
    {
        $this->logger->info('Nowy wniosek hurtowy od ' . $klient->email); // EXPECT: contact -> log
        $this->logger->info(sprintf('Wniosek #%d, grupa %d', $klient->id, $klient->id_default_group)); // EXPECT-NONE
        $this->logger->debug(sprintf('Wnioskodawca: %s %s', $klient->firstname, $klient->lastname)); // EXPECT: identity -> log
        $this->logger->info('Poprawny adres: ' . (Maskowanie::czyPoprawnyEmail($klient->email) ? 'tak' : 'nie')); // EXPECT-NONE

        $ch = curl_init(ZATWIERDZANIE_URL);
        $payload = json_encode(['id' => $klient->id, 'email' => $klient->email]);
        curl_setopt($ch, CURLOPT_POSTFIELDS, $payload); // EXPECT: contact -> http
        curl_exec($ch);
        curl_close($ch);
    }

    public function zatwierdz($klient, $adres)
    {
        $this->logger->notice('zatwierdzono ' . Maskowanie::maskEmail($klient->email)); // EXPECT: contact -> log [mask]
        $this->logger->info('telefon ' . $adres->phone_mobile . ' ' . $adres->phone); // EXPECT: contact -> log
        $ch = curl_init(ZATWIERDZANIE_URL . '/ok');
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(['id' => $klient->id, 'grupa' => 3])); // EXPECT-NONE
        curl_exec($ch);
        curl_close($ch);
    }

    public function odrzuc($klient, $powod)
    {
        $this->logger->warning('Odrzucono wniosek #' . $klient->id . ': ' . $powod); // EXPECT-NONE
        $this->logger->warning('Odrzucono wniosek dla ' . $klient->email . ': ' . $powod); // EXPECT: contact -> log
    }

    public function weryfikuj($klient)
    {
        $ok = Maskowanie::czyPoprawnyEmail($klient->email);
        $status = $ok ? 'ok' : 'blad';
        $this->logger->info('Weryfikacja klienta #' . $klient->id . ': ' . $status); // EXPECT-NONE
        return $ok;
    }
}

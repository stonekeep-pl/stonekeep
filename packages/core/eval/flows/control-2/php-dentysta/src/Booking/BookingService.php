<?php
declare(strict_types=1);

namespace Dentysta\Booking;

use Dentysta\Sms\SmsGateway;
use Dentysta\Util\Mask;
use Psr\Log\LoggerInterface;

final class BookingService
{
    public function __construct(private LoggerInterface $logger, private SmsGateway $sms)
    {
    }

    public function book(array $input): array
    {
        $firstName = trim($input['first_name'] ?? '');
        $lastName = trim($input['last_name'] ?? '');
        $phone = $input['phone'] ?? '';
        $slot = $input['slot'] ?? '';
        $treatment = $input['treatment'] ?? 'kontrola';

        $this->logger->info('Booking request', ['slot' => $slot, 'who' => $lastName]); // EXPECT: identity -> log
        $this->logger->info('Booking slot', ['slot' => $slot, 'treatment' => $treatment]); // EXPECT-NONE
        $this->logger->debug('Contact ' . Mask::phone($phone)); // EXPECT: contact -> log [mask]

        try {
            $this->sms->send($phone, sprintf('Dzien dobry %s, wizyta %s potwierdzona', $firstName, $slot));
        } catch (\Throwable $e) {
            $this->logger->error('SMS failed', ['reason' => $e->getMessage(), 'slot' => $slot]); // EXPECT-NONE
            return ['ok' => false];
        }

        $names = array_map(fn($g) => $g['last_name'], $input['guests'] ?? []);
        $this->logger->info('Group booking', ['count' => count($names)]); // EXPECT-NONE
        $this->logger->info('Group booking names', ['names' => $names]); // EXPECT: identity -> log

        $outbox = fopen(__DIR__ . '/../../var/outbox.txt', 'a');
        $body = <<<TXT
Rezerwacja {$slot}
Pacjent: {$firstName} {$lastName}
TXT;
        fwrite($outbox, $body); // EXPECT: identity -> export
        fwrite($outbox, 'slot ' . Mask::slot($slot) . PHP_EOL); // EXPECT-NONE
        fclose($outbox);

        return ['ok' => true, 'slot' => $slot];
    }
}

<?php
declare(strict_types=1);

namespace Dentysta\Reminder;

use Dentysta\Sms\SmsGateway;
use Psr\Log\LoggerInterface;

final class ReminderJob
{
    private LoggerInterface $logger;
    private SmsGateway $sms;

    public function __construct(LoggerInterface $logger, SmsGateway $sms)
    {
        $this->logger = $logger;
        $this->sms = $sms;
    }

    public function remindOne(string $phone, string $slot): void
    {
        $this->logger->info("Reminder for {$phone} at {$slot}"); // EXPECT: contact -> log
        $this->sms->send($phone, "Przypomnienie o wizycie: {$slot}");
        $this->logger->info('Reminder phone length ' . strlen($phone)); // EXPECT-NONE
        $phone = '';
        $this->logger->info("Reminder done, phone field cleared: [{$phone}]"); // EXPECT-NONE
    }
}

<?php
declare(strict_types=1);

namespace Booking;

use Psr\Log\LoggerInterface;

final class BookingService
{
    public function __construct(
        private readonly LoggerInterface $logger,
        private readonly Mailer $mailer,
    ) {
    }

    public function book(array $input): void
    {
        $guest = Guest::fromForm($_POST);
        $this->logger->info('rezerwacja', ['pokoj' => $guest->room]); // EXPECT-NONE
        $this->logger->info('rezerwacja', ['gosc' => $guest->lastName]); // EXPECT: identity -> log
        $this->logger->info('rezerwacja', ['mail' => password_hash($guest->email, PASSWORD_DEFAULT)]); // EXPECT: contact -> log [hash]
        $rows = array_map(fn (string $x): string => trim($x), [$guest->email]);
        file_put_contents('/tmp/goscie.txt', implode("\n", $rows)); // EXPECT: contact -> export
        $cipher = openssl_encrypt($guest->email, 'aes-256-gcm', $this->key(), 0, $iv, $tag);
        file_put_contents('/tmp/goscie.bin', $cipher); // EXPECT: contact -> export [encrypt]
        $this->mailer->send($guest);
        try {
            $this->check($guest);
        } catch (\RuntimeException $e) {
            $this->logger->error($e->getMessage()); // EXPECT-NONE
        }
    }

    private function check(Guest $guest): void
    {
        if ($guest->room < 1) {
            throw new \RuntimeException('zły pokój');
        }
        match (true) {
            $guest->room > 10 => $this->logger->warning('wysokie piętro'), // EXPECT-NONE
            default => $this->logger->warning($guest->phone), // EXPECT: contact -> log
        };
    }

    private function key(): string
    {
        return getenv('BOOKING_KEY') ?: '';
    }
}

final class Guest
{
    public string $lastName = '';
    public string $email = '';
    public string $phone = '';
    public int $room = 0;

    public static function fromForm(array $form): self
    {
        $g = new self();
        $g->lastName = $form['last_name'];
        $g->email = filter_var($form['email'], FILTER_SANITIZE_EMAIL);
        $g->phone = $form['phone'];
        $g->room = (int) $form['room'];
        return $g;
    }
}

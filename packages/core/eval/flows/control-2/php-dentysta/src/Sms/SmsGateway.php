<?php
declare(strict_types=1);

namespace Dentysta\Sms;

use GuzzleHttp\Client;

final class SmsGateway
{
    public function __construct(private Client $http, private string $endpoint = SMS_ENDPOINT)
    {
    }

    public function send(string $to, string $text): void
    {
        $this->http->post($this->endpoint, ['json' => ['to' => $to, 'text' => $text]]); // EXPECT: contact -> http; identity -> http
    }
}

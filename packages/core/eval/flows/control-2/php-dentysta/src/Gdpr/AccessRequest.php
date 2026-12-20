<?php
declare(strict_types=1);

namespace Dentysta\Gdpr;

use Dentysta\Util\LogsAudit;
use Psr\Log\LoggerInterface;

final class AccessRequest
{
    use LogsAudit;

    public function __construct(private LoggerInterface $logger)
    {
    }

    public function register(string $email): string
    {
        $requestId = bin2hex(random_bytes(6));
        file_put_contents(GDPR_OUTBOX . '/requests.txt', $email . PHP_EOL, FILE_APPEND); // EXPECT: contact -> export
        file_put_contents(GDPR_OUTBOX . '/ids.txt', $requestId . PHP_EOL, FILE_APPEND); // EXPECT-NONE
        error_log('gdpr request ' . sha1($email)); // EXPECT: contact -> log [hash]
        error_log('gdpr request id ' . $requestId); // EXPECT-NONE
        $this->audit('request ' . $requestId . ' from ' . $email);
        $this->audit('request ' . $requestId . ' registered');
        return $requestId;
    }
}

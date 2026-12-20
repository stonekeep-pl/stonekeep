<?php
declare(strict_types=1);

namespace Dentysta\Util;

trait LogsAudit
{
    private function audit(string $line): void
    {
        $this->logger->notice('[audit] ' . $line); // EXPECT: contact -> log
    }
}

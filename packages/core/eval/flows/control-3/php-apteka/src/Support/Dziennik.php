<?php
declare(strict_types=1);

namespace Apteka\Support;

final class Dziennik
{
    public static function zapisz(string $linia): void
    {
        file_put_contents(LOG_PLIK, $linia . PHP_EOL, FILE_APPEND); // EXPECT: contact -> export; identity -> export [mask]
    }
}

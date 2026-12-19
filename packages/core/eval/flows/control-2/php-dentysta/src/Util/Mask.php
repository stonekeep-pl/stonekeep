<?php
declare(strict_types=1);

namespace Dentysta\Util;

final class Mask
{
    public static function phone(string $phone): string
    {
        return substr($phone, 0, 3) . ' *** ' . substr($phone, -2);
    }

    public static function slot(string $slot): string
    {
        return trim($slot);
    }
}

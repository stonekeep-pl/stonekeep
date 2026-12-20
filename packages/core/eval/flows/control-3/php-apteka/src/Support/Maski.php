<?php
declare(strict_types=1);

namespace Apteka\Support;

final class Maski
{
    public static function maskPesel(string $pesel): string
    {
        return str_repeat('*', 7) . substr($pesel, -4);
    }

    public static function maskName(string $imie): string
    {
        return mb_substr($imie, 0, 1) . '.';
    }

    public static function dlugosc(string $tekst): int
    {
        return strlen($tekst);
    }
}

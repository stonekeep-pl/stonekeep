<?php
namespace Stonekeep\Hurt\Helpers;

final class Maskowanie
{
    public static function maskEmail($e)
    {
        return preg_replace('/^[^@]+/', '***', $e);
    }

    public static function czyPoprawnyEmail($e)
    {
        return strpos((string) $e, '@') !== false;
    }
}

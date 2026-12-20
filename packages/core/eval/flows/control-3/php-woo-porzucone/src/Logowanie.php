<?php
namespace Stonekeep\Porzucone;

trait Logowanie
{
    protected function zapisz_log($tekst)
    {
        error_log('[porzucone] ' . $tekst); // EXPECT: contact -> log; identity -> log [mask]
    }

    protected static function mask_name($imie)
    {
        return mb_substr($imie, 0, 1) . '***';
    }
}

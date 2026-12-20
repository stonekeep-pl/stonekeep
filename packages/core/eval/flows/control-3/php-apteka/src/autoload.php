<?php
declare(strict_types=1);

spl_autoload_register(static function (string $klasa): void {
    $sciezka = __DIR__ . '/' . str_replace(['Apteka\\', '\\'], ['', '/'], $klasa) . '.php';
    if (is_file($sciezka)) {
        require $sciezka;
    }
});

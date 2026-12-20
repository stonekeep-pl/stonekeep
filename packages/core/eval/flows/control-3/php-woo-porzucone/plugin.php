<?php
/**
 * Plugin Name: Porzucone koszyki (zestaw testowy)
 */
if (!defined('ABSPATH')) {
    exit;
}

define('MAILER_URL', 'https://mailer.example.invalid/send');
define('ANALITYKA_URL', 'https://analityka.example.invalid/zdarzenia');

require_once __DIR__ . '/src/Logowanie.php';
require_once __DIR__ . '/src/Ajax.php';
require_once __DIR__ . '/src/Przypomnienia.php';

\Stonekeep\Porzucone\Ajax::init();

add_action('porzucone_cron', function ($user_id) {
    $p = new \Stonekeep\Porzucone\Przypomnienia();
    $p->wyslij($user_id);
});

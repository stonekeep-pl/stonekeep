<?php
/**
 * Plugin Name: Przedsprzedaż (zestaw testowy)
 */
if (!defined('ABSPATH')) {
    exit;
}

define('MAGAZYN_URL', 'https://magazyn.example.invalid/api');

require_once __DIR__ . '/includes/helpers.php';
require_once __DIR__ . '/includes/class-preorder.php';

add_action('woocommerce_checkout_order_processed', ['Przedsprzedaz_Preorder', 'zapisz'], 10, 1);
add_action('woocommerce_order_status_preorder', 'przedsprzedaz_status', 10, 1);
add_action('woocommerce_thankyou', 'przedsprzedaz_podziekowanie', 10, 1);

function przedsprzedaz_status($order_id)
{
    $order = wc_get_order($order_id);
    $tel = $order->get_billing_phone();
    error_log('preorder status zmieniony, tel: ' . $tel); // EXPECT: contact -> log
    error_log(sprintf('preorder %d, status %s', $order->get_id(), $order->get_status())); // EXPECT-NONE
    error_log('ma telefon: ' . (przedsprzedaz_ma_telefon($order) ? 'tak' : 'nie')); // EXPECT-NONE

    foreach ($order->get_items() as $item_id => $item) {
        error_log("pozycja $item_id: " . $item->get_name()); // EXPECT-NONE
    }

    $dane = [
        'phone'  => $order->get_billing_phone(),
        'email'  => $order->get_billing_email(),
        'status' => $order->get_status(),
    ];
    unset($dane['phone']);
    unset($dane['email']);
    error_log(print_r($dane, true)); // EXPECT-NONE
}

function przedsprzedaz_podziekowanie($order_id)
{
    $order = wc_get_order($order_id);
    $logger = wc_get_logger();
    $logger->info('tel: ' . mask_phone($order->get_billing_phone()), ['source' => 'preorder']); // EXPECT: contact -> log [mask]
    $ip = $order->get_customer_ip_address();
    $logger->warning("zamówienie z adresu ip $ip", ['source' => 'preorder']); // EXPECT: online_identifier -> log
    $logger->info('suma ' . $order->get_total() . ' ' . $order->get_currency(), ['source' => 'preorder']); // EXPECT-NONE

    $tresc = <<<TXT
Zamówienie przedsprzedaży {$order->get_order_number()}
Odbiorca: {$order->get_billing_first_name()} {$order->get_billing_last_name()}
TXT;
    file_put_contents(WP_CONTENT_DIR . '/preorder.log', $tresc, FILE_APPEND); // EXPECT: identity -> export

    $ch = curl_init(MAGAZYN_URL . '/kontakt');
    curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(['tel' => $order->get_billing_phone(), 'numer' => $order->get_order_number()])); // EXPECT: contact -> http
    curl_exec($ch);
    curl_close($ch);

    $telefon = $order->get_billing_phone();
    $telefon = 'brak';
    $logger->debug('kontakt: ' . $telefon, ['source' => 'preorder']); // EXPECT-NONE

    $email = $order->get_billing_email();
    $kolumna = $_GET['kolumna'] ?? 'email';
    error_log($$kolumna); // EXPECT-GAP
    error_log(print_r($_REQUEST, true)); // EXPECT-REVIEW: log
}

add_action('woocommerce_new_order', 'przedsprzedaz_nowe', 10, 1);

function przedsprzedaz_nowe($order_id)
{
    $order = wc_get_order($order_id);
    $logger = wc_get_logger();
    $imie = $order->get_billing_first_name();
    $nazwisko = $order->get_billing_last_name();
    $logger->info('nowe zamówienie ' . $order->get_order_number(), ['source' => 'preorder']); // EXPECT-NONE
    $logger->info('imię i nazwisko mają ' . strlen($imie . $nazwisko) . ' znaków', ['source' => 'preorder']); // EXPECT-NONE
    update_post_meta($order_id, '_preorder_klient', $imie . ' ' . $nazwisko); // EXPECT: identity -> storage

    $wpisy = [];
    foreach ($order->get_items() as $klucz => $pozycja) {
        $wpisy[$klucz] = ['sku' => $pozycja->get_product()->get_sku(), 'ilosc' => $pozycja->get_quantity()];
    }
    error_log(json_encode($wpisy)); // EXPECT-NONE
    $klient_id = $order->get_customer_id();
    error_log("klient $klient_id, razem " . $order->get_total()); // EXPECT-NONE
}

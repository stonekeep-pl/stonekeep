<?php
/**
 * Plugin Name: Audyt i eksport zamowien
 * Version: 2.0.0
 */

if (!defined('ABSPATH')) {
    exit;
}

add_action('woocommerce_order_status_processing', 'ae_log_processing', 10, 2);
add_action('woocommerce_order_status_cancelled', 'ae_log_cancelled');
add_action('woocommerce_new_order', 'ae_export_row');
add_action('wp_ajax_ae_lookup', 'ae_lookup');

function ae_log_processing($order_id, $order)
{
    $logger = new WC_Logger();
    $logger->add('audyt', 'status processing dla ' . $order->get_order_number()); // EXPECT-NONE
    $logger->add('audyt', 'klient: ' . $order->get_billing_first_name()); // EXPECT: identity -> log
    $logger->add('audyt', 'klient tel: ' . $order->get_billing_phone()); // EXPECT: contact -> log

    $ip = $order->get_customer_ip_address();
    $anon = preg_replace('/\d+$/', '0', $ip);
    wc_get_logger()->info('ip zanonimizowane ' . $anon, array('source' => 'audyt')); // EXPECT: online_identifier -> log [mask]
    wc_get_logger()->info('ip ' . $ip, array('source' => 'audyt')); // EXPECT: online_identifier -> log
}

function ae_log_cancelled($order_id)
{
    $order = wc_get_order($order_id);
    $dane = array(
        'id' => $order->get_id(),
        'status' => $order->get_status(),
        'suma' => $order->get_total(),
    );
    wc_get_logger()->warning(print_r($dane, true)); // EXPECT-NONE
    $dane['email'] = $order->get_billing_email();
    wc_get_logger()->warning(print_r($dane, true)); // EXPECT: contact -> log
    unset($dane['email']);
    wc_get_logger()->warning(json_encode($dane)); // EXPECT-NONE
}

function ae_export_row($order_id)
{
    $order = wc_get_order($order_id);
    $plik = fopen(WP_CONTENT_DIR . '/eksport/zamowienia.csv', 'a');
    fputcsv($plik, array($order->get_order_number(), $order->get_total(), $order->get_status())); // EXPECT-NONE
    fputcsv($plik, array($order->get_order_number(), $order->get_billing_email(), $order->get_billing_phone())); // EXPECT: contact -> export
    fputcsv($plik, array($order->get_billing_last_name(), $order->get_billing_postcode())); // EXPECT: identity -> export; location -> export
    fwrite($plik, 'sha:' . hash('sha256', $order->get_billing_email()) . "\n"); // EXPECT: contact -> export [hash]
    fwrite($plik, 'enc:' . openssl_encrypt($order->get_billing_phone(), 'aes-256-cbc', 'klucz-testowy-123456789012345678', 0, '1234567890123456') . "\n"); // EXPECT: contact -> export [encrypt]
    fclose($plik);
    file_put_contents(WP_CONTENT_DIR . '/eksport/last.txt', $order->get_id()); // EXPECT-NONE
    file_put_contents(WP_CONTENT_DIR . '/eksport/last-buyer.txt', $order->get_payment_method()); // EXPECT-NONE
}

function ae_lookup()
{
    $q = $_POST['telefon'];
    $nr = $_POST['numer_zamowienia'];
    error_log('szukam ' . $nr); // EXPECT-NONE
    error_log('szukam telefonu ' . $q); // EXPECT: contact -> log
    update_post_meta((int) $nr, '_ostatnie_szukanie', $q); // EXPECT: contact -> storage
    update_post_meta((int) $nr, '_ostatnie_szukanie_czas', time()); // EXPECT-NONE
    $wszystko = $_POST;
    error_log(print_r($wszystko, true)); // EXPECT-REVIEW: log
    wp_die();
}

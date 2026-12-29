<?php
/**
 * Plugin Name: Kurier Sync (dane testowe)
 * Description: Wysyla zamowienia do kuriera.
 * Version: 1.2.0
 */

if (!defined('ABSPATH')) {
    exit;
}

define('KURIER_API_URL', 'https://kurier.example.test/api/v2/przesylki');
define('ERP_ENDPOINT', 'https://erp.sklep.example.test/hook');

require_once __DIR__ . '/includes/helpers.php';
require_once __DIR__ . '/includes/class-kurier-client.php';

add_action('woocommerce_checkout_order_processed', 'ks_on_checkout', 10, 3);
add_action('woocommerce_order_status_completed', 'ks_on_completed', 10, 1);
add_action('woocommerce_thankyou', 'ks_on_thankyou');

function ks_on_checkout($order_id, $posted_data, $order)
{
    $logger = wc_get_logger();
    $logger->info('zamowienie nr ' . $order->get_order_number() . ' kwota ' . $order->get_total(), ['source' => 'kurier']); // EXPECT-NONE
    $logger->info('telefon: ' . $order->get_billing_phone(), ['source' => 'kurier']); // EXPECT: contact -> log

    $phone = $order->get_billing_phone();
    $city = $order->get_shipping_city();
    $client = new Kurier_Client();
    $client->create_shipment($order_id, $phone, $city);

    $body = array(
        'numer' => $order->get_order_number(),
        'waga' => 1.5,
    );
    wp_remote_post(ERP_ENDPOINT, array('body' => wp_json_encode($body))); // EXPECT-NONE

    $imie = $order->get_billing_first_name();
    $nazwisko = $order->get_billing_last_name();
    $pelne = "{$imie} {$nazwisko}";
    wp_remote_post(KURIER_API_URL, array('body' => wp_json_encode(array('odbiorca' => $pelne)))); // EXPECT: identity -> http

    error_log('checkout done for ' . $order_id); // EXPECT-NONE
    error_log('checkout ip ' . $order->get_customer_ip_address()); // EXPECT: online_identifier -> log
}

function ks_on_completed($order_id)
{
    $order = wc_get_order($order_id);
    if (!$order) {
        return;
    }
    $email = $order->get_billing_email();
    if (strlen($email) > 0) {
        error_log('klient ma email'); // EXPECT-NONE
    }
    error_log("wyslano powiadomienie na {$email}"); // EXPECT: contact -> log
    $skrot = ks_mask_email($email);
    error_log('wyslano na ' . $skrot); // EXPECT: contact -> log [mask]
    $hash = hash('sha256', $email);
    error_log('klucz ' . $hash); // EXPECT: contact -> log [hash]

    $email = 'brak@example.invalid';
    error_log('po nadpisaniu ' . $email); // EXPECT-NONE
}

function ks_on_thankyou($order_id)
{
    $order = new WC_Order($order_id);
    $adres = array(
        'ulica' => $order->get_shipping_address_1(),
        'kod' => $order->get_shipping_postcode(),
        'id' => $order->get_id(),
    );
    wp_remote_post(KURIER_API_URL, array('body' => $adres)); // EXPECT: location -> http
    $bez_adresu = array('id' => $order->get_id(), 'status' => $order->get_status());
    wp_remote_post(KURIER_API_URL, array('body' => $bez_adresu)); // EXPECT-NONE
    $adres2 = $adres;
    unset($adres2['ulica'], $adres2['kod']);
    wp_remote_post(KURIER_API_URL, array('body' => $adres2)); // EXPECT-NONE
}

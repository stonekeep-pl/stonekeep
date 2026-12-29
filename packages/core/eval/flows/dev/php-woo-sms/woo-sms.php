<?php
/**
 * Plugin Name: Woo SMS
 */
defined('ABSPATH') || exit;
define('SMS_API_URL', 'https://sms.example.com/v2/send');
require_once __DIR__ . '/includes/class-sms-client.php';
require_once __DIR__ . '/includes/helpers.php';

add_action('woocommerce_order_status_completed', 'woosms_completed', 10, 2);
add_action('woocommerce_thankyou', function ($order_id) {
    $order = wc_get_order($order_id);
    error_log('Zamówienie ' . $order->get_order_number()); // EXPECT-NONE
    error_log('Telefon ' . $order->get_billing_phone()); // EXPECT: contact -> log
});
add_action('woocommerce_new_order', [new Woosms_Client(), 'on_new_order'], 10, 2);

function woosms_completed($order_id, $order)
{
    $phone = $order->get_billing_phone();
    $name  = $order->get_billing_first_name();
    $message = sprintf('Dzień dobry %s, zamówienie jest gotowe', $name);
    wp_remote_post(SMS_API_URL, [ // EXPECT: contact -> http; identity -> http
        'body' => ['to' => $phone, 'text' => $message],
    ]);
    wc_get_logger()->info('Wysłano SMS', ['source' => 'woosms', 'order' => $order_id]); // EXPECT-NONE
    wc_get_logger()->info('Wysłano SMS na ' . woosms_mask($phone), ['source' => 'woosms']); // EXPECT: contact -> log [mask]
    update_post_meta($order_id, '_woosms_sent', 1); // EXPECT-NONE
    update_post_meta($order_id, '_woosms_phone', $phone); // EXPECT: contact -> storage
}

add_action('wp_ajax_woosms_test', 'woosms_test');
function woosms_test()
{
    $phone = sanitize_text_field(wp_unslash($_POST['phone'] ?? ''));
    $template = sanitize_text_field($_POST['template']);
    error_log($template); // EXPECT-NONE
    error_log("Test SMS: {$phone}"); // EXPECT: contact -> log
    $key = $_GET['field'];
    error_log($_POST[$key]); // EXPECT-GAP
    error_log(print_r($_POST, true)); // EXPECT-REVIEW: log
    wp_send_json_success();
}

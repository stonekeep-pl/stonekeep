<?php
/**
 * Plugin Name: Asystent AI zamowien
 * Version: 0.4.1
 */

if (!defined('ABSPATH')) {
    exit;
}

require_once __DIR__ . '/src/Prompts.php';
require_once __DIR__ . '/src/Assistant.php';

add_action('woocommerce_new_order', array('Asystent_Zamowien', 'on_new_order'), 10, 2);
add_action('woocommerce_payment_complete', 'aa_payment_complete');

function aa_payment_complete($order_id)
{
    $order = wc_get_order($order_id);
    $client = OpenAI::client(getenv('OPENAI_API_KEY'));

    $opis = 'Zamowienie ' . $order->get_order_number() . ' na kwote ' . $order->get_total();
    $client->chat()->create(array( // EXPECT-NONE
        'model' => 'gpt-4o-mini',
        'messages' => array(array('role' => 'user', 'content' => 'Streszcz: ' . $opis)),
    ));

    $klient = $order->get_billing_first_name() . ' ' . $order->get_billing_last_name();
    $client->chat()->create(array( // EXPECT: identity -> ai
        'model' => 'gpt-4o-mini',
        'messages' => array(array('role' => 'user', 'content' => 'Napisz podziekowanie dla ' . $klient)),
    ));

    $client->embeddings()->create(array('model' => 'text-embedding-3-small', 'input' => $order->get_billing_email())); // EXPECT: contact -> ai
    aa_fetch_summary($order);
    aa_fetch_neutral($order);
    aa_curl_city($order_id);
}

function aa_fetch_summary($order)
{
    $tresc = Aa_Prompts::for_order($order);
    $odp = wp_remote_post('https://api.openai.com/v1/chat/completions', array( // EXPECT: contact -> ai; identity -> ai
        'headers' => array('Authorization' => 'Bearer ' . getenv('OPENAI_API_KEY'), 'Content-Type' => 'application/json'),
        'body' => wp_json_encode(array('model' => 'gpt-4o-mini', 'messages' => array(array('role' => 'user', 'content' => $tresc)))),
    ));
    return $odp;
}

function aa_fetch_neutral($order)
{
    $tresc = Aa_Prompts::neutral($order);
    return wp_remote_post('https://api.openai.com/v1/chat/completions', array( // EXPECT-NONE
        'body' => wp_json_encode(array('model' => 'gpt-4o-mini', 'messages' => array(array('role' => 'user', 'content' => $tresc)))),
    ));
}

function aa_curl_city($order_id)
{
    $order = wc_get_order($order_id);
    $miasto = $order->get_shipping_city();
    $ch = curl_init('https://api.openai.com/v1/chat/completions');
    curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(array('input' => "Miasto: {$miasto}"))); // EXPECT: location -> ai
    curl_exec($ch);
    $ch2 = curl_init('https://api.openai.com/v1/chat/completions');
    curl_setopt($ch2, CURLOPT_POSTFIELDS, json_encode(array('input' => 'Miasto: Polska'))); // EXPECT-NONE
    curl_exec($ch2);
}

<?php

function wy_link_customer($order_id)
{
    $order = wc_get_order($order_id);
    $customer = new WC_Customer($order->get_customer_id());
    $email = $customer->get_billing_email();
    $city = $customer->get_billing_city();

    wc_get_logger()->warning('Zamowienie z wyceny, miasto ' . $city, ['source' => 'wyceny']); // EXPECT: location -> log
    wc_get_logger()->warning('Zamowienie ' . $order_id . ' ma e-mail: ' . ($email ? 'tak' : 'nie'), ['source' => 'wyceny']); // EXPECT-NONE
    update_post_meta($order_id, '_wy_customer_email', $email); // EXPECT: contact -> storage

    $payload = ['order' => $order_id, 'total' => $order->get_total()];
    $response = wp_remote_post(WY_CRM_URL, ['body' => $payload]); // EXPECT-NONE
    if (is_wp_error($response)) {
        error_log('CRM niedostepny dla zamowienia ' . $order_id); // EXPECT-NONE
    }
}

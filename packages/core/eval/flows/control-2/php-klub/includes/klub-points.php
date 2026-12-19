<?php

function klub_add_points($order_id)
{
    global $wpdb;
    $order = wc_get_order($order_id);
    $email = $order->get_billing_email();
    $points = (int) floor((float) $order->get_total());
    $table = $wpdb->prefix . 'klub_points';

    $wpdb->insert($table, ['email' => $email, 'points' => $points, 'order_id' => $order_id]); // EXPECT: contact -> storage
    $wpdb->update($table, ['points' => $points + 10], ['order_id' => $order_id]); // EXPECT-NONE
    update_post_meta($order_id, '_klub_points', $points); // EXPECT-NONE

    wc_get_logger()->info('Klub: ' . $points . ' pkt za zamowienie ' . $order_id, ['source' => 'klub']); // EXPECT-NONE
    wc_get_logger()->info('Klub: punkty dla ' . $email, ['source' => 'klub']); // EXPECT: contact -> log

    $user_id = $order->get_customer_id();
    if ($user_id) {
        $customer = new WC_Customer($user_id);
        $address = $customer->get_billing_address_1() . ', ' . $customer->get_billing_postcode();
        wc_get_logger()->debug('Klub: adres klubowicza ' . $address, ['source' => 'klub']); // EXPECT: location -> log
    }
}

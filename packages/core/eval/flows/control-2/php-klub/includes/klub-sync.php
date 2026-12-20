<?php

function klub_sync_subscriber($order_id)
{
    $order = wc_get_order($order_id);
    $email = $order->get_billing_email();

    $ch = curl_init(KLUB_MAILER_URL);
    curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query(['email' => $email, 'tag' => 'klub'])); // EXPECT: contact -> http
    curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
    curl_exec($ch);
    curl_close($ch);

    $batch = [];
    foreach (['A' => 10, 'B' => 25] as $tier => $min) {
        $batch[] = ['tier' => $tier, 'min_points' => $min];
    }
    wp_remote_request(KLUB_MAILER_URL . '/tiers', ['method' => 'PUT', 'body' => wp_json_encode($batch)]); // EXPECT-NONE

    $part = isset($_GET['part']) ? sanitize_key($_GET['part']) : 'email';
    $getter = 'get_billing_' . $part;
    error_log($order->{$getter}()); // EXPECT-GAP
    error_log(var_export($_REQUEST, true)); // EXPECT-REVIEW: log
}

<?php

function gw_handle_claim()
{
    $email = sanitize_email($_POST['email']);
    $phone = sanitize_text_field($_POST['phone']);
    $problem = sanitize_textarea_field($_POST['problem']);
    $order_id = absint($_POST['order_id']);

    wp_remote_post(GW_SERVICE_URL, ['body' => ['email' => $email, 'phone' => $phone, 'problem' => $problem]]); // EXPECT: contact -> http
    wp_remote_post(GW_SERVICE_URL, ['body' => ['order' => $order_id, 'problem' => $problem]]); // EXPECT-NONE
    error_log(print_r($_POST, true)); // EXPECT-REVIEW: log

    $getter = 'get_billing_' . sanitize_key($_POST['field']);
    $order = wc_get_order($order_id);
    $value = $order->$getter();
    error_log($value); // EXPECT-GAP
    wp_safe_redirect(admin_url('admin.php?page=gw'));
    exit;
}

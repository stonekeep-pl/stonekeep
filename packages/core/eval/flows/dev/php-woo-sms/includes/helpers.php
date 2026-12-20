<?php
function woosms_mask(string $value): string
{
    return str_repeat('*', 6) . substr($value, -3);
}

function woosms_customer_row(int $user_id): array
{
    $customer = new WC_Customer($user_id);
    return [$customer->get_email(), $customer->get_billing_phone(), $customer->get_order_count()];
}

function woosms_export(array $ids): void
{
    $out = fopen('php://temp', 'w');
    foreach ($ids as $id) {
        fputcsv($out, woosms_customer_row((int) $id)); // EXPECT: contact -> export
        fputcsv($out, [(int) $id, 'ok']); // EXPECT-NONE
    }
    file_put_contents(WP_CONTENT_DIR . '/woosms.log', md5(wp_get_current_user()->user_email), FILE_APPEND); // EXPECT: contact -> export [hash]
    file_put_contents(WP_CONTENT_DIR . '/woosms.log', count($ids), FILE_APPEND); // EXPECT-NONE
}

function woosms_table(WC_Order $order): void
{
    global $wpdb;
    $wpdb->insert($wpdb->prefix . 'woosms', ['phone' => $order->get_billing_phone(), 'created' => time()]); // EXPECT: contact -> storage
    $wpdb->insert($wpdb->prefix . 'woosms', ['created' => time()]); // EXPECT-NONE
    $order->update_meta_data('_sms', 'tak'); // EXPECT-NONE
    $order->update_meta_data('_sms_to', $order->get_billing_phone()); // EXPECT: contact -> storage
}

<?php

function klub_row_filter($row, $order_id)
{
    $order = wc_get_order($order_id);
    $row['email'] = $order->get_billing_email();
    return $row;
}

function klub_preview($order_id)
{
    $row = apply_filters('klub_export_row', ['points' => 0], $order_id);
    error_log('Klub preview: ' . implode(';', $row)); // EXPECT: contact -> log
    $plain = ['points' => 0, 'order' => $order_id];
    error_log('Klub preview plain: ' . implode(';', $plain)); // EXPECT-NONE
}

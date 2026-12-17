<?php

function ks_mask_email($email)
{
    $parts = explode('@', $email);
    return substr($parts[0], 0, 1) . '***@' . $parts[1];
}

function ks_describe_order($order)
{
    return 'Zamowienie ' . $order->get_order_number() . ' / ' . $order->get_status();
}

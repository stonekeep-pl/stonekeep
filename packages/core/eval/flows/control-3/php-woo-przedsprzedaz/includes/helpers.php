<?php
if (!defined('ABSPATH')) {
    exit;
}

function mask_phone($tel)
{
    return substr($tel, 0, 3) . '******';
}

function przedsprzedaz_ma_telefon($order)
{
    return $order->get_billing_phone() !== '';
}

function przedsprzedaz_dni_do_premiery($data)
{
    return max(0, (int) ((strtotime($data) - time()) / 86400));
}

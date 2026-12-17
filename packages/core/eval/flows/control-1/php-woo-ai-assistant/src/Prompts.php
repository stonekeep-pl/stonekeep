<?php

class Aa_Prompts
{
    public static function for_order($order)
    {
        return sprintf(
            'Klient %s %s (tel. %s) zamowil %s',
            $order->get_billing_first_name(),
            $order->get_billing_last_name(),
            $order->get_billing_phone(),
            $order->get_order_number()
        );
    }

    public static function neutral($order)
    {
        return 'Zamowienie ' . $order->get_order_number() . ' status ' . $order->get_status() . ' kwota ' . $order->get_total();
    }
}

<?php
namespace Gwarancje;

class GW_Notifier
{
    public static function on_thankyou($order_id)
    {
        $order = wc_get_order($order_id);
        $ip = $order->get_customer_ip_address();
        error_log('thankyou ip ' . $ip); // EXPECT: online_identifier -> log
        error_log('thankyou ip fingerprint ' . hash('sha256', $ip)); // EXPECT: online_identifier -> log [hash]

        $logger = wc_get_logger();
        $logger->info(sprintf('Gwarancja %d, kontakt %s', $order_id, $order->get_billing_email()), ['source' => 'gw']); // EXPECT: contact -> log
        $logger->info(sprintf('Gwarancja %d, wartosc %s', $order_id, $order->get_total()), ['source' => 'gw']); // EXPECT-NONE
    }
}

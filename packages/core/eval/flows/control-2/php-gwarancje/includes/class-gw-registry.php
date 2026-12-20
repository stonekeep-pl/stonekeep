<?php
namespace Gwarancje;

class GW_Registry
{
    use GW_Logs;

    public static function register($order_id)
    {
        $self = new self();
        $order = wc_get_order($order_id);
        $email = $order->get_billing_email();
        $phone = $order->get_billing_phone();
        $name = $order->get_billing_first_name() . ' ' . $order->get_billing_last_name();
        $sku = '';
        foreach ($order->get_items() as $item) {
            $sku = $item->get_product()->get_sku();
        }

        global $wpdb;
        $wpdb->insert($wpdb->prefix . 'gw_warranties', [ // EXPECT: contact -> storage; identity -> storage
            'order_id' => $order_id,
            'email' => $email,
            'full_name' => $name,
            'phone' => $phone,
            'expires' => gmdate('Y-m-d', strtotime('+24 months')),
        ]);
        update_post_meta($order_id, '_gw_contact', $phone); // EXPECT: contact -> storage
        update_post_meta($order_id, '_gw_status', 'registered'); // EXPECT-NONE

        $self->note('phone ' . $phone . ' registered');
        $self->note('phone ' . GW_Format::mask_phone($phone) . ' registered');
        $self->note('status of order ' . $order_id . ' is registered');

        $response = wp_remote_post(GW_SERVICE_URL, [ // EXPECT: contact -> http; location -> http
            'body' => wp_json_encode([
                'order' => $order_id,
                'sku' => $sku,
                'phone' => $phone,
                'ship_to' => $order->get_shipping_address_1(),
            ]),
        ]);
        if (is_wp_error($response)) {
            error_log('warranty service failed for order ' . $order_id . ' sku ' . $sku); // EXPECT-NONE
        }

        $has_phone = !empty($phone);
        error_log('has phone: ' . ($has_phone ? 'yes' : 'no')); // EXPECT-NONE

        $data = ['email' => $email, 'phone' => $phone, 'order' => $order_id, 'sku' => $sku];
        unset($data['email']);
        unset($data['phone']);
        error_log(print_r($data, true)); // EXPECT-NONE

        $email = 'redacted';
        error_log('registered for ' . $email); // EXPECT-NONE
    }
}

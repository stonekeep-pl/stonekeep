<?php
if (!defined('ABSPATH')) {
    exit;
}

class Przedsprzedaz_Preorder
{
    private $email;
    private $adres;
    private $numer;

    public function __construct($order)
    {
        $this->email = $order->get_billing_email();
        $this->adres = $order->get_shipping_address_1();
        $this->numer = $order->get_order_number();
    }

    public static function zapisz($order_id)
    {
        global $wpdb;
        $order = wc_get_order($order_id);
        $instancja = new self($order);
        $wpdb->insert($wpdb->prefix . 'preorder', [ // EXPECT: contact -> storage; location -> storage
            'order_id' => $order_id,
            'email'    => $order->get_billing_email(),
            'adres'    => $order->get_shipping_address_1(),
            'ilosc'    => $order->get_item_count(),
        ]);
        update_post_meta($order_id, '_preorder_kontakt', $order->get_billing_phone()); // EXPECT: contact -> storage
        update_post_meta($order_id, '_preorder_dni', przedsprzedaz_dni_do_premiery('2027-03-01')); // EXPECT-NONE
        $instancja->wyslij();
    }

    public function wyslij()
    {
        wp_remote_post(MAGAZYN_URL, [ // EXPECT: location -> http
            'body' => wp_json_encode(['numer' => $this->numer, 'dostawa' => $this->adres]),
        ]);
        wp_remote_post(MAGAZYN_URL . '/numer', ['body' => wp_json_encode(['numer' => $this->numer])]); // EXPECT-NONE
    }
}

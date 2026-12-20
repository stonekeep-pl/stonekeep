<?php

class Kurier_Client
{
    private $logger;

    public function __construct()
    {
        $this->logger = wc_get_logger();
    }

    public function create_shipment($order_id, $phone, $city)
    {
        $payload = array('zamowienie' => $order_id, 'telefon' => $phone, 'miasto' => $city);
        $this->logger->debug('tworze przesylke ' . $order_id, array('source' => 'kurier')); // EXPECT-NONE
        $this->logger->debug('dla telefonu ' . $phone, array('source' => 'kurier')); // EXPECT: contact -> log
        $response = wp_remote_post(KURIER_API_URL, array('body' => wp_json_encode($payload))); // EXPECT: contact -> http; location -> http
        return $response;
    }

    public function status($order_id)
    {
        return wp_remote_get(KURIER_API_URL . '?id=' . urlencode($order_id)); // EXPECT-NONE
    }
}

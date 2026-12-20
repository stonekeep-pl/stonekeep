<?php

class Asystent_Zamowien
{
    private $client;
    private $logger;

    public function __construct()
    {
        $this->client = OpenAI::client(getenv('OPENAI_API_KEY'));
        $this->logger = wc_get_logger();
    }

    public static function on_new_order($order_id, $order)
    {
        $self = new self();
        $self->process($order);
        $self->index_orders(array($order));
    }

    public function process($order)
    {
        $phone = $order->get_billing_phone();
        $this->logger->info('nowe zamowienie ' . $order->get_id()); // EXPECT-NONE
        $this->logger->info('telefon ' . $phone); // EXPECT: contact -> log
        $this->client->chat()->create(array('model' => 'gpt-4o-mini', 'messages' => array(array('role' => 'user', 'content' => "Zadzwon: {$phone}")))); // EXPECT: contact -> ai
        $this->client->chat()->create(array('model' => 'gpt-4o-mini', 'messages' => array(array('role' => 'user', 'content' => 'Oceń zamowienie ' . $order->get_order_number())))); // EXPECT-NONE
        update_post_meta($order->get_id(), '_ai_telefon_kopia', $phone); // EXPECT: contact -> storage
        update_post_meta($order->get_id(), '_ai_ocena', 'ok'); // EXPECT-NONE
    }

    public function index_orders($orders)
    {
        array_map(function ($o) {
            $this->logger->debug('indeks ' . $o->get_billing_last_name()); // EXPECT: identity -> log
        }, $orders);
        array_map(function ($o) {
            $this->logger->debug('indeks ' . $o->get_order_number()); // EXPECT-NONE
        }, $orders);
        foreach ($orders as $o) {
            global $wpdb;
            $wpdb->insert('ai_indeks', array('email' => $o->get_billing_email(), 'ocena' => 5)); // EXPECT: contact -> storage
            $wpdb->insert('ai_indeks', array('zamowienie' => $o->get_id(), 'ocena' => 4)); // EXPECT-NONE
        }
    }

    public function dynamic($order, $getter, $name, $callback)
    {
        $value = $order->$getter();
        error_log('wartosc ' . $value); // EXPECT-GAP
        $v2 = call_user_func($callback, $order);
        error_log('v2 ' . $v2); // EXPECT-GAP
        $zmienna = 'phone';
        $$zmienna = $order->get_billing_phone();
        error_log('dyn ' . $$name); // EXPECT-GAP
        $wynik = eval('return $order->' . $getter . '();');
        error_log('eval ' . $wynik); // EXPECT-GAP
    }
}

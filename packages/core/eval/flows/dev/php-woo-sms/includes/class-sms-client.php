<?php
class Woosms_Client
{
    private $logger;
    private string $last = '';

    public function __construct()
    {
        $this->logger = wc_get_logger();
    }

    public function on_new_order(int $order_id, WC_Order $order): void
    {
        $data = [
            'email' => $order->get_billing_email(),
            'total' => $order->get_total(),
        ];
        $this->logger->debug(wp_json_encode($data)); // EXPECT: contact -> log
        unset($data['email']);
        $this->logger->debug(wp_json_encode($data)); // EXPECT-NONE
        $this->last = $order->get_shipping_address_1();
        $this->flush();
        $this->subscribe($order);
    }

    private function flush(): void
    {
        $this->logger->notice($this->last); // EXPECT: location -> log
        $this->logger->notice('koniec'); // EXPECT-NONE
    }

    private function subscribe(WC_Order $order): void
    {
        $ch = curl_init();
        curl_setopt($ch, CURLOPT_URL, 'https://api.openai.com/v1/chat/completions');
        curl_setopt($ch, CURLOPT_POST, true);
        $payload = json_encode(['model' => 'gpt-4o-mini', 'messages' => [['role' => 'user', 'content' => 'Miasto: ' . $order->get_billing_city()]]]);
        curl_setopt($ch, CURLOPT_POSTFIELDS, $payload); // EXPECT: location -> ai
        curl_exec($ch);
        curl_close($ch);
    }
}

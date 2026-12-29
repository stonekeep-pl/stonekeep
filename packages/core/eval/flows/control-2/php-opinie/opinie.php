<?php
if (!defined('_PS_VERSION_')) {
    exit;
}

define('OPINIE_API_URL', 'https://moderacja.example.invalid/v1');

class Opinie extends Module
{
    public function __construct()
    {
        $this->name = 'opinie';
        $this->tab = 'front_office_features';
        $this->version = '2.0.1';
        $this->author = 'Pracownia Sklepowa';
        parent::__construct();
        $this->displayName = $this->l('Opinie o produktach');
    }

    public function install()
    {
        return parent::install()
            && $this->registerHook('actionValidateOrder')
            && $this->registerHook('actionObjectCustomerAddAfter');
    }

    public function hookActionValidateOrder($params)
    {
        $order = $params['order'];
        $customer = $params['customer'];
        $address = new Address((int) $order->id_address_delivery);

        Db::getInstance()->insert('opinie_invitation', [ // EXPECT: contact -> storage; identity -> storage
            'id_order' => (int) $order->id,
            'email' => pSQL($customer->email),
            'name' => pSQL($customer->firstname . ' ' . $customer->lastname),
            'send_after' => date('Y-m-d', strtotime('+7 days')),
        ]);
        PrestaShopLogger::addLog('Opinie: zaproszenie dla ' . $customer->email, 1); // EXPECT: contact -> log
        PrestaShopLogger::addLog('Opinie: zamowienie ' . $order->reference . ' total ' . $order->total_paid, 1); // EXPECT-NONE
        error_log(sprintf('Opinie: dostawa %s %s', $address->postcode, $address->city)); // EXPECT: location -> log

        error_log('Opinie: e-mail klienta poprawny: ' . (Validate::isEmail($customer->email) ? 'tak' : 'nie')); // EXPECT-NONE

        $html = <<<HTML
<p>Dziekujemy za zakupy, {$customer->firstname}! Oceń zamówienie {$order->reference}.</p>
HTML;
        $this->callApi('mail', ['html' => $html, 'to' => $customer->email]);
    }

    public function hookActionObjectCustomerAddAfter($params)
    {
        $c = $params['object'];
        $this->callApi('welcome', ['first' => $c->firstname]);
        $ref = 'customer-' . (int) $c->id;
        $this->callApi('track', ['ref' => $ref, 'event' => 'registered']);
    }

    private function callApi($action, array $payload)
    {
        $ch = curl_init(OPINIE_API_URL . '/' . $action);
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($payload)); // EXPECT: contact -> http; identity -> http
        curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
        $result = curl_exec($ch);
        curl_close($ch);
        return $result;
    }
}

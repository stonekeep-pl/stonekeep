<?php
if (!defined('_PS_VERSION_')) {
    exit;
}
require_once dirname(__FILE__) . '/classes/ReturnsApi.php';

class Presta_Returns extends Module
{
    const RETURNS_API = 'https://returns.example.com/api';

    public function __construct()
    {
        $this->name = 'presta_returns';
        parent::__construct();
    }

    public function install()
    {
        return parent::install() && $this->registerHook('actionValidateOrder') && $this->registerHook('actionCustomerAccountAdd');
    }

    public function hookActionValidateOrder($params)
    {
        $order = $params['order'];
        $customer = $params['customer'];
        PrestaShopLogger::addLog('Nowe zamówienie ' . $order->reference, 1); // EXPECT-NONE
        PrestaShopLogger::addLog('Klient ' . $customer->email, 1); // EXPECT: contact -> log
        $address = new Address((int) $order->id_address_delivery);
        $api = new ReturnsApi(self::RETURNS_API);
        $api->announce($address, $order->reference);
        $phone = $address->phone_mobile ?: $address->phone;
        PrestaShopLogger::addLog("Telefon {$phone}"); // EXPECT: contact -> log
    }

    public function hookActionCustomerAccountAdd(array $params)
    {
        $c = $params['newCustomer'];
        Db::getInstance()->insert('returns_customer', ['id_customer' => (int) $c->id]); // EXPECT-NONE
        Db::getInstance()->insert('returns_customer', ['email' => pSQL($c->email), 'born' => pSQL($c->birthday)]); // EXPECT: contact -> storage; demographic -> storage
        error_log(hash('sha256', $c->email)); // EXPECT: contact -> log [hash]
    }

    public function hookActionObjectAddressUpdateAfter($params)
    {
        $a = $params['object'];
        error_log($a->postcode); // EXPECT: location -> log
        error_log((string) $a->id_country); // EXPECT-NONE
    }

    public function hookDisplayHeader()
    {
        $who = $this->context->customer;
        error_log('zalogowany: ' . ($who->isLogged() ? 'tak' : 'nie')); // EXPECT-NONE
        error_log('zalogowany: ' . $who->firstname); // EXPECT: identity -> log
    }
}

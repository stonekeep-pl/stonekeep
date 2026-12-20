<?php
if (!defined('_PS_VERSION_')) {
    exit;
}

require_once __DIR__ . '/classes/KartaPodarunkowa.php';
require_once __DIR__ . '/classes/Wysylka.php';

define('KARTY_API_URL', 'https://karty.example.invalid/v1');

class Karty extends Module
{
    public function __construct()
    {
        $this->name = 'karty';
        $this->version = '1.0.0';
        parent::__construct();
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
        $adres = new Address((int) $order->id_address_delivery);

        PrestaShopLogger::addLog('Karta: zamówienie ' . $order->reference . ', klient ' . $customer->email, 1); // EXPECT: contact -> log
        PrestaShopLogger::addLog('Karta: odbiorca ' . $customer->firstname . ' ' . $customer->lastname . ', ' . $adres->city, 1); // EXPECT: identity -> log; location -> log
        PrestaShopLogger::addLog('Karta: kwota ' . $order->total_paid . ' ref ' . $order->reference); // EXPECT-NONE
        PrestaShopLogger::addLog('Karta: tel ' . $adres->phone_mobile, 2); // EXPECT: contact -> log

        $karta = new KartaPodarunkowa();
        $karta->wystaw($order, $customer);
        Wysylka::wyslij($karta, $adres);
    }

    public function hookActionObjectCustomerAddAfter($params)
    {
        $klient = $params['object'];
        Db::getInstance()->insert('karty_klienci', [ // EXPECT: contact -> storage; identity -> storage
            'id_customer' => $klient->id,
            'email' => $klient->email,
            'imie' => $klient->firstname,
        ]);
        PrestaShopLogger::addLog('Nowy klient #' . $klient->id . ' grupa ' . $klient->id_default_group); // EXPECT-NONE
    }

    public function hookActionObjectOrderAddAfter($params)
    {
        $order = $params['object'];
        $customer = new Customer((int) $order->id_customer);
        PrestaShopLogger::addLog('Nowe zamówienie ' . $order->reference . ' klienta #' . $customer->id); // EXPECT-NONE
        PrestaShopLogger::addLog('Płatność: ' . $order->payment . ', suma ' . $order->total_paid_tax_incl); // EXPECT-NONE
        $inicjal = substr($customer->firstname, 0, 1);
        PrestaShopLogger::addLog('Inicjał: ' . $inicjal); // EXPECT: identity -> log [mask]
        $dlugosc = strlen($customer->email);
        PrestaShopLogger::addLog('adres e-mail ma ' . $dlugosc . ' znaków'); // EXPECT-NONE
        if (empty($customer->email)) {
            PrestaShopLogger::addLog('brak e-maila u klienta #' . $customer->id, 2); // EXPECT-NONE
        }
    }
}

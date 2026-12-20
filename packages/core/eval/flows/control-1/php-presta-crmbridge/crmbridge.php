<?php
if (!defined('_PS_VERSION_')) {
    exit;
}

require_once __DIR__ . '/classes/CrmPayload.php';

define('CRMBRIDGE_URL', 'https://crm.example.test/api/klienci');
define('CRMBRIDGE_INTERNAL', 'https://dwh.sklep.example.test/ingest');

class Crmbridge extends Module
{
    private $logger;

    public function __construct()
    {
        $this->name = 'crmbridge';
        $this->version = '1.0.3';
        parent::__construct();
    }

    public function hookActionValidateOrder($params)
    {
        $order = $params['order'];
        $customer = $params['customer'];

        PrestaShopLogger::addLog('Zamowienie ' . $order->reference . ' zapisane', 1); // EXPECT-NONE
        PrestaShopLogger::addLog('Klient ' . $customer->email . ' zlozyl zamowienie', 1); // EXPECT: contact -> log
        PrestaShopLogger::addLog('Klient ' . $customer->firstname . ' ' . $customer->lastname, 1); // EXPECT: identity -> log

        $payload = CrmPayload::fromCustomer($customer);
        $this->send($payload);

        $suma = array('reference' => $order->reference, 'total' => $order->total_paid);
        $this->sendInternal($suma);
    }

    public function hookActionObjectCustomerAddAfter($params)
    {
        $nowy = $params['object'];
        $this->logger->info('nowy klient ' . $nowy->email); // EXPECT: contact -> log
        Db::getInstance()->insert('crmbridge_kolejka', array('email' => pSQL($nowy->email), 'stan' => 'nowy')); // EXPECT: contact -> storage
        Db::getInstance()->insert('crmbridge_kolejka', array('id_customer' => (int) $nowy->id, 'stan' => 'nowy')); // EXPECT-NONE
        $skrot = md5($nowy->email);
        Db::getInstance()->insert('crmbridge_hash', array('skrot' => $skrot)); // EXPECT: contact -> storage [hash]
    }

    public function hookActionObjectOrderAddAfter($params)
    {
        $order = $params['object'];
        $adres = new Address((int) $order->id_address_delivery);
        PrestaShopLogger::addLog('Wysylka na ' . $adres->city . ' ' . $adres->postcode, 1); // EXPECT: location -> log
        PrestaShopLogger::addLog('Telefon: ' . $adres->phone_mobile, 2); // EXPECT: contact -> log
        PrestaShopLogger::addLog('Id adresu: ' . $adres->id, 1); // EXPECT-NONE
        $ch = curl_init(CRMBRIDGE_URL);
        curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query(array('tel' => $adres->phone, 'miasto' => $adres->city))); // EXPECT: contact -> http; location -> http
        curl_exec($ch);
        $ch2 = curl_init(CRMBRIDGE_URL);
        curl_setopt($ch2, CURLOPT_POSTFIELDS, http_build_query(array('ref' => $order->reference))); // EXPECT-NONE
        curl_exec($ch2);
    }

    private function send(array $payload)
    {
        $client = new GuzzleHttp\Client();
        $client->post(CRMBRIDGE_URL, array('json' => $payload)); // EXPECT: contact -> http; identity -> http
    }

    private function sendInternal(array $payload)
    {
        $client = new GuzzleHttp\Client();
        $client->post(CRMBRIDGE_INTERNAL, array('json' => $payload)); // EXPECT-NONE
    }
}

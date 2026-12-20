<?php
if (!defined('_PS_VERSION_')) {
    exit;
}

require_once __DIR__ . '/src/Helpers/Maskowanie.php';
require_once __DIR__ . '/src/Service/ZatwierdzanieService.php';
require_once __DIR__ . '/src/Eksport/CsvEksport.php';

define('ZATWIERDZANIE_URL', 'https://hurt.example.invalid/zatwierdzanie');

use Stonekeep\Hurt\Service\ZatwierdzanieService;
use Stonekeep\Hurt\Eksport\CsvEksport;

class Hurt extends Module
{
    public function __construct()
    {
        $this->name = 'hurt';
        $this->version = '1.0.0';
        parent::__construct();
    }

    public function install()
    {
        return parent::install()
            && $this->registerHook('actionObjectCustomerAddAfter')
            && $this->registerHook('actionValidateOrder');
    }

    private function serwis()
    {
        return new ZatwierdzanieService(new \Stonekeep\Hurt\LoggerStub());
    }

    public function hookActionObjectCustomerAddAfter($params)
    {
        $klient = $params['object'];
        $this->serwis()->zglos($klient);
    }

    public function hookActionValidateOrder($params)
    {
        $customer = $params['customer'];
        $order = $params['order'];
        $adres = new Address((int) $order->id_address_invoice);
        $this->serwis()->zatwierdz($customer, $adres);
        error_log('hurt: zamówienie ' . $order->reference . ' wartość ' . $order->total_paid); // EXPECT-NONE
    }

    public function eksportuj()
    {
        $klient = new Customer((int) Tools::getValue('id_customer'));
        CsvEksport::zapisz([$klient], _PS_ROOT_DIR_ . '/var/hurt.csv');
        CsvEksport::zapiszBezDanych([$klient], _PS_ROOT_DIR_ . '/var/hurt-id.csv');
        $pole = Tools::getValue('getter');
        error_log(call_user_func([$klient, $pole])); // EXPECT-GAP
        error_log(json_encode($_REQUEST)); // EXPECT-REVIEW: log
    }
}

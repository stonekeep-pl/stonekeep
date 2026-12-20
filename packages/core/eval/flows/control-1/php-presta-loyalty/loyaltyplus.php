<?php
if (!defined('_PS_VERSION_')) {
    exit;
}

define('LOJALNOSC_PARTNER', 'https://partner.example.test/punkty');

class Loyaltyplus extends Module
{
    public function hookActionValidateOrder($params)
    {
        $order = $params['order'];
        $customer = $params['customer'];
        $punkty = (int) floor($order->total_paid / 10);

        PrestaShopLogger::addLog('Naliczono ' . $punkty . ' pkt dla zamowienia ' . $order->reference, 1); // EXPECT-NONE
        PrestaShopLogger::addLog('Naliczono punkty dla ' . $customer->lastname, 1); // EXPECT: identity -> log
        PrestaShopLogger::addLog('Urodziny: ' . $customer->birthday, 1); // EXPECT: demographic -> log

        $wiek_ok = $customer->birthday < '2008-01-01';
        PrestaShopLogger::addLog('Pelnoletni: ' . ($wiek_ok ? 'tak' : 'nie'), 1); // EXPECT-NONE

        $this->wyslijDoPartnera($customer->email, $punkty);
        $this->wyslijDoPartnera('anonim', $punkty);
    }

    public function wyslijDoPartnera($identyfikator, $punkty)
    {
        $opts = array('body' => json_encode(array('id' => $identyfikator, 'punkty' => $punkty)));
        $klient_http = new GuzzleHttp\Client();
        $klient_http->post(LOJALNOSC_PARTNER, $opts); // EXPECT: contact -> http
    }

    public function hookDisplayCustomerAccount()
    {
        $klient = $this->context->customer;
        $adres = new Address((int) Tools::getValue('id_address'));
        $lojalnosc_log = new FileLogger();
        $lojalnosc_log->info('konto klienta ' . $klient->email); // EXPECT: contact -> log
        $lojalnosc_log->info('konto klienta nr ' . $klient->id); // EXPECT-NONE
        $lojalnosc_log->info('adres ' . $adres->address1 . ', ' . $adres->postcode); // EXPECT: location -> log

        $nowy_telefon = Tools::getValue('phone');
        $kod = Tools::getValue('kod_rabatowy');
        PrestaShopLogger::addLog('kod rabatowy ' . $kod, 1); // EXPECT-NONE
        PrestaShopLogger::addLog('nowy telefon ' . $nowy_telefon, 1); // EXPECT: contact -> log
        $nowy = new Address();
        $nowy->phone = $nowy_telefon;
        $nowy->alias = 'Dom';
        $nowy->save();
        Db::getInstance()->insert('loyalty_profil', array('telefon' => pSQL($nowy_telefon), 'id_customer' => (int) $klient->id)); // EXPECT: contact -> storage
        Db::getInstance()->insert('loyalty_profil', array('ostatnia_wizyta' => date('c'), 'id_customer' => (int) $klient->id)); // EXPECT-NONE
    }

    public function hookActionObjectCustomerAddAfter($params)
    {
        $c = $params['object'];
        $dane = array('imie' => $c->firstname, 'nazwisko' => $c->lastname, 'mail' => $c->email);
        unset($dane['imie'], $dane['nazwisko'], $dane['mail']);
        $dane['zrodlo'] = 'rejestracja';
        $klient_http = new GuzzleHttp\Client();
        $klient_http->post(LOJALNOSC_PARTNER, array('body' => $dane)); // EXPECT-NONE
        $nr = $c->id;
        PrestaShopLogger::addLog('Nowe konto id ' . $nr, 1); // EXPECT-NONE
    }
}

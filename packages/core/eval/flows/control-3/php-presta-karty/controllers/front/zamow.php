<?php
class KartyZamowModuleFrontController extends ModuleFrontController
{
    public function postProcess()
    {
        $odbiorca = Tools::getValue('recipient_email');
        $wiadomosc = Tools::getValue('message');
        $telefon = Tools::getValue('recipient_phone');
        PrestaShopLogger::addLog('odbiorca: ' . $odbiorca . ' / ' . $telefon, 1); // EXPECT: contact -> log
        PrestaShopLogger::addLog('długość wiadomości: ' . strlen($wiadomosc)); // EXPECT-NONE

        $customer = $this->context->customer;
        PrestaShopLogger::addLog('zalogowany: ' . $customer->id . ' ' . (int) $customer->isLogged()); // EXPECT-NONE
        $hash = md5($customer->email);
        PrestaShopLogger::addLog('klucz klienta ' . $hash); // EXPECT: contact -> log [hash]

        $inny = new Customer((int) Tools::getValue('id_customer'));
        $etykieta = $inny->firstname;
        $etykieta = 'klient ' . $inny->id;
        PrestaShopLogger::addLog('etykieta: ' . $etykieta); // EXPECT-NONE

        $pole = Tools::getValue('pole');
        PrestaShopLogger::addLog($inny->$pole); // EXPECT-GAP
        PrestaShopLogger::addLog(json_encode($_REQUEST)); // EXPECT-REVIEW: log
    }
}

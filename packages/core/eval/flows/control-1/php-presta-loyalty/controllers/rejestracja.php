<?php

class LoyaltyplusRejestracjaModuleFrontController extends ModuleFrontController
{
    public function postProcess()
    {
        $email = Tools::getValue('email');
        $pesel = Tools::getValue('pesel');
        $rodzaj = Tools::getValue('rodzaj');
        $c = new Customer();
        $c->email = $email;
        $c->firstname = Tools::getValue('firstname');
        PrestaShopLogger::addLog('rejestracja rodzaj ' . $rodzaj, 1); // EXPECT-NONE
        PrestaShopLogger::addLog('rejestracja pesel ' . $pesel, 1); // EXPECT: government_id -> log
        error_log('rejestracja imie ' . $c->firstname); // EXPECT: identity -> log
        error_log('dlugosc maila ' . strlen($email)); // EXPECT-NONE
        error_log('pesel ostatnie ' . substr($pesel, -3)); // EXPECT: government_id -> log [mask]
        $ch = curl_init('https://api.openai.com/v1/chat/completions');
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode(array('prompt' => "Powitaj {$c->firstname}"))); // EXPECT: identity -> ai
        curl_exec($ch);
    }
}

<?php
class Presta_ReturnsFormModuleFrontController extends ModuleFrontController
{
    public function postProcess()
    {
        $reason = Tools::getValue('reason');
        PrestaShopLogger::addLog($reason); // EXPECT-NONE
        $account = Tools::getValue('iban');
        PrestaShopLogger::addLog('Konto: ' . $account); // EXPECT: financial -> log
        PrestaShopLogger::addLog('Konto: ' . substr_replace($account, '****', 4, 18)); // EXPECT: financial -> log [mask]
        $client = OpenAI::client(getenv('OPENAI_KEY'));
        $client->chat()->create([ // EXPECT-NONE
            'model' => 'gpt-4o-mini',
            'messages' => [['role' => 'user', 'content' => 'Powód zwrotu: ' . $reason]],
        ]);
        $mail = Tools::getValue('email');
        $client->chat()->create(['model' => 'gpt-4o-mini', 'messages' => [['role' => 'user', 'content' => "Odpisz na {$mail}"]]]); // EXPECT: contact -> ai
        $name = Tools::getValue('pole');
        $address = new Address((int) Tools::getValue('id_address'));
        PrestaShopLogger::addLog($address->$name); // EXPECT-GAP
    }
}

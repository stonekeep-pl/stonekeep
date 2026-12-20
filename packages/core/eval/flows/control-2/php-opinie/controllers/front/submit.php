<?php

class OpinieSubmitModuleFrontController extends ModuleFrontController
{
    public function postProcess()
    {
        $email = Tools::getValue('email');
        $firstname = Tools::getValue('firstname');
        $rating = (int) Tools::getValue('rating');
        $content = Tools::getValue('content');
        $product = (int) Tools::getValue('id_product');

        Db::getInstance()->insert('opinie_review', [ // EXPECT: contact -> storage; identity -> storage
            'id_product' => $product,
            'rating' => $rating,
            'content' => pSQL($content),
            'email' => pSQL($email),
            'firstname' => pSQL($firstname),
        ]);
        PrestaShopLogger::addLog('Review for product ' . $product . ' rating ' . $rating, 1); // EXPECT-NONE

        $hash = md5(strtolower($email));
        PrestaShopLogger::addLog('Review author ' . $hash, 1); // EXPECT: contact -> log [hash]
        PrestaShopLogger::addLog(print_r($_POST, true), 1); // EXPECT-REVIEW: log

        $email = '';
        PrestaShopLogger::addLog('Review accepted from ' . $email, 1); // EXPECT-NONE

        $name_of_var = 'firstname';
        error_log($$name_of_var); // EXPECT-GAP
        die(json_encode(['ok' => true]));
    }
}

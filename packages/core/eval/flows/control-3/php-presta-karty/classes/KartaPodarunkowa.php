<?php
if (!defined('_PS_VERSION_')) {
    exit;
}

class KartaPodarunkowa
{
    public $kod;

    public function wystaw($order, $customer)
    {
        $this->kod = strtoupper(substr(md5($order->reference), 0, 10));
        Db::getInstance()->insert('karta_podarunkowa', [ // EXPECT: contact -> storage
            'kod' => $this->kod,
            'email' => $customer->email,
            'wartosc' => (float) $order->total_paid,
        ]);
        Db::getInstance()->insert('karta_log', ['kod' => $this->kod, 'zamowienie' => $order->reference]); // EXPECT-NONE
    }
}

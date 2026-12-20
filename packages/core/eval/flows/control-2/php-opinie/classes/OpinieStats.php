<?php

class OpinieStats
{
    public static function average($product)
    {
        $rows = Db::getInstance()->executeS('SELECT rating FROM ' . _DB_PREFIX_ . 'opinie_review WHERE id_product = ' . (int) $product);
        $sum = 0;
        foreach ($rows as $row) {
            $sum += (int) $row['rating'];
        }
        $avg = count($rows) ? $sum / count($rows) : 0;
        error_log('Opinie avg for ' . $product . ': ' . $avg); // EXPECT-NONE
        return $avg;
    }

    public static function isVerifiedBuyer($id_customer)
    {
        $customer = new Customer((int) $id_customer);
        $verified = Validate::isLoadedObject($customer) && $customer->email !== '';
        error_log('Opinie verified buyer ' . (int) $id_customer . ': ' . (int) $verified); // EXPECT-NONE
        return $verified;
    }
}

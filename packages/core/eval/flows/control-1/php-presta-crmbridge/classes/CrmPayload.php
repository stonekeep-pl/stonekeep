<?php

class CrmPayload
{
    public static function fromCustomer($customer)
    {
        return array(
            'email' => $customer->email,
            'imie' => $customer->firstname,
            'nazwisko' => $customer->lastname,
        );
    }
}

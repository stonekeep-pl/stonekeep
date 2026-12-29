<?php
namespace Gwarancje;

class GW_Format
{
    public static function mask_phone($phone)
    {
        return substr($phone, 0, 3) . '***' . substr($phone, -2);
    }

    public static function months_label($months)
    {
        return sprintf('%d mies.', $months);
    }
}

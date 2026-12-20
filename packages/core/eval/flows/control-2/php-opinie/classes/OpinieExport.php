<?php

class OpinieExport
{
    public static function toCsv($path, array $customer_ids)
    {
        $fh = fopen($path, 'w');
        foreach ($customer_ids as $id) {
            $customer = new Customer((int) $id);
            $masked = substr($customer->email, 0, 2) . '***';
            fputcsv($fh, [$id, $masked, $customer->id_default_group]); // EXPECT: contact -> export [mask]
            fputcsv($fh, [$id, $customer->active, $customer->date_add]); // EXPECT-NONE
        }
        fclose($fh);
        file_put_contents($path . '.log', 'exported ' . count($customer_ids) . ' rows'); // EXPECT-NONE
    }

    public static function dumpFull($path, $id_customer)
    {
        $customer = new Customer((int) $id_customer);
        file_put_contents($path, $customer->lastname . ';' . $customer->email); // EXPECT: identity -> export; contact -> export
    }
}

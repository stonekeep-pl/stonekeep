<?php
namespace Klub;

class Export
{
    public static function run()
    {
        $dir = wp_upload_dir()['basedir'];
        $fh = fopen($dir . '/klub.csv', 'w');
        fputcsv($fh, ['email', 'imie', 'nazwisko']); // EXPECT-NONE

        $ids = wc_get_orders(['status' => 'completed', 'limit' => 500, 'return' => 'ids']);
        foreach ($ids as $id) {
            $order = wc_get_order($id);
            $email = $order->get_billing_email();
            $first = $order->get_billing_first_name();
            fputcsv($fh, [$email, $first]); // EXPECT: contact -> export; identity -> export
            fputcsv($fh, [md5($email), $order->get_total()]); // EXPECT: contact -> export [hash]

            $row = ['email' => $email, 'order' => $id, 'total' => $order->get_total()];
            unset($row['email']);
            fputcsv($fh, $row); // EXPECT-NONE

            $iv = str_repeat('0', 16);
            file_put_contents($dir . '/klub.enc', openssl_encrypt($email, 'aes-256-cbc', KLUB_KEY, 0, $iv) . "\n", FILE_APPEND); // EXPECT: contact -> export [encrypt]
        }
        fclose($fh);

        $total = count($ids);
        file_put_contents($dir . '/klub.count', "rows: {$total}"); // EXPECT-NONE
    }
}

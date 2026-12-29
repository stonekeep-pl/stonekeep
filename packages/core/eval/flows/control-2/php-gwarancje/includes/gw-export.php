<?php

function gw_export_csv()
{
    $path = wp_upload_dir()['basedir'] . '/gw-export.csv';
    $fh = fopen($path, 'w');
    $ids = wc_get_orders(['status' => 'completed', 'limit' => 200, 'return' => 'ids']);
    foreach ($ids as $id) {
        $order = wc_get_order($id);
        fputcsv($fh, [$order->get_id(), $order->get_billing_email(), $order->get_billing_phone()]); // EXPECT: contact -> export
        fputcsv($fh, [$order->get_id(), $order->get_total(), $order->get_status()]); // EXPECT-NONE
    }
    fclose($fh);

    $first = wc_get_order($ids[0]);
    $name = $first->get_billing_first_name();
    $body = <<<TXT
Eksport gwarancji
Pierwszy klient: {$name}
TXT;
    file_put_contents($path . '.txt', $body, FILE_APPEND); // EXPECT: identity -> export
    file_put_contents($path . '.count', (string) count($ids)); // EXPECT-NONE
}

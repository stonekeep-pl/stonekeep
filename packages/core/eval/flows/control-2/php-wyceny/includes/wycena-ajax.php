<?php

function wy_request()
{
    $req = new Wycena_Request($_POST);
    $email = sanitize_email($_POST['email']);
    $phone = sanitize_text_field($_POST['phone']);
    $first = sanitize_text_field($_POST['first_name']);
    $last = sanitize_text_field($_POST['last_name']);
    $request_id = wp_generate_uuid4();

    if (empty($email)) {
        error_log('Wycena bez e-maila: ' . $request_id); // EXPECT-NONE
        wp_send_json_error(['message' => 'brak adresu']);
    }

    wp_remote_post(WY_CRM_URL, ['body' => $req->to_payload()]); // EXPECT: contact -> http
    error_log('Wycena ' . $request_id . ': ' . $req->summary()); // EXPECT-NONE
    error_log(sprintf('Wycena od %s <%s>', $first, $email)); // EXPECT: identity -> log; contact -> log
    error_log($req->greeting()); // EXPECT: identity -> log

    $contacts = array_filter([$email, $phone]);
    error_log(count($contacts) . ' punkty kontaktowe w zapytaniu ' . $request_id); // EXPECT-NONE

    $mail_txt = <<<TXT
Nowa wycena {$request_id}
Od: {$first} {$last}
Telefon: {$phone}
TXT;
    file_put_contents(WY_DIR . '/outbox/' . $request_id . '.txt', $mail_txt); // EXPECT: identity -> export; contact -> export

    $store = new Wycena_Store();
    $store->save($request_id, $email, $phone);

    error_log(call_user_func([$req, 'get_' . sanitize_key($_POST['field'])])); // EXPECT-GAP
    wp_send_json_success(['id' => $request_id]);
}

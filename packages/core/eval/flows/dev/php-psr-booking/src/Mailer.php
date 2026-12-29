<?php
namespace Booking;

class Mailer
{
    private const CRM_URL = 'https://crm.example.com/goscie';

    public function send(Guest $guest): void
    {
        $fields = ['email' => $guest->email, 'pokoj' => $guest->room];
        $context = array_diff_key($fields, ['email' => true]);
        error_log(json_encode($context)); // EXPECT-NONE
        $ch = curl_init(self::CRM_URL);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
        ]);
        curl_setopt($ch, CURLOPT_POSTFIELDS, http_build_query($fields)); // EXPECT: contact -> http
        curl_exec($ch);
        $plain = curl_init(self::CRM_URL);
        curl_setopt($plain, CURLOPT_POSTFIELDS, http_build_query(['pokoj' => $guest->room])); // EXPECT-NONE
        curl_exec($plain);
        [$user, $domain] = explode('@', $guest->email);
        error_log($user); // EXPECT: contact -> log
        $note = 'Gość';
        $note .= ' ' . $guest->lastName;
        error_log($note); // EXPECT: identity -> log
        $note = 'Gość';
        error_log($note); // EXPECT-NONE
        $fn = 'send_' . $guest->room;
        $fn($guest->email); // EXPECT-GAP
    }
}

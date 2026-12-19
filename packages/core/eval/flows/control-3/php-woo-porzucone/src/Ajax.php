<?php
namespace Stonekeep\Porzucone;

class Ajax
{
    use Logowanie;

    public static function init()
    {
        add_action('wp_ajax_nopriv_zapisz_koszyk', [new self(), 'zapisz']);
    }

    public function zapisz()
    {
        global $wpdb;
        $email = $_POST['billing_email'] ?? '';
        $imie = $_POST['billing_first_name'] ?? '';
        $kod = $_POST['coupon'] ?? '';
        $zrodlo = $_GET['utm_source'] ?? '';

        $wpdb->insert($wpdb->prefix . 'porzucone', [ // EXPECT: contact -> storage; identity -> storage
            'email'     => $email,
            'imie'      => $imie,
            'kupon'     => $kod,
            'utworzono' => current_time('mysql'),
        ]);
        $this->zapisz_log('zapisano koszyk ' . $email);
        $this->zapisz_log('klient ' . self::mask_name($imie));
        error_log('źródło: ' . $zrodlo . ', kupon: ' . $kod); // EXPECT-NONE

        $email = 'anon@example.invalid';
        error_log('podmieniony adres: ' . $email); // EXPECT-NONE

        $pole = $_GET['pole'] ?? 'imie';
        error_log($$pole); // EXPECT-GAP
        error_log(print_r($_POST, true)); // EXPECT-REVIEW: log
        wp_send_json_success(['ok' => true]);
    }
}

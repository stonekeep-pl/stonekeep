<?php
/* Plugin Name: CRM */
trait Crm_Logs
{
    protected function note($message, array $context = [])
    {
        error_log('[crm] ' . $message . ' ' . wp_json_encode($context)); // EXPECT: contact -> log; identity -> log
    }
}

abstract class Crm_Base
{
    use Crm_Logs;
    protected static $instance;
    protected $endpoint = CRM_ENDPOINT;

    public static function instance()
    {
        return static::$instance ?? (static::$instance = new static());
    }

    protected function push(array $body)
    {
        return wp_remote_request($this->endpoint, ['method' => 'POST', 'body' => $body]); // EXPECT: contact -> http
    }
}

class Crm_Orders extends Crm_Base
{
    public function __construct()
    {
        add_action('woocommerce_checkout_order_processed', array($this, 'processed'), 10, 3);
        add_action('woocommerce_payment_complete', [$this, 'paid']);
        add_filter('woocommerce_checkout_posted_data', [__CLASS__, 'posted']);
        add_action('crm_contact', 'crm_contact_handler', 10, 2);
    }

    public function processed($order_id, $posted_data, $order)
    {
        $this->note('nowe', ['id' => $order_id]);
        $this->note('nowe', ['mail' => $posted_data['billing_email']]);
        $this->push(['tel' => $order->get_billing_phone()]);
        do_action('crm_contact', $order->get_billing_email(), $order_id);
    }

    public function paid($order_id)
    {
        $order = wc_get_order($order_id);
        $address = $order->get_address('billing');
        $items = [];
        foreach ($order->get_items() as $item) {
            $items[] = $item->get_name();
        }
        error_log(implode(', ', $items)); // EXPECT-NONE
        error_log($order->get_status() . ' ' . $order->get_total()); // EXPECT-NONE
        $this->note("Opłacone przez {$order->get_billing_last_name()}");
        $masked = preg_replace('/(?<=.{2}).(?=.*@)/', '*', $order->get_billing_email());
        error_log($masked); // EXPECT: contact -> log [mask]
        $text = <<<TXT
        Klient: {$order->get_billing_first_name()}
        Status: {$order->get_status()}
        TXT;
        error_log($text); // EXPECT: identity -> log
        $plain = <<<'TXT'
        Bez danych
        TXT;
        error_log($plain); // EXPECT-NONE
    }

    public static function posted($data)
    {
        error_log($data['payment_method']); // EXPECT-NONE
        error_log($data['billing_phone']); // EXPECT: contact -> log
        return $data;
    }
}

function crm_contact_handler($email, $id)
{
    error_log("kontakt $email"); // EXPECT: contact -> log
    error_log("id $id"); // EXPECT-NONE
}

Crm_Orders::instance();

$crm_send = function (array $row) use ($crm_mode) {
    list('email' => $mail, 'grupa' => $group) = $row;
    fwrite(STDERR, $group); // EXPECT-NONE
    fwrite(STDERR, $mail); // EXPECT: contact -> log
};
$crm_send(['email' => $_POST['email'], 'grupa' => $_POST['grupa']]);

$users = get_users(['role' => 'customer']);
foreach (wc_get_orders(['limit' => 5]) as $o) {
    $row = ['nr' => $o->get_id(), 'nazwisko' => $o->get_billing_last_name()];
    $safe = array_intersect_key($row, array_flip(['nr']));
    error_log(var_export($safe, true)); // EXPECT-NONE
    error_log(var_export($row, true)); // EXPECT: identity -> log
    error_log(sprintf('%s: %s', $o->get_id(), strtoupper($o->get_billing_city()))); // EXPECT: location -> log
}
$me = wp_get_current_user();
if ($me->exists()) {
    error_log('zalogowany ' . $me->ID); // EXPECT-NONE
    error_log('zalogowany ' . $me->user_email); // EXPECT: contact -> log
}
$response = wp_remote_get(CRM_ENDPOINT . '/status'); // EXPECT-NONE
$code = wp_remote_retrieve_response_code($response);
error_log("kod $code"); // EXPECT-NONE
$count = count(array_filter([$_POST['phone'] ?? null, $_POST['email'] ?? null]));
error_log($count); // EXPECT-NONE
$phones = array_column($_POST['contacts'], 'phone');
error_log(implode(',', $phones)); // EXPECT: contact -> log
$contact = new stdClass();
$contact->phone = $_POST['phone'];
$contact->source = 'formularz';
error_log($contact->source); // EXPECT-NONE
error_log($contact->phone); // EXPECT: contact -> log
$client = Anthropic::client(getenv('ANTHROPIC_KEY'));
$client->messages()->create(['model' => 'c', 'messages' => [['role' => 'user', 'content' => $contact->phone]]]); // EXPECT: contact -> ai
$analytics = ['cid' => '1', 'events' => [['name' => 'lead', 'params' => ['email' => hash('sha256', strtolower(trim($_POST['email'])))]]]];
wp_remote_post('https://www.google-analytics.com/mp/collect?measurement_id=G', ['body' => wp_json_encode($analytics)]); // EXPECT: contact -> analytics [hash]
wp_remote_post('https://www.google-analytics.com/mp/collect?measurement_id=G', ['body' => wp_json_encode(['cid' => '1'])]); // EXPECT-NONE

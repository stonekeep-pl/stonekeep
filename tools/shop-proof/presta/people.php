<?php
/** Two shops, an account, a guest with the same address, another customer. Prints what was made. */
require __DIR__ . '/start.php';

foreach ( array( 'psgdpr', 'ps_emailsubscription', 'productcomments', 'ps_emailalerts' ) as $name ) {
	$m = Module::getInstanceByName( $name );
	if ( ! $m || ( ! Module::isInstalled( $name ) && ! $m->install() ) ) {
		fail( 'module ' . $name . ': ' . implode( ' ', $m ? $m->getErrors() : array() ) );
	}
}

// A second shop in a group of its own: its customers are other people for PrestaShop.
Configuration::updateGlobalValue( 'PS_MULTISHOP_FEATURE_ACTIVE', 1 );
$group         = new ShopGroup();
$group->name   = 'Druga';
$group->active = true;
$group->share_customer = $group->share_order = $group->share_stock = false;
$group->add() || fail( 'group' );
$shop                = new Shop();
$shop->name          = 'Drugi sklep';
$shop->id_shop_group = $group->id;
$shop->id_category   = (int) Configuration::get( 'PS_HOME_CATEGORY' );
$shop->theme_name    = 'classic';
$shop->add() || fail( 'shop' );

$person = static function ( $email, $name, $guest = false, $shop_id = 1, $group_id = 1 ) {
	$c                = new Customer();
	$c->email         = $email;
	$c->firstname     = $name;
	$c->lastname      = 'Testowa';
	$c->passwd        = password_hash( bin2hex( random_bytes( 16 ) ), PASSWORD_BCRYPT );
	$c->is_guest      = $guest;
	$c->id_shop       = $shop_id;
	$c->id_shop_group = $group_id;
	$c->birthday      = '1990-01-02';
	$c->add() || fail( 'customer' );
	return (int) $c->id;
};
$address = static function ( $customer, $name ) {
	$a               = new Address();
	$a->id_customer  = $customer;
	$a->alias        = 'Dom';
	$a->firstname    = $name;
	$a->lastname     = 'Testowa';
	$a->address1     = 'Polna 1';
	$a->city         = 'Łódź';
	$a->postcode     = '90-001';
	$a->phone        = '600100200';
	$a->id_country   = (int) Configuration::get( 'PS_COUNTRY_DEFAULT' );
	$a->vat_number   = '5260250274';
	$a->add() || fail( 'address' );
	return (int) $a->id;
};
$order = static function ( $customer, $address, $shop_id = 1, $group_id = 1 ) {
	$cart                      = new Cart();
	$cart->id_customer         = $customer;
	$cart->id_address_delivery = $cart->id_address_invoice = $address;
	$cart->id_currency         = (int) Configuration::get( 'PS_CURRENCY_DEFAULT' );
	$cart->id_lang             = (int) Configuration::get( 'PS_LANG_DEFAULT' );
	$cart->id_shop             = $shop_id;
	$cart->id_shop_group       = $group_id;
	$cart->add() || fail( 'cart' );
	$o                          = new Order();
	$o->reference               = Order::generateReference();
	$o->id_customer             = $customer;
	$o->id_address_delivery     = $o->id_address_invoice = $address;
	$o->id_cart                 = $cart->id;
	$o->id_currency             = $cart->id_currency;
	$o->id_lang                 = $cart->id_lang;
	$o->id_shop                 = $shop_id;
	$o->id_shop_group           = $group_id;
	$o->id_carrier              = 1;
	$o->payment                 = 'Przelew';
	$o->module                  = 'ps_wirepayment';
	$o->total_paid              = $o->total_paid_real = $o->total_products = $o->total_products_wt = 100;
	$o->conversion_rate         = 1;
	$o->secure_key              = md5( 'x' );
	$o->current_state           = 2;
	$o->add() || fail( 'order' );
	return (int) $o->id;
};
$made  = array();
$who   = array(
	'anna'   => $person( 'anna@example.test', 'Anna' ),
	'guest'  => $person( 'anna@example.test', 'Anna', true ),
	'second' => $person( 'anna@example.test', 'Anna', false, (int) $shop->id, (int) $group->id ),
	'bartek' => $person( 'bartek@example.test', 'Bartek' ),
	'empty'  => $person( 'celina@example.test', 'Celina' ),
);
foreach ( $who as $k => $id ) {
	$a = $address( $id, ucfirst( 'bartek' === $k ? 'Bartek' : 'Anna' ) );
	if ( 'empty' !== $k ) {
		$made['orders'][ $k ][] = 'second' === $k ? $order( $id, $a, (int) $shop->id, (int) $group->id ) : $order( $id, $a );
	}
}
$made['orders']['anna'][] = $order( $who['anna'], Address::getFirstCustomerAddressId( $who['anna'] ) );

foreach ( array( 'anna', 'bartek' ) as $k ) {
	$t              = new CustomerThread();
	$t->id_shop     = 1;
	$t->id_lang     = 1;
	$t->id_contact  = 1;
	$t->id_customer = $who[ $k ];
	$t->email       = $k . '@example.test';
	$t->status      = 'open';
	$t->token       = Tools::passwdGen( 12 );
	$t->add() || fail( 'thread' );
	$m                     = new CustomerMessage();
	$m->id_customer_thread = $t->id;
	$m->message            = 'Proszę o kontakt pod 600100200, ' . $k;
	$m->ip_address         = (string) ip2long( '198.51.100.7' );
	$m->add() || fail( 'message' );
	Db::getInstance()->insert( 'emailsubscription', array( 'id_shop' => 1, 'id_shop_group' => 1, 'email' => $k . '@example.test', 'newsletter_date_add' => date( 'Y-m-d H:i:s' ), 'ip_registration_newsletter' => '198.51.100.7', 'active' => 1 ) ) || fail( 'newsletter' );
	Db::getInstance()->insert( 'product_comment', array( 'id_product' => 1, 'id_customer' => $who[ $k ], 'id_guest' => 0, 'title' => 'Opinia', 'content' => 'Dobre', 'customer_name' => ucfirst( $k ) . ' Testowa', 'grade' => 5, 'validate' => 1, 'deleted' => 0, 'date_add' => date( 'Y-m-d H:i:s' ) ) ) || fail( 'comment' );
}
$g              = new Guest();
$g->id_customer = $who['anna'];
$g->add() || fail( 'guest row' );
Db::getInstance()->insert( 'connections', array( 'id_shop' => 1, 'id_shop_group' => 1, 'id_guest' => (int) $g->id, 'id_page' => 1, 'ip_address' => ip2long( '198.51.100.7' ), 'date_add' => date( 'Y-m-d H:i:s' ), 'http_referer' => '' ) );

// A module that does not take part in GDPR at all.
Db::getInstance()->execute( 'CREATE TABLE IF NOT EXISTS ' . _DB_PREFIX_ . 'kurier_paczki (id_paczka int AUTO_INCREMENT PRIMARY KEY, id_customer int, telefon varchar(20)) ENGINE=InnoDB' );
foreach ( array( 'anna', 'bartek' ) as $k ) {
	Db::getInstance()->insert( 'kurier_paczki', array( 'id_customer' => $who[ $k ], 'telefon' => '600100200' ) );
}
$made['who']     = $who;
$made['version'] = _PS_VERSION_;
echo json_encode( $made ), "\n";

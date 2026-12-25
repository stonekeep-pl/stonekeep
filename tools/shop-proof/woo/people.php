<?php
/** Second half of the seed, in a process of its own: WooCommerce chooses its storage at the start. */
$_SERVER['HTTP_HOST'] = getenv( 'SP_SITE' );
$_SERVER['REQUEST_URI'] = '/';
require getenv( 'SP_DIR' ) . '/wp-load.php';
add_filter( 'pre_wp_mail', '__return_true' );
global $wpdb;
$many = (int) ( $argv[1] ?? 0 );
$made = array( 'storage' => \Automattic\WooCommerce\Utilities\OrderUtil::custom_orders_table_usage_is_enabled() ? 'hpos' : 'legacy' );

$person = static function ( $login, $email, $name, $billing = null ) {
	$id = wc_create_new_customer( $email, $login, wp_generate_password( 24 ), array( 'first_name' => $name, 'last_name' => 'Testowa' ) );
	if ( is_wp_error( $id ) ) {
		fwrite( STDERR, $id->get_error_message() . "\n" );
		exit( 1 );
	}
	$c = new WC_Customer( $id );
	$c->set_billing_email( $billing ?? $email );
	$c->set_billing_first_name( $name );
	$c->set_billing_last_name( 'Testowa' );
	$c->set_billing_phone( '600100200' );
	$c->set_billing_address_1( 'Polna 1' );
	$c->set_billing_city( 'Łódź' );
	$c->save();
	return $id;
};
$anna   = $person( 'anna', 'anna@example.test', 'Anna' );
$druga  = $person( 'anna-firma', 'firma@example.test', 'Anna', 'anna@example.test' );
$bartek = $person( 'bartek', 'bartek@example.test', 'Bartek' );

$order = static function ( $customer, $email, $name, $status = 'completed', $extra = null ) {
	$o = wc_create_order( array( 'customer_id' => $customer, 'status' => 'pending' ) );
	$o->set_billing_first_name( $name );
	$o->set_billing_last_name( 'Testowa' );
	$o->set_billing_email( $email );
	$o->set_billing_phone( '600100200' );
	$o->set_billing_address_1( 'Polna 1' );
	$o->set_billing_city( 'Łódź' );
	$o->set_billing_country( 'PL' );
	$item = new WC_Order_Item_Fee();
	$item->set_name( 'Usługa' );
	$item->set_amount( '100' );
	$item->set_total( '100' );
	$o->add_item( $item );
	if ( $extra ) {
		$extra( $o );
	}
	$o->calculate_totals();
	$o->save();
	$o->update_status( $status );
	return $o->get_id();
};
$made['orders'] = array(
	'account'       => array(
		// meta of an extension nobody knows: a tax number for the invoice, a parcel locker, a phone
		$order( $anna, 'anna@example.test', 'Anna', 'completed', static function ( $o ) {
			$o->update_meta_data( '_billing_nip', '5260250274' );
			$o->update_meta_data( '_paczkomat_telefon', '600100200' );
			$o->set_shipping_first_name( 'Celina' );
			$o->set_shipping_last_name( 'Inna' );
			$o->set_shipping_address_1( 'Leśna 2' );
		} ),
		$order( $anna, 'anna@example.test', 'Anna', 'processing' ),
	),
	'guest'         => array( $order( 0, 'Anna@Example.test', 'Anna' ) ),
	'other_account' => array( $order( $druga, 'anna@example.test', 'Anna' ) ),
	'bartek'        => array( $order( $bartek, 'bartek@example.test', 'Bartek' ) ),
);
for ( $i = 0; $i < $many; $i++ ) {
	$made['orders']['account'][] = $order( $anna, 'anna@example.test', 'Anna' );
}
$first = wc_get_order( $made['orders']['account'][0] );
$first->add_order_note( 'Dzwoniła Anna, prosi o kontakt pod 600100200' );
$made['refund'] = wc_create_refund( array( 'order_id' => $first->get_id(), 'amount' => 10, 'reason' => 'test' ) )->get_id();
$token = new WC_Payment_Token_CC();
$token->set_token( 'tok_anna' );
$token->set_gateway_id( 'stripe' );
$token->set_card_type( 'visa' );
$token->set_last4( '4242' );
$token->set_expiry_month( '12' );
$token->set_expiry_year( '2030' );
$token->set_user_id( $anna );
$token->save();
foreach ( array( array( $anna, 'anna@example.test', $first->get_id() ), array( 0, 'anna@example.test', $made['orders']['guest'][0] ), array( $bartek, 'bartek@example.test', $made['orders']['bartek'][0] ) ) as $d ) {
	$x = new WC_Customer_Download();
	$x->set_download_id( wp_generate_uuid4() );
	$x->set_product_id( 1 );
	$x->set_user_id( $d[0] );
	$x->set_user_email( $d[1] );
	$x->set_order_id( $d[2] );
	$x->set_order_key( 'wc_order_test' );
	$x->save();
}
// A table of an extension that registers nothing with WordPress.
$wpdb->query( "CREATE TABLE IF NOT EXISTS {$wpdb->prefix}paczki_kurier (id int AUTO_INCREMENT PRIMARY KEY, order_id bigint unsigned, odbiorca varchar(100), telefon varchar(20)) ENGINE=InnoDB" );
$wpdb->query( "DELETE FROM {$wpdb->prefix}paczki_kurier" );
$wpdb->insert( "{$wpdb->prefix}paczki_kurier", array( 'order_id' => $first->get_id(), 'odbiorca' => 'Anna Testowa', 'telefon' => '600100200' ) );
$wpdb->insert( "{$wpdb->prefix}paczki_kurier", array( 'order_id' => $made['orders']['bartek'][0], 'odbiorca' => 'Bartek Testowa', 'telefon' => '600100201' ) );
$made['users'] = compact( 'anna', 'druga', 'bartek' );
echo wp_json_encode( $made ), "\n";

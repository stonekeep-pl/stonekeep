<?php
/**
 * Synthetic people and orders, made through WooCommerce itself. Prints what was made, so that the
 * checks compare with facts and not with another count.
 *
 *   php seed.php legacy|hpos|sync
 */
$_SERVER['HTTP_HOST'] = getenv( 'SP_SITE' );
$_SERVER['REQUEST_URI'] = '/';
require getenv( 'SP_DIR' ) . '/wp-load.php';
add_filter( 'pre_wp_mail', '__return_true' );
global $wpdb;
$mode = $argv[1] ?? 'legacy';
require_once ABSPATH . 'wp-admin/includes/user.php';

// A clean shop in the chosen storage.
foreach ( array( 'shop_order', 'shop_order_refund' ) as $type ) {
	foreach ( wc_get_orders( array( 'type' => $type, 'status' => array_merge( array_keys( wc_get_order_statuses() ), array( 'trash' ) ), 'limit' => -1 ) ) as $o ) {
		$o->delete( true );
	}
}
foreach ( get_users( array( 'exclude' => array( 1 ), 'fields' => 'ID' ) ) as $id ) {
	wp_delete_user( (int) $id );
}
$p = $wpdb->prefix;
foreach ( array( 'posts' => "post_type IN ('shop_order','shop_order_refund','shop_order_placehold')", 'comments' => '1=1', 'woocommerce_sessions' => '1=1', 'woocommerce_downloadable_product_permissions' => '1=1', 'wc_customer_lookup' => '1=1' ) as $t => $where ) {
	$wpdb->query( "DELETE FROM {$p}{$t} WHERE {$where}" );
}
$features = wc_get_container()->get( \Automattic\WooCommerce\Internal\DataStores\Orders\DataSynchronizer::class );
if ( ! $features->check_orders_table_exists() ) {
	$features->create_database_tables();
}
$wpdb->query( "DELETE FROM {$p}wc_orders" );
$wpdb->query( "DELETE FROM {$p}wc_orders_meta" );
$wpdb->query( "DELETE FROM {$p}wc_order_addresses" );
$wpdb->query( "DELETE FROM {$p}wc_order_operational_data" );
update_option( 'woocommerce_custom_orders_table_enabled', 'legacy' === $mode ? 'no' : 'yes' );
update_option( 'woocommerce_custom_orders_table_data_sync_enabled', 'sync' === $mode ? 'yes' : 'no' );
echo wp_json_encode( array( 'mode' => $mode ) ), "\n";

<?php
$_SERVER['HTTP_HOST'] = getenv( 'SP_SITE' );
$_SERVER['REQUEST_URI'] = '/';
define( 'WP_ADMIN', true );
require getenv( 'SP_DIR' ) . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/plugin.php';
require_once ABSPATH . 'wp-admin/includes/user.php';
add_filter( 'pre_wp_mail', '__return_true' );
wp_set_current_user( 1 );
foreach ( array( 'woocommerce/woocommerce.php', 'stonekeep-report/stonekeep-report.php' ) as $plugin ) {
	$e = activate_plugin( $plugin );
	if ( is_wp_error( $e ) ) {
		fwrite( STDERR, $plugin . ': ' . $e->get_error_message() . "\n" );
		exit( 1 );
	}
}
WC_Install::install();
echo 'WooCommerce ' . WC()->version . "\n";

<?php
// Installs WordPress and switches WooCommerce and the Stonekeep plugin on.
define( 'WP_INSTALLING', true );
$_SERVER['HTTP_HOST'] = getenv( 'SP_SITE' );
$_SERVER['REQUEST_URI'] = '/';
require getenv( 'SP_DIR' ) . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/upgrade.php';
add_filter( 'pre_wp_mail', '__return_true' );
$r = wp_install( 'Sklep testowy', 'admin', 'admin@example.test', false, '', bin2hex( random_bytes( 16 ) ), 'pl_PL' );
update_option( 'siteurl', 'http://' . getenv( 'SP_SITE' ) );
update_option( 'home', 'http://' . getenv( 'SP_SITE' ) );
echo 'WordPress ' . $GLOBALS['wp_version'] . ' user ' . (int) $r['user_id'] . "\n";

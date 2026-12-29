<?php
/**
 * WordPress's own tools, called the way its admin page calls them: every registered exporter or
 * eraser, page after page, until it says "done". Prints numbers only.
 *
 *   php native.php export|erase <e-mail> [yes|no]   third: may the eraser change orders?
 */
$_SERVER['HTTP_HOST'] = getenv( 'SP_SITE' );
$_SERVER['REQUEST_URI'] = '/';
define( 'WP_ADMIN', true );
require getenv( 'SP_DIR' ) . '/wp-load.php';
add_filter( 'pre_wp_mail', '__return_true' );
list( , $what, $email ) = $argv;
$out = array();
if ( 'export' === $what ) {
	foreach ( apply_filters( 'wp_privacy_personal_data_exporters', array() ) as $id => $tool ) {
		$items = array();
		for ( $page = 1, $done = false; ! $done && $page < 100; $page++ ) {
			$r = call_user_func( $tool['callback'], $email, $page );
			foreach ( $r['data'] as $d ) {
				$items[ $d['group_id'] . ' ' . $d['item_id'] ] = true;
			}
			$done = $r['done'];
		}
		$groups = array();
		foreach ( array_keys( $items ) as $k ) {
			$g            = explode( ' ', $k )[0];
			$groups[ $g ] = ( $groups[ $g ] ?? 0 ) + 1;
		}
		$out[ $id ] = $groups;
	}
} else {
	update_option( 'woocommerce_erasure_request_removes_order_data', $argv[3] ?? 'no' );
	update_option( 'woocommerce_erasure_request_removes_download_data', 'yes' );
	foreach ( apply_filters( 'wp_privacy_personal_data_erasers', array() ) as $id => $tool ) {
		$x = array( 'pages' => 0, 'removed' => false, 'retained' => false, 'messages' => 0 );
		for ( $page = 1, $done = false; ! $done && $page < 100; $page++ ) {
			$r = call_user_func( $tool['callback'], $email, $page );
			++$x['pages'];
			$x['removed']   = $x['removed'] || $r['items_removed'];
			$x['retained']  = $x['retained'] || $r['items_retained'];
			$x['messages'] += count( $r['messages'] );
			$done           = $r['done'];
		}
		$out[ $id ] = $x;
	}
}
echo wp_json_encode( $out ), "\n";

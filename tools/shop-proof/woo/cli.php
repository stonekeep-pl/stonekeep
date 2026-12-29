<?php
/**
 * Runs one command of the plugin the way WP-CLI would. WP-CLI itself is not part of the proof: only
 * the four functions the plugin uses are here, and they do the same.
 *
 *   php cli.php stonekeep raport --shop-id=… < osoba.txt
 */
class WP_CLI_Command {}
final class WP_CLI {
	public static $commands = array();
	/** WooCommerce registers commands of its own, which nobody runs here. */
	public static function __callStatic( $name, $args ) {
		return null;
	}
	public static function add_command( $name, $class ) {
		self::$commands[ $name ] = $class;
	}
	public static function line( $text = '' ) {
		fwrite( STDOUT, $text . "\n" );
	}
	public static function success( $text ) {
		fwrite( STDOUT, 'Success: ' . $text . "\n" );
	}
	public static function warning( $text ) {
		fwrite( STDERR, 'Warning: ' . $text . "\n" );
	}
	public static function error( $text ) {
		fwrite( STDERR, 'Error: ' . $text . "\n" );
		exit( 1 );
	}
}
define( 'WP_CLI', true );
$_SERVER['HTTP_HOST'] = getenv( 'SP_SITE' );
$_SERVER['REQUEST_URI'] = '/';
require getenv( 'SP_DIR' ) . '/wp-load.php';
add_filter( 'pre_wp_mail', '__return_true' );
$args    = array_slice( $argv, 1 );
$command = array_shift( $args );
$method  = array_shift( $args );
$options = array();
foreach ( $args as $a ) {
	if ( preg_match( '/^--([a-z-]+)(?:=(.*))?$/s', $a, $m ) ) {
		$options[ $m[1] ] = $m[2] ?? true;
	}
}
$class = WP_CLI::$commands[ $command ] ?? null;
if ( null === $class || ! method_exists( $class, $method ) ) {
	WP_CLI::error( 'no such command' );
}
( new $class() )->$method( array(), $options );

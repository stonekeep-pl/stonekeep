<?php
// Starts PrestaShop from the command line, as its own command-line tools do.
define( '_PS_ADMIN_DIR_', getenv( 'SP_DIR' ) . '/admin' );
$_SERVER['HTTP_HOST'] = $_SERVER['SERVER_NAME'] = '127.0.0.1:8098';
$_SERVER['REQUEST_URI'] = '/';
$_SERVER['REMOTE_ADDR'] = '127.0.0.1';
$_SERVER['REQUEST_METHOD'] = 'GET';
chdir( _PS_ADMIN_DIR_ );
require getenv( 'SP_DIR' ) . '/config/config.inc.php';
// Without a kernel modules cannot be installed and passwords cannot be made.
global $kernel;
if ( ! $kernel ) {
	require_once _PS_ROOT_DIR_ . '/app/AppKernel.php';
	$kernel = new AppKernel( 'prod', false );
	$kernel->boot();
}
$context           = Context::getContext();
$context->employee = new Employee( 1 );
$context->currency = new Currency( (int) Configuration::get( 'PS_CURRENCY_DEFAULT' ) );
Configuration::updateValue( 'PS_MAIL_METHOD', 3 ); // sends nothing
function fail( $text ) {
	fwrite( STDERR, $text . "\n" );
	exit( 1 );
}
// PrestaShop shows errors as a web page, which nobody sees here.
set_exception_handler(
	static function ( $e ) {
		fail( get_class( $e ) . ': ' . $e->getMessage() . ' at ' . basename( $e->getFile() ) . ':' . $e->getLine() );
	}
);

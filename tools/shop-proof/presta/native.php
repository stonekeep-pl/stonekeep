<?php
/** The official GDPR module of PrestaShop: `php native.php export|delete <id_customer>`. Numbers only. */
require __DIR__ . '/start.php';
list( , $what, $id ) = $argv;
$module = Module::getInstanceByName( 'psgdpr' );
if ( 'export' === $what ) {
	$d   = $module->getCustomerData( 'customer', (int) $id )['data'];
	$out = array( 'modules' => array_keys( (array) $d['modulesData'] ) );
	foreach ( array( 'orders', 'carts', 'addresses', 'messages', 'connections' ) as $k ) {
		$out[ $k ] = count( (array) $d['prestashopData'][ $k ] );
	}
} else {
	$module->deleteCustomer( 'customer', (int) $id );
	$out = array( 'exists' => Validate::isLoadedObject( new Customer( (int) $id ) ), 'anonymous' => (int) Configuration::get( 'PSGDPR_ANONYMOUS_CUSTOMER' ) );
}
echo json_encode( $out ), "\n";

<?php
/**
 * PrestaShop downloads language packs while it is installed, also for English, the language its texts
 * are written in. Empty packs in its cache keep the installation on this computer. The Polish shop
 * then speaks English, which changes nothing about its data.
 */
foreach ( array( 'en' => 'en-US', 'pl' => 'pl-PL' ) as $iso => $locale ) {
	foreach ( array( 'sf', 'emails' ) as $type ) {
		$zip = new ZipArchive();
		$zip->open( getenv( 'SP_DIR' ) . "/translations/$type-$locale.zip", ZipArchive::CREATE | ZipArchive::OVERWRITE );
		$zip->addFromString( $locale . '/index.php', "<?php\n" );
		$zip->close();
	}
	touch( getenv( 'SP_DIR' ) . "/translations/$iso.gzip" );
}

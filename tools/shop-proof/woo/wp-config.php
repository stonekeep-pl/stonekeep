<?php
// Configuration of the throw-away shop of tools/shop-proof. Synthetic data, this computer only.
define( 'DB_NAME', getenv( 'SP_DB' ) );
define( 'DB_USER', getenv( 'SP_USER' ) );
define( 'DB_PASSWORD', getenv( 'SP_PASSWORD' ) );
define( 'DB_HOST', getenv( 'SP_HOST' ) );
define( 'DB_CHARSET', 'utf8mb4' );
define( 'DB_COLLATE', '' );
foreach ( array( 'AUTH_KEY', 'SECURE_AUTH_KEY', 'LOGGED_IN_KEY', 'NONCE_KEY', 'AUTH_SALT', 'SECURE_AUTH_SALT', 'LOGGED_IN_SALT', 'NONCE_SALT' ) as $k ) {
	define( $k, hash( 'sha256', $k . getenv( 'SP_PASSWORD' ) ) );
}
// Nothing leaves this computer and nothing runs behind our back.
define( 'WP_HTTP_BLOCK_EXTERNAL', true );
define( 'DISABLE_WP_CRON', true );
define( 'AUTOMATIC_UPDATER_DISABLED', true );
define( 'WP_DEBUG', true );
define( 'WP_DEBUG_DISPLAY', false );
define( 'WP_DEBUG_LOG', getenv( 'SP_LOG' ) );
$table_prefix = getenv( 'SP_PREFIX' );
defined( 'ABSPATH' ) || define( 'ABSPATH', __DIR__ . '/' );
require_once ABSPATH . 'wp-settings.php';

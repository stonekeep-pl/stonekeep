<?php
/**
 * Plugin Name: Klub rabatowy
 * Description: Punkty lojalnosciowe i eksport adresow dla klubu.
 * Version: 1.1.0
 */

define('KLUB_MAILER_URL', 'https://mailer.example.invalid/api/subscribers');
define('KLUB_KEY', 'tylko-do-testow-0123456789abcdef');

require_once __DIR__ . '/includes/klub-points.php';
require_once __DIR__ . '/includes/class-klub-export.php';
require_once __DIR__ . '/includes/klub-sync.php';
require_once __DIR__ . '/includes/klub-hooks.php';

add_action('woocommerce_payment_complete', 'klub_add_points');
add_action('woocommerce_new_order', 'klub_sync_subscriber');
add_filter('klub_export_row', 'klub_row_filter', 10, 2);
add_action('admin_post_klub_export', ['Klub\Export', 'run']);

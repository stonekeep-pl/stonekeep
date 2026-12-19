<?php
/**
 * Plugin Name: Gwarancje i serwis
 * Description: Rejestr gwarancji dla zamowien WooCommerce.
 * Version: 1.4.2
 */

if (!defined('ABSPATH')) {
    exit;
}

define('GW_SERVICE_URL', 'https://serwis.example.invalid/api/zgloszenia');

require_once __DIR__ . '/includes/trait-gw-logs.php';
require_once __DIR__ . '/includes/class-gw-format.php';
require_once __DIR__ . '/includes/class-gw-registry.php';
require_once __DIR__ . '/includes/class-gw-notifier.php';
require_once __DIR__ . '/includes/gw-claims.php';
require_once __DIR__ . '/includes/gw-export.php';

add_action('woocommerce_order_status_completed', ['Gwarancje\GW_Registry', 'register']);
add_action('woocommerce_thankyou', ['Gwarancje\GW_Notifier', 'on_thankyou']);
add_action('admin_post_gw_claim', 'gw_handle_claim');
add_action('admin_post_gw_export', 'gw_export_csv');

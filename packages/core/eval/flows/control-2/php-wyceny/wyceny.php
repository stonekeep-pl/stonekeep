<?php
/**
 * Plugin Name: Wyceny B2B
 * Description: Formularz zapytania ofertowego dla klientow hurtowych.
 * Version: 0.8.0
 */

define('WY_CRM_URL', 'https://crm.hurtownia.example.invalid/api/leads');
define('WY_DIR', __DIR__);

require_once __DIR__ . '/includes/class-wycena-request.php';
require_once __DIR__ . '/includes/class-wycena-store.php';
require_once __DIR__ . '/includes/wycena-ajax.php';
require_once __DIR__ . '/includes/wycena-customer.php';

add_action('wp_ajax_nopriv_wy_request', 'wy_request');
add_action('wp_ajax_wy_request', 'wy_request');
add_action('woocommerce_new_order', 'wy_link_customer');

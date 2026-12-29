<?php
/**
 * Runs when the plugin is deleted in WordPress.
 *
 * Nothing to remove: the plugin stores no option, table, file or scheduled task. Reports saved by a
 * person are outside WordPress and have to be deleted by that person.
 *
 * @package StonekeepReport
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

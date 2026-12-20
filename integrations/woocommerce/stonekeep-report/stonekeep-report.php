<?php
/**
 * Plugin Name:       Stonekeep Report for WooCommerce
 * Description:       Sprawdzone na lokalnym sklepie z danymi testowymi, NIEPRZETESTOWANE na żywym sklepie. Jedna komenda WP-CLI: liczy dane jednej osoby w sklepie i wypisuje raport bez wartości. Niczego nie zmienia.
 * Version:           0.2.0
 * Requires at least: 6.5
 * Requires PHP:      7.4
 * Requires Plugins:  woocommerce
 * Author:            Stonekeep
 * License:           Apache-2.0
 *
 * Tested with made-up customers on a local WooCommerce 11.3.2, WordPress 7.2, PHP 8.3.37 and MariaDB
 * 11.4.14, in all order storages (tools/shop-proof). NOT TESTED on a live shop.
 *
 * By design: no admin page, no web address, no scheduled task, no stored setting, no file. The
 * report goes to standard output. Privacy exporters and erasers are listed by name, never run.
 *
 * @package StonekeepReport
 */

defined( 'ABSPATH' ) || exit;

// Without this WooCommerce lists the plugin as "uncertain" and may keep HPOS off in a new shop.
add_action(
	'before_woocommerce_init',
	static function () {
		if ( class_exists( \Automattic\WooCommerce\Utilities\FeaturesUtil::class ) ) {
			\Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility( 'custom_order_tables', __FILE__, true );
		}
	}
);

// On the web the plugin does nothing more.
if ( ! defined( 'WP_CLI' ) || ! WP_CLI ) {
	return;
}

/**
 * Counts one person's records. Order data is read into memory to classify orders and is not printed.
 */
final class Stonekeep_Report_Command {

	const VERSION = '0.2.0';

	/** With more orders the numbers are not reported at all: a partial number would mislead. */
	const MAX_ORDERS = 500;

	const KNOWN_EXPORTERS = array(
		'wordpress-user',
		'wordpress-comments',
		'wordpress-media',
		'woocommerce-customer-data',
		'woocommerce-customer-orders',
		'woocommerce-customer-downloads',
		'woocommerce-customer-tokens',
		'woocommerce-shopper-lists',
	);

	const KNOWN_ERASERS = array(
		'wordpress-comments',
		'woocommerce-customer-data',
		'woocommerce-customer-orders',
		'woocommerce-customer-downloads',
		'woocommerce-customer-tokens',
		'woocommerce-customer-stock-notifications',
		'woocommerce-shopper-lists',
	);

	/** Fields of an account that WordPress and WooCommerce write themselves. */
	const KNOWN_USER_META = '/^(?:nickname|first_name|last_name|description|rich_editing|syntax_highlighting|comment_shortcuts|admin_color|use_ssl|show_admin_bar_front|locale|dismissed_wp_pointers|session_tokens|community-events-location|infinite_scrolling|last_update|paying_customer|wc_last_active|(?:billing|shipping)_(?:first_name|last_name|company|address_1|address_2|city|postcode|country|state|phone|email|method)|_?wc_\w+|_woocommerce_\w+|_?(?:order_count|money_spent|last_order))$/D';

	/** Columns by which a table of an extension may hold a person. */
	const PERSON_COLUMN = '/(?:user|customer|client|klient|order|zamow|mail|phone|telefon|name|nazw|imie|address|adres|odbiorc|recipient|nip|pesel|(?:^|_)ip(?:_|$))/i';

	/**
	 * Wypisuje raport o danych jednej osoby: same liczby, bez wartości.
	 *
	 * Adres e-mail podaj na standardowym wejściu, w pierwszym wierszu. W drugim wierszu możesz podać
	 * numer konta (ID użytkownika), jeśli sprawdziłeś, że konto należy do tej osoby.
	 *
	 * ## OPTIONS
	 *
	 * --shop-id=<uuid>
	 * : Losowy identyfikator sklepu z pliku reguł Stonekeep.
	 *
	 * [--request-ref=<uuid>]
	 * : Losowy identyfikator wniosku.
	 *
	 * [--claims-months=<liczba>]
	 * : Okres na reklamacje i zwroty w miesiącach, ustalony przez sklep.
	 *
	 * W sieci WordPress wskaż witrynę globalną opcją --url i zrób osobny raport dla każdej z nich.
	 *
	 * ## EXAMPLES
	 *
	 *     wp stonekeep raport --shop-id=<uuid> --request-ref=<uuid> --claims-months=24 > raport.json
	 *
	 * @param array $args       Positional arguments, unused.
	 * @param array $assoc_args Options.
	 */
	public function raport( $args, $assoc_args ) {
		global $wpdb;

		// Taken before counting, so the report never looks newer than its numbers.
		$created_at = gmdate( 'Y-m-d\TH:i:s\Z' );

		if ( ! class_exists( 'WooCommerce' ) || ! function_exists( 'wc_get_orders' ) ) {
			WP_CLI::error( 'WooCommerce nie jest włączony.' );
		}
		$shop_id     = self::uuid_option( $assoc_args, 'shop-id' );
		$request_ref = self::uuid_option( $assoc_args, 'request-ref' );
		if ( null === $shop_id ) {
			WP_CLI::error( 'Podaj --shop-id.' );
		}
		$months = null;
		if ( isset( $assoc_args['claims-months'] ) ) {
			$months = filter_var( $assoc_args['claims-months'], FILTER_VALIDATE_INT, array( 'options' => array( 'min_range' => 1, 'max_range' => 240 ) ) );
			if ( false === $months ) {
				WP_CLI::error( 'Nieprawidłowa wartość --claims-months (1-240).' );
			}
		}

		// Read from standard input: arguments stay in the shell history and the process list.
		$email   = strtolower( trim( (string) fgets( STDIN ) ) );
		$user_in = trim( (string) fgets( STDIN ) );
		if ( ! is_email( $email ) ) {
			WP_CLI::error( 'W pierwszym wierszu wejścia podaj poprawny adres e-mail.' );
		}
		$user_id = 0;
		if ( '' !== $user_in ) {
			$user_id = ctype_digit( $user_in ) ? (int) $user_in : 0;
			// Zero would match every guest order in the shop.
			if ( $user_id < 1 || false === get_userdata( $user_id ) ) {
				WP_CLI::error( 'Nie ma konta o podanym numerze.' );
			}
		}

		if ( is_multisite() ) {
			WP_CLI::warning( 'To jest sieć WordPress. Raport obejmuje jedną witrynę: ' . home_url() . '. Inną wskaż opcją --url.' );
		}

		// Older WooCommerce may copy order data between storages when an order is only read.
		add_filter( 'woocommerce_hpos_enable_sync_on_read', '__return_false', PHP_INT_MAX );
		// A failing query would be printed or logged together with the address.
		$wpdb->suppress_errors( true );

		$storage = self::storage();
		$found   = 'unknown' === $storage['mode'] ? array( 'problem' => 'not_available' ) : self::orders( $email, $user_id, $months );

		WP_CLI::line(
			wp_json_encode(
				self::build( $created_at, $shop_id, $request_ref, $email, $user_id, $storage, $found ),
				JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES
			)
		);
	}

	/**
	 * Puts the report together. Field names follow packages/core/src/shop/woo-report-schema.ts.
	 */
	private static function build( $created_at, $shop_id, $request_ref, $email, $user_id, $storage, $found ) {
		global $wpdb;

		$has_account = $user_id > 0;
		$measured    = ! isset( $found['problem'] );
		$shared      = $measured ? $found['shared'] : 'not_checked';
		$other_email = $measured && $has_account ? $found['other_emails'] : null;

		// Limits of everything found by e-mail or through the orders.
		$by_email = array();
		if ( true === $other_email ) {
			$by_email[] = 'old_email_possible';
		}
		if ( 'possible' === $shared ) {
			$by_email[] = 'shared_email_possible';
		}

		$match     = $has_account ? 'account_id_or_email' : 'email';
		$no_person = array( 'account_not_confirmed' );
		$p         = $wpdb->prefix;

		$groups = array();

		// Without a confirmed account the report still says that one with this address exists.
		$groups[] = $has_account
			? self::group( 'account', 1, 'account_id' )
			: self::group( 'account', false === get_user_by( 'email', $email ) ? 0 : 1, 'email', $no_person );

		if ( $measured ) {
			$groups[] = self::group( 'orders', $found['total'], $match, $by_email );
			$groups[] = self::group( 'refunds', $found['refunds'], 'parent_order', $by_email );
			$groups[] = self::group( 'shipping', $found['shipping'], 'parent_order', $by_email );
			$groups[] = self::group( 'notes', self::notes( $found['ids'] ), 'parent_order', array_merge( $by_email, array( 'note_text_not_read' ) ) );
		} else {
			$groups[] = self::group( 'orders', null, 'none', array( $found['problem'] ) );
			$groups[] = self::group( 'refunds', null, 'none', array( $found['problem'] ) );
			$groups[] = self::group( 'shipping', null, 'none', array( $found['problem'] ) );
			$groups[] = self::group( 'notes', null, 'none', array( $found['problem'] ) );
		}

		$groups[] = $has_account
			? self::group(
				'tokens',
				self::number( $wpdb->prepare( "SELECT COUNT(*) FROM {$p}woocommerce_payment_tokens WHERE user_id = %d", $user_id ) ),
				'account_id',
				array( 'tokens_at_provider_not_checked' )
			)
			: self::group( 'tokens', null, 'none', $no_person );

		// Rows of other accounts with the same address are left out, as with orders.
		$groups[] = self::group(
			'downloads',
			self::number(
				$has_account
					? $wpdb->prepare( "SELECT COUNT(*) FROM {$p}woocommerce_downloadable_product_permissions WHERE user_id = %d OR ( user_email = %s AND ( user_id IS NULL OR user_id = 0 ) )", $user_id, $email )
					: $wpdb->prepare( "SELECT COUNT(*) FROM {$p}woocommerce_downloadable_product_permissions WHERE user_email = %s AND ( user_id IS NULL OR user_id = 0 )", $email )
			),
			$match,
			array_merge( $by_email, array( 'download_log_not_counted' ) )
		);

		$groups[] = $has_account
			? self::group(
				'sessions',
				self::number( $wpdb->prepare( "SELECT COUNT(*) FROM {$p}woocommerce_sessions WHERE session_key = %s AND session_expiry > %d", (string) $user_id, time() ) ),
				'account_id',
				array( 'guest_sessions_not_attributable' )
			)
			: self::group( 'sessions', null, 'none', array( 'account_not_confirmed', 'guest_sessions_not_attributable' ) );

		$groups[] = self::group(
			'analytics',
			self::number(
				$has_account
					? $wpdb->prepare( "SELECT COUNT(*) FROM {$p}wc_customer_lookup WHERE user_id = %d OR ( user_id IS NULL AND email = %s )", $user_id, $email )
					: $wpdb->prepare( "SELECT COUNT(*) FROM {$p}wc_customer_lookup WHERE user_id IS NULL AND email = %s", $email )
			),
			$match,
			array_merge( $by_email, array( 'analytics_may_lag' ) )
		);

		$groups[] = self::group( 'unknown_extension', null, 'none', array( 'extension_data_not_countable' ) );

		$limits = array(
			'unregistered_statuses_not_checked',
			'stock_notifications_not_counted',
			'shopper_lists_not_counted',
			'coupon_usage_not_counted',
			'reviews_not_counted',
			'logs_not_checked',
			'backups_not_checked',
			'recipients_not_checked',
		);
		if ( is_multisite() ) {
			$limits[] = 'other_sites_not_checked';
		}
		if ( in_array( $storage['secondCopy'], array( 'may_differ', 'unknown' ), true ) ) {
			$limits[] = 'second_copy_not_checked';
		}
		if ( self::has_anonymised_orders() ) {
			$limits[] = 'anonymised_orders_not_attributable';
		}

		return array(
			'kind'         => 'stonekeep-woo-report',
			'version'      => 1,
			'read_only'    => true,
			'reportId'     => self::random_uuid(),
			'shopId'       => $shop_id,
			'requestRef'   => $request_ref,
			'createdAt'    => $created_at,
			'versions'     => array(
				'plugin'      => self::VERSION,
				'woocommerce' => self::plain_version( WC()->version ),
				'wordpress'   => self::plain_version( $GLOBALS['wp_version'] ),
			),
			'multisite'    => is_multisite(),
			'storage'      => $storage,
			'person'       => array(
				'basis'                => $has_account ? 'account_confirmed' : 'email_only',
				'sharedEmail'          => $shared,
				'otherEmailsOnAccount' => $other_email,
			),
			'groups'       => $groups,
			'orderLinks'   => $measured ? array(
				'account'               => $has_account ? $found['account'] : null,
				'guestWithEmail'        => $found['guest'],
				'otherAccountWithEmail' => $found['other_account'],
			) : null,
			'statuses'     => $measured ? array(
				'open'         => $found['open'],
				'closed'       => $found['closed'],
				'draft'        => $found['draft'],
				'other'        => $found['other'],
				'trashed'      => $found['trashed'],
				'claimsPeriod' => null === $found['months'] ? null : array(
					'months' => $found['months'],
					'count'  => $found['in_claims'],
				),
			) : null,
			'unrecognised' => self::unrecognised( $user_id, $measured ? $found['meta'] : array() ),
			'limits'       => $limits,
		);
	}

	/** One group. A missing number always comes with a reason. */
	private static function group( $id, $count, $matched_by, $limits = array() ) {
		if ( null === $count && 'none' !== $matched_by ) {
			$matched_by = 'none';
			$limits[]   = 'query_failed';
		}
		return array(
			'id'                     => $id,
			'count'                  => $count,
			'measured'               => null !== $count,
			'matchedBy'              => $matched_by,
			'containsThirdPartyRisk' => 0 !== $count && in_array( $id, array( 'refunds', 'shipping', 'notes', 'unknown_extension' ), true ),
			'limits'                 => $limits,
		);
	}

	/** Finds the person's orders through the WooCommerce API, so the storage in use does not matter. */
	private static function orders( $email, $user_id, $months ) {
		$query = array(
			'type'   => 'shop_order',
			// The trash is not in the default list.
			'status' => array_merge( array_keys( wc_get_order_statuses() ), array( 'trash' ) ),
			'return' => 'ids',
			'limit'  => self::MAX_ORDERS + 1,
		);
		$ids   = self::order_ids( array_merge( $query, array( 'customer' => array( $email ) ) ) );
		if ( $user_id > 0 ) {
			$of_account = self::order_ids( array_merge( $query, array( 'customer_id' => $user_id ) ) );
			$ids        = null === $ids || null === $of_account ? null : array_merge( $ids, $of_account );
		}
		if ( null === $ids ) {
			return array( 'problem' => 'query_failed' );
		}
		$ids = array_values( array_unique( array_map( 'intval', $ids ) ) );
		if ( count( $ids ) > self::MAX_ORDERS ) {
			return array( 'problem' => 'too_many_records' );
		}

		$r     = array(
			'ids'           => array(),
			'total'         => 0,
			'account'       => 0,
			'guest'         => 0,
			'other_account' => 0,
			'refunds'       => 0,
			'shipping'      => 0,
			'open'          => 0,
			'closed'        => 0,
			'draft'         => 0,
			'other'         => 0,
			'trashed'       => 0,
			'months'        => $months,
			'in_claims'     => 0,
			'other_emails'  => false,
			'shared'        => 'no_signal',
			'meta'          => array(),
		);
		$names = array();
		$since = null === $months ? null : strtotime( '-' . $months . ' months' );

		if ( $user_id > 0 ) {
			$user              = get_userdata( $user_id );
			$billing           = strtolower( trim( (string) get_user_meta( $user_id, 'billing_email', true ) ) );
			$r['other_emails'] = strtolower( $user->user_email ) !== $email || ( '' !== $billing && $billing !== $email );
		}

		foreach ( $ids as $id ) {
			$before = self::database_errors();
			$order  = wc_get_order( $id );
			// Addresses and details are read by separate queries; any of them may fail.
			if ( ! $order instanceof WC_Order || self::database_errors() > $before ) {
				return array( 'problem' => 'query_failed' );
			}
			$owner = (int) $order->get_customer_id();
			if ( 0 !== $owner && $owner !== $user_id ) {
				// Somebody else's account with the same address: counted, never included.
				++$r['other_account'];
				continue;
			}
			++$r['total'];
			$r['ids'][] = $id;
			++$r[ 0 === $owner ? 'guest' : 'account' ];
			if ( strtolower( $order->get_billing_email() ) !== $email ) {
				$r['other_emails'] = true;
			}
			// Names only. WooCommerce leaves its own fields out of this list, so these are of extensions.
			foreach ( $order->get_meta_data() as $meta ) {
				$r['meta'][ (string) $meta->key ] = true;
			}
			$name = strtolower( trim( $order->get_billing_first_name() . ' ' . $order->get_billing_last_name() ) );
			if ( '' !== $name ) {
				$names[ $name ] = true;
			}

			// Not get_refunds(): after a failed query it returns, and caches, an empty list.
			$refunds = self::order_ids(
				array(
					'type'   => 'shop_order_refund',
					'status' => $query['status'],
					'parent' => $id,
					'return' => 'ids',
					'limit'  => -1,
				)
			);
			if ( null === $refunds ) {
				$r['refunds'] = null;
			} elseif ( null !== $r['refunds'] ) {
				$r['refunds'] += count( $refunds );
			}
			$delivery      = $order->get_shipping_first_name() . $order->get_shipping_last_name() . $order->get_shipping_company()
				. $order->get_shipping_address_1() . $order->get_shipping_address_2() . $order->get_shipping_city() . $order->get_shipping_postcode();
			if ( '' !== trim( $delivery ) ) {
				++$r['shipping'];
			}

			$status = $order->get_status();
			if ( in_array( $status, array( 'pending', 'processing', 'on-hold' ), true ) ) {
				++$r['open'];
			} elseif ( in_array( $status, array( 'completed', 'cancelled', 'refunded', 'failed' ), true ) ) {
				++$r['closed'];
				$date = $order->get_date_completed() ? $order->get_date_completed() : $order->get_date_created();
				// Without a date the order may still be in the period.
				if ( null !== $since && ( ! $date || $date->getTimestamp() >= $since ) ) {
					++$r['in_claims'];
				}
			} elseif ( 'checkout-draft' === $status ) {
				++$r['draft'];
			} elseif ( 'trash' === $status ) {
				++$r['trashed'];
			} else {
				++$r['other'];
			}
		}

		if ( $r['other_account'] > 0 || count( $names ) > 1 ) {
			$r['shared'] = 'possible';
		}
		return $r;
	}

	/** Order numbers, or null when the query failed: WooCommerce returns an empty list in that case too. */
	private static function order_ids( $query ) {
		global $wpdb;
		$ids = wc_get_orders( $query );
		return is_array( $ids ) && '' === $wpdb->last_error ? $ids : null;
	}

	/** How many queries have failed so far. WordPress keeps this list also when errors are not shown. */
	private static function database_errors() {
		return isset( $GLOBALS['EZSQL_ERROR'] ) && is_array( $GLOBALS['EZSQL_ERROR'] ) ? count( $GLOBALS['EZSQL_ERROR'] ) : 0;
	}

	/** Which order storage is read, and whether a second copy may hold something else. */
	private static function storage() {
		global $wpdb;
		$unknown = array(
			'mode'              => 'unknown',
			'authoritative'     => null,
			'secondCopy'        => 'unknown',
			'ordersPendingSync' => null,
		);
		$util    = \Automattic\WooCommerce\Utilities\OrderUtil::class;
		if ( ! class_exists( $util ) || ! method_exists( $util, 'custom_orders_table_usage_is_enabled' ) || ! method_exists( $util, 'is_custom_order_tables_in_sync' ) ) {
			return $unknown;
		}
		if ( method_exists( $util, 'unknown_orders_data_store_in_use' ) && $util::unknown_orders_data_store_in_use() ) {
			return $unknown;
		}
		$main = $util::custom_orders_table_usage_is_enabled() ? 'hpos' : 'legacy';

		if ( 'yes' === get_option( 'woocommerce_custom_orders_table_data_sync_enabled' ) ) {
			$before  = self::database_errors();
			$in_sync = $util::is_custom_order_tables_in_sync();
			// A failed count looks like "nothing waiting", and a later query hides its error.
			$failed  = self::database_errors() > $before;
			$in_sync = $in_sync && ! $failed;
			return array(
				'mode'              => $in_sync ? 'both_in_sync' : $main,
				'authoritative'     => $main,
				'secondCopy'        => $in_sync ? 'in_sync' : ( $failed ? 'unknown' : 'may_differ' ),
				'ordersPendingSync' => $in_sync ? 0 : null,
			);
		}

		if ( 'hpos' === $main ) {
			// A placeholder only reserves an order number, unless old order data still hangs on it.
			$left = self::number(
				"SELECT COUNT(*) FROM ( SELECT p.ID FROM {$wpdb->posts} p WHERE p.post_type IN ( 'shop_order', 'shop_order_refund' )
					OR ( p.post_type = 'shop_order_placehold' AND EXISTS ( SELECT 1 FROM {$wpdb->postmeta} m WHERE m.post_id = p.ID ) ) LIMIT 1 ) x"
			);
		} else {
			$table = $wpdb->prefix . 'wc_orders';
			$there = $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) );
			if ( '' !== $wpdb->last_error ) {
				// Checked before the next query, which would clear it.
				$left = null;
			} elseif ( null === $there ) {
				$left = 0;
			} else {
				$left = self::number( "SELECT COUNT(*) FROM ( SELECT id FROM {$table} LIMIT 1 ) x" );
			}
		}
		return array(
			'mode'              => $main,
			'authoritative'     => $main,
			'secondCopy'        => null === $left ? 'unknown' : ( 0 === $left ? 'absent' : 'may_differ' ),
			'ordersPendingSync' => null,
		);
	}

	/** Counts notes in the database: the WooCommerce function would load their text. */
	private static function notes( $ids ) {
		global $wpdb;
		if ( array() === $ids ) {
			return 0;
		}
		$list = implode( ',', array_map( 'intval', $ids ) );
		return self::number( "SELECT COUNT(*) FROM {$wpdb->comments} WHERE comment_type = 'order_note' AND comment_post_ID IN ( {$list} )" );
	}

	/** Result of a COUNT query, or null when it failed. Null is never turned into zero. */
	private static function number( $sql ) {
		global $wpdb;
		$value = $wpdb->get_var( $sql );
		return null === $value || '' !== $wpdb->last_error ? null : (int) $value;
	}

	/** Shop-wide, not about the person: such orders can no longer be tied to anybody. */
	private static function has_anonymised_orders() {
		$ids = self::order_ids(
			array(
				'type'       => 'shop_order',
				'anonymized' => true,
				'return'     => 'ids',
				'limit'      => 1,
			)
		);
		return array() !== $ids;
	}

	/**
	 * Tables with the prefix of this site that neither WordPress nor WooCommerce made and that have
	 * columns which may hold a person. Names only: nobody here knows what the rows mean.
	 */
	private static function extension_tables() {
		global $wpdb;
		$known = array_merge( $wpdb->tables( 'all', true ), WC_Install::get_tables() );
		$out   = array();
		foreach ( (array) $wpdb->get_col( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $wpdb->prefix ) . '%' ) ) as $table ) {
			$name = substr( $table, strlen( $wpdb->prefix ) );
			if ( in_array( $table, $known, true ) || 0 === strpos( $name, 'actionscheduler_' ) ) {
				continue;
			}
			$columns = (array) $wpdb->get_col( 'SHOW COLUMNS FROM `' . str_replace( '`', '``', $table ) . '`' );
			if ( array() === $columns || array() !== preg_grep( self::PERSON_COLUMN, $columns ) ) {
				$out[] = $name;
			}
		}
		return $out;
	}

	/** Fields of the account that some extension added. */
	private static function account_fields( $user_id ) {
		global $wpdb;
		$out = array();
		foreach ( $user_id > 0 ? array_keys( (array) get_user_meta( $user_id ) ) : array() as $key ) {
			if ( ! preg_match( self::KNOWN_USER_META, (string) $key ) && 0 !== strpos( (string) $key, $wpdb->base_prefix ) ) {
				$out[] = (string) $key;
			}
		}
		return $out;
	}

	/** What WordPress and WooCommerce did not add: privacy tools, order types, fields, tables. */
	private static function unrecognised( $user_id, $order_meta ) {
		$omitted   = 0;
		$exporters = apply_filters( 'wp_privacy_personal_data_exporters', array() );
		$erasers   = apply_filters( 'wp_privacy_personal_data_erasers', array() );
		return array(
			'exporters'    => self::names( is_array( $exporters ) ? array_keys( $exporters ) : array(), self::KNOWN_EXPORTERS, $omitted ),
			'erasers'      => self::names( is_array( $erasers ) ? array_keys( $erasers ) : array(), self::KNOWN_ERASERS, $omitted ),
			'orderTypes'   => self::names( wc_get_order_types(), array( 'shop_order', 'shop_order_refund', 'shop_order_placehold' ), $omitted ),
			'fields'       => self::names( array_merge( array_keys( $order_meta ), self::account_fields( $user_id ) ), array(), $omitted ),
			'tables'       => self::names( self::extension_tables(), array(), $omitted ),
			'omittedNames' => $omitted,
		);
	}

	private static function names( $all, $known, &$omitted ) {
		$out = array();
		foreach ( array_diff( array_map( 'strval', $all ), $known ) as $name ) {
			if ( count( $out ) < 200 && preg_match( '/^(?!(?:.*\d){6})[a-z0-9_][a-z0-9._-]{0,79}$/iD', $name ) ) {
				$out[] = $name;
			} else {
				++$omitted;
			}
		}
		return array_values( array_unique( $out ) );
	}

	private static function uuid_option( $assoc_args, $name ) {
		if ( ! isset( $assoc_args[ $name ] ) ) {
			return null;
		}
		$value = strtolower( (string) $assoc_args[ $name ] );
		if ( ! preg_match( '/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/D', $value ) ) {
			WP_CLI::error( 'Nieprawidłowy identyfikator w --' . $name . ' (potrzebny losowy UUID w wersji 4).' );
		}
		return $value;
	}

	private static function random_uuid() {
		$b    = random_bytes( 16 );
		$b[6] = chr( ( ord( $b[6] ) & 0x0f ) | 0x40 );
		$b[8] = chr( ( ord( $b[8] ) & 0x3f ) | 0x80 );
		return vsprintf( '%s%s-%s-%s-%s-%s%s%s', str_split( bin2hex( $b ), 4 ) );
	}

	/** Cuts suffixes such as "-alpha-12345", which differ between builds. */
	private static function plain_version( $version ) {
		return preg_match( '/^\d{1,3}(\.\d{1,3}){1,3}/', (string) $version, $m ) ? $m[0] : '0.0';
	}
}

WP_CLI::add_command( 'stonekeep', 'Stonekeep_Report_Command' );

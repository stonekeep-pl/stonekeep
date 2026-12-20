=== Stonekeep Report for WooCommerce ===
Contributors: stonekeep
Tags: woocommerce, rodo, gdpr, privacy, wp-cli
Requires at least: 6.5
Requires PHP: 7.4
Stable tag: 0.2.0
License: Apache-2.0
License URI: https://www.apache.org/licenses/LICENSE-2.0

Jedna komenda WP-CLI, która liczy dane jednej osoby w sklepie i wypisuje raport bez wartości.

== Description ==

Sprawdzone na lokalnym sklepie ze zmyślonymi klientami (WooCommerce 11.3.2, WordPress 7.2, PHP 8.3.37, MariaDB 11.4.14). NIEPRZETESTOWANE na żywym sklepie. Najpierw sprawdź ją na kopii sklepu (staging).

Co robi:

* dodaje komendę `wp stonekeep raport`,
* liczy konto, zamówienia, zwroty, dostawy, notatki, zapisane płatności, pliki do pobrania, sesje i wpisy analityki,
* wypisuje nazwy narzędzi prywatności, pól i tabel dodanych przez inne wtyczki.

Czego nie robi:

* nie zmienia danych, ustawień ani plików,
* nie uruchamia eksportu ani usuwania danych,
* nie dodaje strony w panelu, adresu w sieci ani zadania w tle,
* niczego nie wysyła.

W raporcie nie ma adresu e-mail, nazwiska, numerów ani dat zamówień. Raport powiązany z wnioskiem nadal dotyczy konkretnej osoby, więc przechowuj go razem ze sprawą.

== Installation ==

Pełna instrukcja, lista kontrolna dla kopii sklepu i opis usunięcia: packages/docs/woocommerce.md w repozytorium Stonekeep.

== Uninstall ==

Wtyczka niczego nie zapisuje, więc po jej usunięciu w WordPressie nic nie zostaje. Pliki z raportami usuń osobno.

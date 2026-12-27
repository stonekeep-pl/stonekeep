<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        DB::statement("ALTER TABLE klienci ADD COLUMN numer_dowodu VARCHAR(9) NULL COMMENT 'seria i numer dowodu osobistego'");

        DB::statement('CREATE TABLE newsletter (id BIGINT PRIMARY KEY, email VARCHAR(255) NOT NULL, ip_zapisu VARCHAR(45))');

        DB::unprepared(<<<'SQL'
            CREATE TABLE reklamacje (
                id BIGINT PRIMARY KEY,
                zamowienie_id BIGINT NOT NULL REFERENCES zamowienia (id),
                opis_wady TEXT,
                numer_rachunku_zwrotu VARCHAR(34)
            );
            CREATE INDEX reklamacje_zamowienie ON reklamacje (zamowienie_id);
        SQL);

        DB::table('newsletter')->insert(['id' => 1, 'email' => 'jan.testowy@example.com']);
    }

    public function down(): void
    {
        DB::statement('DROP TABLE reklamacje');
        DB::statement('DROP TABLE newsletter');
        DB::statement('ALTER TABLE klienci DROP COLUMN numer_dowodu');
    }
};

<?php

use App\Database\DodajeStemple;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    use DodajeStemple;

    public function up(): void
    {
        Schema::create('punkty_odbioru', function (Blueprint $table) {
            $table->id();
            $table->string('nazwa');
            $table->adresPolski('adres');
            $this->stemple($table);
        });

        Schema::create(config('sklep.prefiks') . 'logi', function (Blueprint $table) {
            $table->id();
            $table->string('email_logujacego');
        });

        Schema::table('zamowienia', function (Blueprint $table) {
            foreach (['karta_numer', 'karta_wlasciciel'] as $kolumna) {
                $table->string($kolumna)->nullable();
            }
        });

        $tabela = env('TABELA_OPIEKUNOW');
        DB::statement("ALTER TABLE {$tabela} ADD pesel_opiekuna CHAR(11)");

        if (config('sklep.rodo.bez_daty_urodzenia')) {
            Schema::table('klienci', function (Blueprint $table) {
                $table->dropColumn('data_urodzenia');
            });
        }
    }
};

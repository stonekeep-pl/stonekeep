<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    private const POZYCJE = 'pozycje_zamowienia';

    public function up(): void
    {
        Schema::create('zamowienia', function (Blueprint $table) {
            $table->id();
            $table->foreignId('klient_id')->constrained('klienci');
            $table->string('numer', 30)->unique();
            $table->enum('status', ['nowe', 'oplacone', 'wyslane', 'zwrot']);
            $table->decimal('kwota', 10, 2);
            $table->text('uwagi_klienta')->nullable();
            $table->unsignedBigInteger('adres_dostawy_id');
            $table->foreign('adres_dostawy_id')
                ->references('id')
                ->on('adresy');
            $table->ipAddress('ip_zamowienia')->nullable();
            $table->timestamps();
        });

        $pozycje = self::POZYCJE;
        Schema::create($pozycje, function (Blueprint $t) {
            $t->id();
            $t->foreignId('zamowienie_id')->constrained('zamowienia')->cascadeOnDelete();
            $t->foreignId('produkt_id')->constrained('produkty');
            $t->unsignedSmallInteger('ilosc');
            $t->decimal('cena', 10, 2);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists(self::POZYCJE);
        Schema::dropIfExists('zamowienia');
    }
};

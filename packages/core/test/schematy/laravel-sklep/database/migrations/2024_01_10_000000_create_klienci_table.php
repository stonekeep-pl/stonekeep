<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('klienci', function (Blueprint $table) {
            $table->id();
            $table->string('imie', 80);
            $table->string('nazwisko', 120);
            $table->string('email')->unique();
            $table->string('telefon', 20)->nullable();
            $table->char('pesel', 11)->nullable()->comment('PESEL, tylko przy sprzedaży na raty');
            $table->string('nip', 10)->nullable();
            $table->date('data_urodzenia')->nullable();
            $table->string('haslo');
            $table->rememberToken();
            $table->timestamps();
            $table->softDeletes();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('klienci');
    }
};

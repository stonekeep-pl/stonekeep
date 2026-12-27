<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::rename('adresy', 'adresy_dostawy');

        Schema::table('adresy_dostawy', function (Blueprint $table) {
            $table->string('telefon_kontaktowy', 20)->nullable();
            $table->dropTimestamps();
        });
    }

    public function down(): void
    {
        Schema::table('adresy_dostawy', function (Blueprint $table) {
            $table->dropColumn('telefon_kontaktowy');
            $table->timestamps();
        });
        Schema::rename('adresy_dostawy', 'adresy');
    }
};

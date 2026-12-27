<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('kategorie', function (Blueprint $table) {
            $table->id();
            $table->string('nazwa');
            $table->unsignedBigInteger('kategoria_nadrzedna_id')->nullable();
            $table->foreign('kategoria_nadrzedna_id')->references('id')->on('kategorie');
        });

        Schema::create('produkty', function (Blueprint $table) {
            $table->id();
            $table->foreignId('kategoria_id')->constrained('kategorie');
            $table->string('nazwa');
            $table->string('sku', 40)->unique();
            $table->decimal('cena', 10, 2);
            $table->unsignedInteger('stan_magazynowy')->default(0);
            $table->text('opis')->nullable();
            $table->json('parametry')->nullable();
            $table->timestamps();
            $table->index(['kategoria_id', 'nazwa']);
        });

        Schema::create('newsletter_stary', function (Blueprint $table) {
            $table->id();
            $table->string('email');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('newsletter_stary');
        Schema::dropIfExists('produkty');
        Schema::dropIfExists('kategorie');
    }
};

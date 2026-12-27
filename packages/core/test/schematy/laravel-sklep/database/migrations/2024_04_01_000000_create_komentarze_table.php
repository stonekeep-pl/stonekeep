<?php

use App\Models\Klient;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('komentarze', function (Blueprint $table) {
            $table->uuid('id')->primary();
            $table->morphs('autor');
            $table->foreignIdFor(Klient::class, 'moderator_id')->nullable();
            $table->text('tresc');
            $table->timestampsTz();
        });
    }
};

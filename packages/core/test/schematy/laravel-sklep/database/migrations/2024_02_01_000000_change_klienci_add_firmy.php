<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('firmy', function (Blueprint $table) {
            $table->id();
            $table->foreignId('klient_id')->constrained('klienci');
            $table->string('nazwa');
            $table->string('nip', 10);
            $table->string('regon', 14)->nullable();
        });

        Schema::table('klienci', function (Blueprint $table) {
            $table->text('alergie')
                ->nullable()
                ->comment('alergie pokarmowe, do zamówień z cateringu');
            $table->boolean('zgoda_marketing')->default(false);
            $table->renameColumn('telefon', 'telefon_komorkowy');
            $table->dropColumn('nip');
            $table->string('email', 190)->change();
        });

        if (Schema::hasTable('newsletter_stary')) {
            Schema::drop('newsletter_stary');
        }
    }

    public function down(): void
    {
        Schema::table('klienci', function (Blueprint $table) {
            $table->string('nip', 10)->nullable();
            $table->renameColumn('telefon_komorkowy', 'telefon');
            $table->dropColumn(['alergie', 'zgoda_marketing']);
        });
        Schema::dropIfExists('firmy');
    }
};

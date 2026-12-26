<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

class CreateAdresyTable extends Migration
{
    public function up()
    {
        Schema::create('adresy', function (Blueprint $table) {
            $table->bigIncrements('id');
            $table->foreignId('klient_id')->constrained('klienci')->cascadeOnDelete();
            $table->string('ulica');
            $table->string('nr_domu', 10);
            $table->string('nr_lokalu', 10)->nullable();
            $table->string('kod_pocztowy', 6);
            $table->string('miejscowosc');
            $table->char('kraj', 2)->default('PL');
            $table->timestamps();
        });
    }

    public function down()
    {
        Schema::drop('adresy');
    }
}

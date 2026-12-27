<?php

namespace App\Console;

// Schema::create('falszywa_z_komentarza', function ($table) { $table->string('pesel'); });
class Pomoc
{
    /* Schema::table('klienci', function ($table) { $table->dropColumn('email'); }); */
    public function tekst(): string
    {
        return "Nowa tabela: Schema::create('falszywa_z_tekstu', function (\$table) { \$table->string('pesel'); });";
    }
}

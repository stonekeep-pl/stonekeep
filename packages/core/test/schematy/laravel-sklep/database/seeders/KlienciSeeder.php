<?php

namespace Database\Seeders;

use Illuminate\Support\Facades\DB;

class KlienciSeeder
{
    public function run(): void
    {
        DB::table('klienci')->insert([
            'imie' => 'Jan',
            'nazwisko' => 'Testowy',
            'email' => 'jan.testowy@example.com',
            'kolumna_tylko_w_seederze' => 'x',
        ]);
    }
}

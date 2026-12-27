<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Klient extends Model
{
    protected $table = 'klienci';

    protected $fillable = ['imie', 'nazwisko', 'email', 'wymyslone_pole_modelu'];

    protected $hidden = ['haslo', 'pesel'];
}

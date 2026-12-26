<?php

declare(strict_types=1);

namespace App\Entity\Order;

use App\Entity\Customer\Klient;
use App\Model\Znaczniki;

class Reklamacja extends Znaczniki
{
    private ?Klient $klient = null;
    private string $opis = '';
    private ?string $numerRachunkuDoZwrotu = null;
    private ?string $telefonKontaktowy = null;
}

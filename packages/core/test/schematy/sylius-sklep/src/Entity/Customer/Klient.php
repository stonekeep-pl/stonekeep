<?php

declare(strict_types=1);

namespace App\Entity\Customer;

use Sylius\Component\Core\Model\Customer as BaseCustomer;

class Klient extends BaseCustomer
{
    private ?string $pesel = null;
    private ?string $nip = null;
    private ?string $numerKartyStalegoKlienta = null;
    private ?FakturaDane $daneDoFaktury = null;
    private ?string $poleBezMapowania = null;
}

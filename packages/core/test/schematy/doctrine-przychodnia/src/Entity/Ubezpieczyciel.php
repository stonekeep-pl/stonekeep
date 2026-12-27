<?php

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
class Ubezpieczyciel
{
    #[ORM\Id, ORM\GeneratedValue, ORM\Column]
    private ?int $id = null;

    #[ORM\Column(length: 200)]
    private string $nazwa;

    #[ORM\Column(length: 10)]
    private string $nip;

    #[ORM\Embedded(class: \Money\Money::class, columnPrefix: 'skladka_')]
    private \Money\Money $skladka;
}

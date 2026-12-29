<?php

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
class Gabinet
{
    #[ORM\Id, ORM\GeneratedValue, ORM\Column]
    private ?int $id = null;

    #[ORM\Column(length: 10)]
    private string $numer;

    #[ORM\Column(type: 'smallint')]
    private int $pietro = 0;

    #[ORM\Column(length: 60)]
    private string $nazwa;

    // #[ORM\Column(length: 11)]
    private ?string $peselSprzataczki = null;
}

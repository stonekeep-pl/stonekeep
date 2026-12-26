<?php

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity]
#[ORM\Table(name: 'lek')]
class Lek
{
    #[ORM\Id, ORM\GeneratedValue, ORM\Column]
    private ?int $id = null;

    #[ORM\Column(length: 200)]
    private string $nazwaHandlowa;

    #[ORM\Column(length: 200)]
    private string $substancjaCzynna;

    #[ORM\Column(length: 13, nullable: true)]
    private ?string $kodEan = null;
}

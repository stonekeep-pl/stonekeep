<?php

namespace App\Entity\Traits;

use Doctrine\ORM\Mapping as ORM;

trait ZnacznikiCzasu
{
    #[ORM\Column]
    private \DateTimeImmutable $utworzono;

    #[ORM\Column(nullable: true)]
    private ?\DateTimeImmutable $zmieniono = null;
}

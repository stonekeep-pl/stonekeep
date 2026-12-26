<?php

namespace App\Entity;

use Acme\DokumentyBundle\Entity\BaseDokument;
use Doctrine\ORM\Mapping as ORM;
use Gedmo\SoftDeleteable\Traits\SoftDeleteableEntity;

#[ORM\Entity]
class Recepta extends BaseDokument
{
    use SoftDeleteableEntity;

    #[ORM\Id, ORM\Column(type: 'uuid')]
    private string $id;

    #[ORM\Column(length: 44)]
    private string $kodRecepty;

    #[ORM\Column(length: 200)]
    private string $lek;

    #[ORM\Column(type: 'text')]
    private string $dawkowanie;

    #[ORM\ManyToOne]
    private Pacjent $pacjent;
}

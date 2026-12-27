<?php

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

#[ORM\Embeddable]
class Adres
{
    #[ORM\Column(length: 120)]
    private string $ulica = '';

    #[ORM\Column(length: 6)]
    private string $kodPocztowy = '';

    #[ORM\Column(length: 80)]
    private string $miejscowosc = '';
}

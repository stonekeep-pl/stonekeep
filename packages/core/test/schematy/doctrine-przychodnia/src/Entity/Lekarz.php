<?php

namespace App\Entity;

use Doctrine\ORM\Mapping as ORM;

/**
 * Lekarz przychodni.
 *
 * @ORM\Entity(repositoryClass="App\Repository\LekarzRepository")
 * @ORM\Table(name="lekarze", indexes={@ORM\Index(name="pwz_idx", columns={"nr_pwz"})})
 */
class Lekarz
{
    /**
     * @ORM\Id
     * @ORM\GeneratedValue
     * @ORM\Column(type="integer")
     */
    private $id;

    /**
     * @ORM\Column(type="string", length=80)
     */
    private $imie;

    /** @ORM\Column(type="string", length=120) */
    private $nazwisko;

    /**
     * Numer prawa wykonywania zawodu.
     *
     * @ORM\Column(name="nr_pwz", type="string", length=7, unique=true, options={"comment": "numer PWZ, 7 cyfr"})
     */
    private $numerPwz;

    /** @ORM\Column(type="string", length=60, nullable=true) */
    private $specjalizacja;

    /** @ORM\Column(type="string", length=20, nullable=true) */
    private $telefonSluzbowy;

    /* @ORM\Column(type="string") : an ordinary comment, which Doctrine does not read */
    private $kolumnaZeZwyklegoKomentarza;
}

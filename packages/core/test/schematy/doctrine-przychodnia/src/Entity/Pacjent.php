<?php

namespace App\Entity;

use App\Entity\Traits\ZnacznikiCzasu;
use App\Repository\PacjentRepository;
use Doctrine\Common\Collections\Collection;
use Doctrine\ORM\Mapping as ORM;

#[ORM\Entity(repositoryClass: PacjentRepository::class)]
#[ORM\Table(name: 'pacjenci')]
class Pacjent extends Osoba
{
    use ZnacznikiCzasu;

    #[ORM\Column(length: 11, unique: true, options: ['comment' => 'PESEL pacjenta, wymagany przez NFZ'])]
    private string $pesel;

    #[ORM\Column(length: 20, nullable: true)]
    private ?string $telefon = null;

    #[ORM\Column(length: 180, nullable: true)]
    private ?string $email = null;

    #[ORM\Column(length: 3, nullable: true)]
    private ?string $grupaKrwi = null;

    #[ORM\Embedded(class: Adres::class)]
    private Adres $adres;

    #[ORM\ManyToOne(targetEntity: Lekarz::class)]
    #[ORM\JoinColumn(name: 'lekarz_id', nullable: true)]
    private ?Lekarz $lekarzProwadzacy = null;

    #[ORM\OneToMany(mappedBy: 'pacjent', targetEntity: Wizyta::class)]
    private Collection $wizyty;

    /** Not stored: put together for the screen. */
    private ?string $pelneNazwiskoDoWydruku = null;
}

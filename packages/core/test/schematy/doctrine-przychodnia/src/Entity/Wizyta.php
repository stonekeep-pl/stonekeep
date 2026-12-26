<?php

namespace App\Entity;

use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\Mapping\Column;
use Doctrine\ORM\Mapping\Entity;
use Doctrine\ORM\Mapping\GeneratedValue;
use Doctrine\ORM\Mapping\Id;
use Doctrine\ORM\Mapping\ManyToOne;

#[Entity]
class Wizyta
{
    #[Id, GeneratedValue, Column]
    private ?int $id = null;

    #[Column(type: Types::DATETIME_IMMUTABLE)]
    private \DateTimeImmutable $termin;

    #[ManyToOne(inversedBy: 'wizyty')]
    private Pacjent $pacjent;

    #[ManyToOne]
    private Lekarz $lekarz;

    #[ManyToOne]
    private ?Gabinet $gabinet = null;

    #[Column(type: Types::TEXT, nullable: true, options: ['comment' => 'rozpoznanie: kod ICD-10 i opis'])]
    private ?string $rozpoznanie = null;

    #[Column(type: 'text', nullable: true)]
    private ?string $zalecenia = null;

    public function __construct(
        #[Column(length: 20)]
        private string $status = 'umowiona',
        private ?string $niezapisanaNotatka = null,
    ) {
    }
}

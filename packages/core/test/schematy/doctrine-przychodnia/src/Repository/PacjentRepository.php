<?php

namespace App\Repository;

use App\Entity\Pacjent;
use Doctrine\Bundle\DoctrineBundle\Repository\ServiceEntityRepository;

/**
 * The words of a mapping in a text are no mapping: @ORM\Column(name="falszywa_kolumna")
 */
class PacjentRepository extends ServiceEntityRepository
{
    public function poPeselu(string $pesel): ?Pacjent
    {
        return $this->createQueryBuilder('p')->andWhere('p.pesel = :pesel')->setParameter('pesel', $pesel)->getQuery()->getOneOrNullResult();
    }
}

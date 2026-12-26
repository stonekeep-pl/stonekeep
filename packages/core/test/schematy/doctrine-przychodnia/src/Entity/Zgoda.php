<?php

namespace App\Entity;

/** Mapped in config/doctrine/Zgoda.orm.xml. */
class Zgoda
{
    private ?int $id = null;
    private string $email;
    private \DateTimeImmutable $udzielono;
}

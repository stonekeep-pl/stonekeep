<?php

namespace App\Dto;

use Symfony\Component\Validator\Constraints as Assert;

final class PacjentDto
{
    #[Assert\NotBlank]
    #[Assert\Length(exactly: 11)]
    public string $pesel = '';

    #[Assert\CardScheme(schemes: ['VISA'])]
    public ?string $numerKartyKredytowej = null;
}

<?php

namespace App\Entity;

use Doctrine\ORM\Mapping\ClassMetadata;

class Skierowanie
{
    private ?int $id = null;
    private string $cel;

    public static function loadMetadata(ClassMetadata $metadata): void
    {
        $metadata->mapField(['id' => true, 'fieldName' => 'id', 'type' => 'integer']);
        $metadata->mapField(['fieldName' => 'cel', 'type' => 'text']);
    }
}

<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20240301090000 extends AbstractMigration
{
    public function up(Schema $schema): void
    {
        $this->abortIf(false, 'nothing');
        $this->addSql('ALTER TABLE pacjenci ADD grupa_krwi VARCHAR(3) DEFAULT NULL');
        $this->addSql('DROP TABLE stare_zgody');
        $this->addSql(<<<'SQL'
            CREATE TABLE zgody_marketingowe (
                id INT AUTO_INCREMENT NOT NULL,
                pacjent_id INT NOT NULL,
                email VARCHAR(180) NOT NULL,
                udzielono DATETIME NOT NULL,
                PRIMARY KEY(id)
            )
        SQL);
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE zgody_marketingowe');
        $this->addSql('ALTER TABLE pacjenci DROP grupa_krwi');
    }
}

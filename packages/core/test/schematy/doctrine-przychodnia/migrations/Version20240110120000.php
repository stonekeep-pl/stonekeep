<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20240110120000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Pierwsze tabele przychodni';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE TABLE pacjenci (id INT AUTO_INCREMENT NOT NULL, lekarz_id INT DEFAULT NULL, imie VARCHAR(80) NOT NULL, nazwisko VARCHAR(120) NOT NULL, data_urodzenia DATE DEFAULT NULL COMMENT \'(DC2Type:date_immutable)\', pesel VARCHAR(11) NOT NULL COMMENT \'PESEL pacjenta, wymagany przez NFZ\', telefon VARCHAR(20) DEFAULT NULL, email VARCHAR(180) DEFAULT NULL, adres_ulica VARCHAR(120) NOT NULL, adres_kod_pocztowy VARCHAR(6) NOT NULL, adres_miejscowosc VARCHAR(80) NOT NULL, utworzono DATETIME NOT NULL, zmieniono DATETIME DEFAULT NULL, PRIMARY KEY(id)) DEFAULT CHARACTER SET utf8mb4 COLLATE `utf8mb4_unicode_ci` ENGINE = InnoDB');
        $this->addSql('CREATE TABLE lekarze (id INT AUTO_INCREMENT NOT NULL, imie VARCHAR(80) NOT NULL, nazwisko VARCHAR(120) NOT NULL, nr_pwz VARCHAR(7) NOT NULL, specjalizacja VARCHAR(60) DEFAULT NULL, telefon_sluzbowy VARCHAR(20) DEFAULT NULL, PRIMARY KEY(id))');
        $this->addSql('CREATE TABLE wizyta (id INT AUTO_INCREMENT NOT NULL, pacjent_id INT NOT NULL, lekarz_id INT NOT NULL, gabinet_id INT DEFAULT NULL, termin DATETIME NOT NULL, rozpoznanie LONGTEXT DEFAULT NULL, zalecenia LONGTEXT DEFAULT NULL, status VARCHAR(20) NOT NULL, PRIMARY KEY(id))');
        $this->addSql('CREATE TABLE recepta (id CHAR(36) NOT NULL, pacjent_id INT NOT NULL, numer_dokumentu VARCHAR(30) NOT NULL, wystawiono DATETIME NOT NULL, kod_recepty VARCHAR(44) NOT NULL, lek VARCHAR(200) NOT NULL, dawkowanie LONGTEXT NOT NULL, deleted_at DATETIME DEFAULT NULL, PRIMARY KEY(id))');
        $this->addSql('CREATE TABLE gabinet (id INT AUTO_INCREMENT NOT NULL, numer VARCHAR(10) NOT NULL, pietro SMALLINT NOT NULL, nazwa VARCHAR(60) NOT NULL, PRIMARY KEY(id))');
        $this->addSql('CREATE TABLE lek (id INT AUTO_INCREMENT NOT NULL, nazwa_handlowa VARCHAR(200) NOT NULL, substancja_czynna VARCHAR(200) NOT NULL, kod_ean VARCHAR(13) DEFAULT NULL, PRIMARY KEY(id))');
        $this->addSql('CREATE TABLE ubezpieczyciel (id INT AUTO_INCREMENT NOT NULL, nazwa VARCHAR(200) NOT NULL, nip VARCHAR(10) NOT NULL, skladka_amount VARCHAR(255) NOT NULL, skladka_currency VARCHAR(3) NOT NULL, PRIMARY KEY(id))');
        $this->addSql('CREATE TABLE skierowanie (id INT AUTO_INCREMENT NOT NULL, cel LONGTEXT NOT NULL, PRIMARY KEY(id))');
        $this->addSql('CREATE TABLE stare_zgody (id INT AUTO_INCREMENT NOT NULL, email VARCHAR(180) NOT NULL, PRIMARY KEY(id))');
        $this->addSql('CREATE TABLE messenger_messages (id BIGINT AUTO_INCREMENT NOT NULL, body LONGTEXT NOT NULL, headers LONGTEXT NOT NULL, queue_name VARCHAR(190) NOT NULL, created_at DATETIME NOT NULL, PRIMARY KEY(id))');
        $this->addSql('ALTER TABLE wizyta ADD CONSTRAINT FK_WIZYTA_PACJENT FOREIGN KEY (pacjent_id) REFERENCES pacjenci (id)');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP TABLE pacjenci');
        $this->addSql('DROP TABLE lekarze');
        $this->addSql('DROP TABLE wizyta');
    }
}

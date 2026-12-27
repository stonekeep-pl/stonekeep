CREATE TABLE `klienci` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `imie` VARCHAR(80) NOT NULL,
  `nazwisko` VARCHAR(120) NOT NULL,
  `email` VARCHAR(255) NOT NULL,
  `telefon` VARCHAR(20) DEFAULT NULL,
  `miasto` VARCHAR(80) DEFAULT NULL,
  `kod_pocztowy` VARCHAR(6) DEFAULT NULL,
  `data_urodzenia` DATE DEFAULT NULL,
  `plec` CHAR(1) DEFAULT NULL,
  `utworzono` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `klienci_email_uq` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_polish_ci;

CREATE TABLE `zamowienia` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `klient_id` INT UNSIGNED NOT NULL,
  `numer` VARCHAR(20) NOT NULL,
  `status` VARCHAR(20) NOT NULL DEFAULT 'nowe',
  `kwota` DECIMAL(10,2) NOT NULL,
  `utworzono` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `zamowienia_klient_idx` (`klient_id`),
  CONSTRAINT `zamowienia_klient_fk` FOREIGN KEY (`klient_id`) REFERENCES `klienci` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_polish_ci;

CREATE TABLE `logowania` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `klient_id` INT UNSIGNED NOT NULL,
  `ip` VARCHAR(45) NOT NULL,
  `user_agent` VARCHAR(255) DEFAULT NULL,
  `kiedy` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `logowania_klient_idx` (`klient_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_polish_ci;

CREATE TABLE `archiwum_klientow` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `klient_id` INT UNSIGNED NOT NULL,
  `email` VARCHAR(255) NOT NULL,
  `miasto` VARCHAR(80) DEFAULT NULL,
  `zarchiwizowano` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_polish_ci;

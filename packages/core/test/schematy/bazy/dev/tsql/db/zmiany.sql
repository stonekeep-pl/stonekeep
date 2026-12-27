CREATE TABLE sprzedaz.Zamowienia
(
    ZamowienieId   BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
    KlientId       INT NOT NULL CONSTRAINT FK_Zam_Klient FOREIGN KEY REFERENCES dbo.Klienci (KlientId),
    Numer          NVARCHAR(20) NOT NULL,
    Kwota          MONEY NOT NULL,
    Uwagi          NVARCHAR(MAX) NULL,
    AdresIp        VARCHAR(45) NULL,
    Zlozono        DATETIME2(0) NOT NULL CONSTRAINT DF_Zam_Zlozono DEFAULT (SYSDATETIME()),
    Dane           XML NULL,
    Polozenie      GEOGRAPHY NULL,
    Tymczasowa     INT NULL
)
GO
ALTER TABLE sprzedaz.Zamowienia DROP COLUMN Tymczasowa
GO
exec sp_rename 'sprzedaz.Zamowienia.Uwagi', 'UwagiKlienta', 'COLUMN'
GO
EXEC sp_rename @objname = N'[sprzedaz].[Zamowienia].[Dane]', @newname = N'DaneXml', @objtype = N'COLUMN'
GO
CREATE TABLE [dbo].[Pracownicy] (
    [Id] INT NOT NULL IDENTITY,
    [Imię] NVARCHAR(50) NOT NULL,
    [Nazwisko] NVARCHAR(80) NOT NULL,
    [Pesel] CHAR(11) NULL,
    [Pensja] DECIMAL(10,2) NULL,
    [Numer konta] VARCHAR(34) NULL,
    [SzefId] INT NULL REFERENCES [dbo].[Pracownicy]([Id])
)
GO
EXEC sp_rename 'dbo.Pracownicy', 'Personel'
GO
ALTER TABLE dbo.Personel ALTER COLUMN Pensja MONEY NULL
GO
ALTER TABLE dbo.Personel ADD DataZatrudnienia DATE NULL
GO
CREATE TYPE dbo.ListaKlientow AS TABLE (KlientId INT NOT NULL, Email NVARCHAR(254));
GO

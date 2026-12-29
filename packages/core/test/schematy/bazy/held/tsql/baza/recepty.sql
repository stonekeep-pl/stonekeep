-- recepty i zgody, pisane ręcznie
IF OBJECT_ID(N'dbo.Recepty', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.Recepty
    (
        ReceptaId      INT            NOT NULL IDENTITY PRIMARY KEY,
        PacjentId      INT            NOT NULL REFERENCES rej.Pacjenci (PacjentId),
        KodLeku        VARCHAR(14)    NOT NULL,
        Dawkowanie     NVARCHAR(200)  NULL,
        WystawionaDnia DATETIME2      NOT NULL DEFAULT SYSUTCDATETIME(),
        [Numer Recepty] CHAR(22)      NOT NULL UNIQUE,
        Refundacja     AS (CASE WHEN KodLeku LIKE 'R%' THEN 1 ELSE 0 END)
    );
END
GO

CREATE TABLE dbo.Zgody (
    ZgodaId INT IDENTITY(1,1) NOT NULL,
    PacjentId INT NOT NULL,
    Rodzaj NVARCHAR(40) NOT NULL,
    UdzielonaDnia DATE NOT NULL,
    AdresIp VARCHAR(45) NULL,
    CONSTRAINT PK_Zgody PRIMARY KEY (ZgodaId),
    CONSTRAINT FK_Zgody_Pacjenci FOREIGN KEY (PacjentId) REFERENCES rej.Pacjenci (PacjentId),
    INDEX IX_Zgody_Pacjent NONCLUSTERED (PacjentId)
);
GO

EXEC sp_rename 'dbo.Zgody', 'ZgodyPacjentow';
GO
ALTER TABLE dbo.ZgodyPacjentow ADD WycofanaDnia DATE NULL, Podpis VARBINARY(MAX) NULL;
GO
EXECUTE sp_addextendedproperty
    @name = N'MS_Description', @value = N'Adres IP, z którego udzielono zgody',
    @level0type = N'SCHEMA', @level0name = N'dbo',
    @level1type = N'TABLE',  @level1name = N'ZgodyPacjentow',
    @level2type = N'COLUMN', @level2name = N'AdresIp';
GO
CREATE PROCEDURE dbo.ArchiwizujWizyty @Przed DATE
AS
BEGIN
    SET NOCOUNT ON;
    DELETE FROM rej.Wizyty WHERE Termin < @Przed;
END
GO

USE [Przychodnia]
GO
SET ANSI_NULLS ON
GO
SET QUOTED_IDENTIFIER ON
GO
CREATE SCHEMA [rej] AUTHORIZATION [dbo]
GO
CREATE TABLE [rej].[Pacjenci](
	[PacjentId] [int] IDENTITY(1,1) NOT NULL,
	[Imie] [nvarchar](60) NOT NULL,
	[Nazwisko] [nvarchar](80) NOT NULL,
	[Pesel] [char](11) NULL,
	[DataUrodzenia] [date] NULL,
	[Telefon] [varchar](20) SPARSE NULL,
	[Email] [nvarchar](254) MASKED WITH (FUNCTION = 'email()') NULL,
	[Uwagi] [nvarchar](max) NULL,
	[PelneNazwisko]  AS (([Imie]+N' ')+[Nazwisko]) PERSISTED,
	[Wersja] [timestamp] NOT NULL,
	[OkresOd] [datetime2](7) GENERATED ALWAYS AS ROW START NOT NULL,
	[OkresDo] [datetime2](7) GENERATED ALWAYS AS ROW END NOT NULL,
	PERIOD FOR SYSTEM_TIME ([OkresOd], [OkresDo]),
 CONSTRAINT [PK_Pacjenci] PRIMARY KEY CLUSTERED 
(
	[PacjentId] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON) ON [PRIMARY]
) ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]
WITH (SYSTEM_VERSIONING = ON (HISTORY_TABLE = [rej].[PacjenciHistoria]))
GO
CREATE TABLE [rej].[Lekarze](
	[LekarzId] [int] IDENTITY(100,1) NOT NULL,
	[Imie] [nvarchar](60) NOT NULL,
	[Nazwisko] [nvarchar](80) NOT NULL,
	[Gabinet] [nvarchar](10) NULL,
	[Zatrudniony] [bit] NOT NULL CONSTRAINT [DF_Lekarze_Zatrudniony]  DEFAULT ((1)),
 CONSTRAINT [PK_Lekarze] PRIMARY KEY NONCLUSTERED ([LekarzId] ASC)
) ON [PRIMARY]
GO
CREATE TABLE [rej].[Wizyty](
	[WizytaId] [bigint] IDENTITY(1,1) NOT FOR REPLICATION NOT NULL,
	[PacjentId] [int] NOT NULL,
	[LekarzId] [int] NOT NULL,
	[Termin] [datetimeoffset](0) NOT NULL,
	[Opis] [nvarchar](max) NULL,
	[Kwota] [decimal](10, 2) NULL DEFAULT (0),
	[Skierowanie] [varbinary](max) FILESTREAM NULL,
	[Identyfikator] [uniqueidentifier] ROWGUIDCOL NOT NULL DEFAULT (newsequentialid()),
	[Stary] [int] NULL
)
GO
ALTER TABLE [rej].[Wizyty]  WITH CHECK ADD  CONSTRAINT [FK_Wizyty_Pacjenci] FOREIGN KEY([PacjentId])
REFERENCES [rej].[Pacjenci] ([PacjentId])
ON DELETE CASCADE
GO
ALTER TABLE [rej].[Wizyty] CHECK CONSTRAINT [FK_Wizyty_Pacjenci]
GO
ALTER TABLE [rej].[Wizyty]  WITH NOCHECK ADD  CONSTRAINT [CK_Wizyty_Kwota] CHECK  (([Kwota]>=(0)))
GO
ALTER TABLE [rej].[Lekarze] ADD
	[NumerPwz] [char](7) NULL,
	[Specjalizacja] [nvarchar](100) NULL,
	[EmailSluzbowy] [nvarchar](254) NULL
GO
ALTER TABLE [rej].[Wizyty] DROP COLUMN [Stary]
GO
ALTER TABLE [rej].[Wizyty] ALTER COLUMN [Kwota] [money] NULL
GO
EXEC sp_rename N'rej.Wizyty.Opis', N'Rozpoznanie', N'COLUMN';
GO
EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'Numer PESEL pacjenta' , @level0type=N'SCHEMA',@level0name=N'rej', @level1type=N'TABLE',@level1name=N'Pacjenci', @level2type=N'COLUMN',@level2name=N'Pesel'
GO
EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'Numer prawa wykonywania zawodu' , @level0type=N'SCHEMA',@level0name=N'rej', @level1type=N'TABLE',@level1name=N'Lekarze', @level2type=N'COLUMN',@level2name=N'NumerPwz'
GO
CREATE NONCLUSTERED INDEX [IX_Wizyty_Termin] ON [rej].[Wizyty]
(
	[Termin] ASC
)
INCLUDE([PacjentId],[LekarzId]) WITH (PAD_INDEX = OFF) ON [PRIMARY]
GO

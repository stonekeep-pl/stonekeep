USE [Sklep]
GO
/****** Object:  Table [dbo].[Klienci]    Script Date: 12.12.2026 10:00:00 ******/
SET ANSI_NULLS ON
GO
SET QUOTED_IDENTIFIER ON
GO
CREATE TABLE [dbo].[Klienci](
	[KlientId] [int] IDENTITY(1,1) NOT NULL,
	[Imie] [nvarchar](50) NOT NULL,
	[Nazwisko] [nvarchar](80) NOT NULL,
	[Email] [nvarchar](254) NULL,
	[Telefon] [varchar](20) NULL,
	[Nip] [char](10) NULL,
	[DataRejestracji] [datetime] NOT NULL,
	[Notatki] [nvarchar](max) NULL,
	[Haslo] [varbinary](64) NULL,
	[Inicjaly]  AS (left([Imie],(1))+left([Nazwisko],(1))),
 CONSTRAINT [PK_Klienci] PRIMARY KEY CLUSTERED 
(
	[KlientId] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF, ALLOW_ROW_LOCKS = ON, ALLOW_PAGE_LOCKS = ON, OPTIMIZE_FOR_SEQUENTIAL_KEY = OFF) ON [PRIMARY],
 CONSTRAINT [UQ_Klienci_Email] UNIQUE NONCLUSTERED 
(
	[Email] ASC
)WITH (PAD_INDEX = OFF) ON [PRIMARY]
) ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]
GO
/****** Object:  Table [dbo].[Adresy] ******/
CREATE TABLE [dbo].[Adresy](
	[AdresId] [int] IDENTITY(1,1) NOT NULL,
	[KlientId] [int] NOT NULL,
	[Ulica] [nvarchar](120) NULL,
	[KodPocztowy] [char](6) NULL,
	[Miasto] [nvarchar](80) NULL,
	[Typ] [tinyint] NOT NULL
) ON [PRIMARY]
GO
ALTER TABLE [dbo].[Klienci] ADD  CONSTRAINT [DF_Klienci_DataRejestracji]  DEFAULT (getdate()) FOR [DataRejestracji]
GO
ALTER TABLE [dbo].[Adresy]  WITH CHECK ADD  CONSTRAINT [FK_Adresy_Klienci] FOREIGN KEY([KlientId])
REFERENCES [dbo].[Klienci] ([KlientId])
GO
ALTER TABLE [dbo].[Adresy] CHECK CONSTRAINT [FK_Adresy_Klienci]
GO
ALTER TABLE [dbo].[Adresy] ADD [Kraj] [char](2) NOT NULL CONSTRAINT [DF_Adresy_Kraj] DEFAULT ('PL'), [Odbiorca] [nvarchar](120) NULL
GO
EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'Numer identyfikacji podatkowej klienta' , @level0type=N'SCHEMA',@level0name=N'dbo', @level1type=N'TABLE',@level1name=N'Klienci', @level2type=N'COLUMN',@level2name=N'Nip'
GO
EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'Klienci sklepu' , @level0type=N'SCHEMA',@level0name=N'dbo', @level1type=N'TABLE',@level1name=N'Klienci'
GO
EXEC sp_addextendedproperty N'MS_Description', N'Osoba, która odbiera paczkę', N'SCHEMA', N'dbo', N'TABLE', N'Adresy', N'COLUMN', N'Odbiorca'
GO

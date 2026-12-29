from flask_sqlalchemy import SQLAlchemy

db = SQLAlchemy()


class Klient(db.Model):
    __tablename__ = "klienci"

    id = db.Column(db.Integer, primary_key=True)
    imie = db.Column(db.String(80), nullable=False)
    nazwisko = db.Column(db.String(120), nullable=False)
    email = db.Column(db.String(255), unique=True, nullable=False)
    telefon = db.Column(db.String(20))
    data_urodzenia = db.Column(db.Date)
    haslo = db.Column(db.String(255))
    utworzono = db.Column(db.DateTime, server_default=db.func.now())

    zamowienia = db.relationship("Zamowienie", back_populates="klient")


class Zamowienie(db.Model):
    __tablename__ = "zamowienia"

    id = db.Column(db.Integer, primary_key=True)
    klient_id = db.Column(db.Integer, db.ForeignKey("klienci.id"), nullable=False)
    nr_zamowienia = db.Column(db.String(20), unique=True, nullable=False)
    status = db.Column(db.String(20), nullable=False, default="nowe")
    kwota = db.Column(db.Numeric(10, 2), nullable=False)
    ulica = db.Column(db.String(160))
    miasto = db.Column(db.String(80))
    kod_pocztowy = db.Column(db.String(6))

    klient = db.relationship("Klient", back_populates="zamowienia")


class Zwrot(db.Model):
    __tablename__ = "zwroty"

    id = db.Column(db.Integer, primary_key=True)
    zamowienie_id = db.Column(db.Integer, db.ForeignKey("zamowienia.id"), nullable=False)
    kwota = db.Column(db.Numeric(10, 2), nullable=False)
    iban = db.Column(db.String(34), nullable=False)
    status = db.Column(db.String(20), nullable=False, default="oczekuje")

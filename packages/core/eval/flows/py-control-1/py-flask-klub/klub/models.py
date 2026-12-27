from sqlalchemy import Column, Date, DateTime, ForeignKey, Integer, Numeric, String, func
from sqlalchemy.orm import declarative_base, relationship

Base = declarative_base()


class Czlonek(Base):
    __tablename__ = "czlonkowie"

    id = Column(Integer, primary_key=True)
    first_name = Column(String(80), nullable=False)
    last_name = Column(String(120), nullable=False)
    email = Column(String(255), unique=True, nullable=False)
    phone = Column(String(20))
    birth_date = Column(Date)
    postal_code = Column(String(6))
    status = Column(String(20), default="nowy")
    total = Column(Numeric(10, 2), default=0)

    kupony = relationship("Kupon", back_populates="czlonek")


class Kupon(Base):
    __tablename__ = "kupony"

    id = Column(Integer, primary_key=True)
    czlonek_id = Column(Integer, ForeignKey("czlonkowie.id"), nullable=False)
    kod_rabatowy = Column(String(16), nullable=False)
    status = Column(String(20), default="aktywny")
    created_at = Column(DateTime, server_default=func.now())

    czlonek = relationship("Czlonek", back_populates="kupony")

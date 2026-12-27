import hashlib


def maskuj_email(email):
    """Zostawia dwa pierwsze znaki nazwy i domene."""
    if not email or "@" not in email:
        return ""
    nazwa, domena = email.split("@", 1)
    return nazwa[:2] + "***@" + domena


def maskuj_telefon(telefon):
    if not telefon:
        return ""
    return "*" * (len(telefon) - 3) + telefon[-3:]


def maskuj_iban(iban):
    czysty = iban.replace(" ", "")
    return czysty[:4] + " **** " + czysty[-4:]


def skrot(wartosc):
    return hashlib.sha256(wartosc.strip().lower().encode("utf-8")).hexdigest()

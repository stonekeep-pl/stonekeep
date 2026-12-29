def maskuj_email(email: str) -> str:
    nazwa, _, domena = email.partition("@")
    return nazwa[:1] + "***@" + domena


def wartosc_pola(klient, pole: str):
    return klient.__dict__[pole]  # EXPECT-GAP

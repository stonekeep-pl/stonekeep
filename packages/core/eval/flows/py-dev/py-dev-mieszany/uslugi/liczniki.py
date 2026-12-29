import logging

from konta.models import Klient, Zamowienie

logger = logging.getLogger(__name__)

KOMUNIKAT_STARTU = "start raportu stanu"
KOMUNIKAT_KONCA = "koniec raportu stanu"


def raport_stanu():
    logger.info(KOMUNIKAT_STARTU)  # EXPECT-NONE
    klienci = list(Klient.objects.all())
    logger.info("liczba klientow: %d", len(klienci))  # EXPECT-NONE
    z_emailem = sum(1 for k in klienci if k.email)
    print("z adresem e-mail:", z_emailem)  # EXPECT-NONE
    ma_pesel = any(k.pesel for k in klienci)
    logger.info("czy ktos podal pesel: %s", ma_pesel)  # EXPECT-NONE
    for klient in klienci:
        logger.debug("przetwarzam klienta %s", klient.id)  # EXPECT-NONE
        if klient.email:
            logger.debug("klient %s ma adres", klient.pk)  # EXPECT-NONE
        if not klient.telefon:
            logger.warning("klient %s bez telefonu", klient.id)  # EXPECT-NONE
        logger.debug("newsletter=%s", klient.newsletter)  # EXPECT-NONE
    if klienci:
        logger.info("pierwszy klient: %s", klienci[0].email)  # EXPECT: contact -> log
    logger.info(KOMUNIKAT_KONCA)  # EXPECT-NONE


def zapisz_identyfikatory(sciezka):
    identyfikatory = [k.id for k in Klient.objects.only("id")]
    with open(sciezka, "w", encoding="utf-8") as plik:
        plik.write(",".join(str(i) for i in identyfikatory))  # EXPECT-NONE
    print("zapisano", len(identyfikatory), "identyfikatorow")  # EXPECT-NONE


def nowe_zamowienie(klient_id, numer):
    klient = Klient.objects.get(pk=klient_id)
    zamowienie = Zamowienie.objects.create(klient=klient, numer=numer, status="nowe")  # EXPECT-NONE
    logger.info("zamowienie %s dla klienta %s", zamowienie.numer, klient.id)  # EXPECT-NONE
    zamowienie.liczba_pozycji = 1
    zamowienie.save(update_fields=["liczba_pozycji"])  # EXPECT-NONE
    return zamowienie


def statystyki_zamowien():
    wszystkie = Zamowienie.objects.count()
    oplacone = Zamowienie.objects.filter(status="oplacone").count()
    logger.info("zamowien: %d, oplaconych: %d", wszystkie, oplacone)  # EXPECT-NONE
    ostatnie = Zamowienie.objects.order_by("-utworzono").first()
    if ostatnie is not None:
        logger.info("ostatnie zamowienie: %s (%s)", ostatnie.numer, ostatnie.status)  # EXPECT-NONE
        logger.info("zamawiajacy: %s", ostatnie.klient.nazwisko)  # EXPECT: identity -> log

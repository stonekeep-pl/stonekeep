import hashlib
import logging

import posthog
from django.db.models.signals import post_save, pre_delete
from django.dispatch import receiver

from .models import Klient, Zamowienie

logger = logging.getLogger(__name__)


@receiver(post_save, sender=Klient)
def klient_zapisany(sender, instance, created, **kwargs):
    if not created:
        logger.debug("aktualizacja klienta %s", instance.pk)  # EXPECT-NONE
        return
    logger.info("zarejestrowano %s %s", instance.imie, instance.nazwisko)  # EXPECT: identity -> log
    posthog.capture(str(instance.pk), "rejestracja", {"newsletter": instance.newsletter})  # EXPECT-NONE
    posthog.identify(str(instance.pk), {"email": instance.email})  # EXPECT: contact -> analytics


@receiver(post_save, sender=Zamowienie)
def zamowienie_zapisane(sender, instance, created, **kwargs):
    klient = instance.klient
    skrot = hashlib.sha256(klient.email.encode("utf-8")).hexdigest()
    posthog.capture(skrot, "zamowienie", {"kwota": float(instance.kwota), "status": instance.status})  # EXPECT: contact -> analytics [hash]
    logger.info("zamowienie %s w statusie %s", instance.numer, instance.status)  # EXPECT-NONE
    if instance.status == "wyslane" and instance.adres_dostawy is not None:
        adres = instance.adres_dostawy
        logger.info("wysylka do %s, %s", adres.miasto, adres.kod_pocztowy)  # EXPECT: location -> log


@receiver(pre_delete, sender=Klient)
def klient_usuwany(sender, instance, **kwargs):
    logger.warning("usuwanie konta %s (pesel %s)", instance.email, instance.pesel)  # EXPECT: contact -> log; government_id -> log
    pozostale = Zamowienie.objects.filter(klient=instance).count()
    if pozostale:
        logger.error("klient %s ma jeszcze %d zamowien", instance.pk, pozostale)  # EXPECT-NONE

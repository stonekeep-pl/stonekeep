def maskuj_nip(nip: str) -> str:
    return nip[:3] + "*" * 7

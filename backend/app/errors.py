"""Messages d'erreur de validation lisibles : champ concerné et message en français."""

from __future__ import annotations

_MESSAGES = {
    "extra_forbidden": "champ inconnu",
    "missing": "valeur requise",
    "string_too_short": "valeur vide",
    "string_too_long": "texte trop long",
    "greater_than_equal": "valeur trop petite",
    "less_than_equal": "valeur trop grande",
}


def readable(err: dict) -> str:
    """Une erreur pydantic (`errors()[i]`) → « tags.0.count : champ inconnu » (sans le préfixe `body`)."""
    msg = _MESSAGES.get(err.get("type", ""), str(err.get("msg", "")).removeprefix("Value error, "))
    loc = [str(x) for x in err.get("loc", ()) if x != "body"]
    return f"{'.'.join(loc)} : {msg}" if loc else msg


def first_error(e: ValueError) -> str:
    """Message lisible de la première erreur d'une validation (ou le texte de l'exception)."""
    errors = getattr(e, "errors", None)
    if callable(errors):
        return readable(errors()[0])
    return str(e)

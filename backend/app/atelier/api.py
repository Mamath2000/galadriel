"""Routes de l'atelier d'import (`/api/atelier`)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from .inbox import Inbox


def create_router(inbox: Inbox) -> APIRouter:
    r = APIRouter(prefix="/api/atelier", tags=["atelier"])

    @r.get("/inbox")
    def inbox_lots():
        """Lots de la boîte d'arrivée : photos prêtes, fichiers en attente, non pris en charge, sous-dossiers.

        La lisibilité des images n'est vérifiée qu'à l'ouverture (les fichiers illisibles restent alors en attente).
        """
        return [lot.to_dict() for lot in inbox.lots()]

    @r.post("/inbox/{lot_id}/open")
    def open_lot(lot_id: str):
        """Déplace les fichiers prêts du lot dans l'atelier ; le reste est repris à l'ouverture suivante."""
        try:
            return inbox.open(lot_id).to_dict()
        except FileNotFoundError:
            raise HTTPException(404, "lot introuvable") from None
        except ValueError as e:
            raise HTTPException(409, str(e)) from None

    return r

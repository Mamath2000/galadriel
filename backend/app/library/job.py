"""Scan lancé en tâche de fond par l'API : un seul à la fois, progression consultable."""

from __future__ import annotations

import logging
import threading
from collections.abc import Callable

from .scanner import Scanner, ScanStats

log = logging.getLogger("galadriel.scanner")


class ScanJob:
    def __init__(self, factory: Callable[[], Scanner], write_lock: threading.Lock):
        self._factory = factory
        self._write_lock = write_lock  # celui de la bibliothèque scannée : pas de scan pendant une écriture
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._stats: ScanStats | None = None
        self._error: str | None = None

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def start(self) -> bool:
        """Lance un scan ; faux si un scan est déjà en cours."""
        with self._lock:
            if self.running:
                return False
            self._stats, self._error = None, None
            self._thread = threading.Thread(target=self._run, name="galadriel-scan", daemon=True)
            self._thread.start()
            return True

    def _run(self) -> None:
        try:
            with self._write_lock:
                self._stats = self._factory().scan(progress=self._progress)
        except Exception as e:  # noqa: BLE001 - l'erreur est rapportée par status()
            log.exception("scan en échec")
            self._error = str(e)

    def _progress(self, stats: ScanStats) -> None:
        self._stats = stats

    def wait(self, timeout: float | None = None) -> None:
        if self._thread:
            self._thread.join(timeout)

    def status(self) -> dict:
        return {
            "running": self.running,
            "stats": self._stats.as_dict() if self._stats else None,
            "error": self._error,
        }

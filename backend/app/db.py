from __future__ import annotations

import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from app.models import ProxyMetadata, ProxyMetadataUpdate


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


class MetadataStore:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL;")
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS proxy_metadata (
                    proxy_id INTEGER PRIMARY KEY,
                    pinned INTEGER NOT NULL DEFAULT 0,
                    display_name TEXT,
                    category TEXT,
                    notes TEXT,
                    updated_at TEXT NOT NULL
                )
                """
            )
            conn.commit()

    def get_all_metadata(self) -> dict[int, ProxyMetadata]:
        with self._connect() as conn:
            rows = conn.execute(
                "SELECT proxy_id, pinned, display_name, category, notes, updated_at "
                "FROM proxy_metadata"
            ).fetchall()
        return {
            row["proxy_id"]: ProxyMetadata(
                proxy_id=row["proxy_id"],
                pinned=bool(row["pinned"]),
                display_name=row["display_name"],
                category=row["category"],
                notes=row["notes"],
                updated_at=row["updated_at"],
            )
            for row in rows
        }

    def get_metadata(self, proxy_id: int) -> ProxyMetadata | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT proxy_id, pinned, display_name, category, notes, updated_at "
                "FROM proxy_metadata WHERE proxy_id = ?",
                (proxy_id,),
            ).fetchone()
        if row is None:
            return None
        return ProxyMetadata(
            proxy_id=row["proxy_id"],
            pinned=bool(row["pinned"]),
            display_name=row["display_name"],
            category=row["category"],
            notes=row["notes"],
            updated_at=row["updated_at"],
        )

    def upsert_metadata(self, proxy_id: int, update: ProxyMetadataUpdate) -> ProxyMetadata:
        fields = update.model_fields_set
        existing = self.get_metadata(proxy_id)

        pinned = (
            bool(update.pinned)
            if "pinned" in fields and update.pinned is not None
            else (existing.pinned if existing else False)
        )
        display_name = (
            _clean_optional(update.display_name)
            if "display_name" in fields
            else (existing.display_name if existing else None)
        )
        category = (
            _clean_optional(update.category)
            if "category" in fields
            else (existing.category if existing else None)
        )
        notes = (
            _clean_optional(update.notes)
            if "notes" in fields
            else (existing.notes if existing else None)
        )
        updated_at = _utc_now_iso()

        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO proxy_metadata (
                    proxy_id, pinned, display_name, category, notes, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(proxy_id) DO UPDATE SET
                    pinned = excluded.pinned,
                    display_name = excluded.display_name,
                    category = excluded.category,
                    notes = excluded.notes,
                    updated_at = excluded.updated_at
                """,
                (proxy_id, int(pinned), display_name, category, notes, updated_at),
            )
            conn.commit()

        return ProxyMetadata(
            proxy_id=proxy_id,
            pinned=pinned,
            display_name=display_name,
            category=category,
            notes=notes,
            updated_at=updated_at,
        )

    def delete_metadata(self, proxy_id: int) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM proxy_metadata WHERE proxy_id = ?", (proxy_id,))
            conn.commit()


def _clean_optional(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None

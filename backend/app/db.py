from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

from app.models import ProxyMetadata, ProxyMetadataUpdate, TrackedIssueRepo

_REPO_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_RESERVED_SLUGS = {"repos", "labels", "new", "all"}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _slugify_part(value: str) -> str:
    return re.sub(r"[^a-z0-9-]+", "-", value.lower()).strip("-")


def make_repo_slug(full_name: str, existing_slugs: set[str]) -> str:
    cleaned = full_name.strip()
    if not _REPO_NAME_RE.match(cleaned):
        raise ValueError(f"Invalid repository name '{full_name}'; expected 'owner/repo'")
    owner, repo = cleaned.split("/", 1)
    base = _slugify_part(repo) or "repo"
    if base in _RESERVED_SLUGS or base.isdigit():
        base = f"{base}-repo"
    existing_lower = {s.lower() for s in existing_slugs}
    if base not in existing_lower:
        return base
    owner_slug = _slugify_part(owner) or "org"
    qualified = f"{owner_slug}-{base}"
    if qualified not in existing_lower:
        return qualified
    idx = 2
    while f"{base}-{idx}" in existing_lower:
        idx += 1
    return f"{base}-{idx}"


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
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS tracked_issue_repos (
                    slug TEXT PRIMARY KEY,
                    full_name TEXT NOT NULL UNIQUE,
                    label TEXT NOT NULL,
                    is_default INTEGER NOT NULL DEFAULT 0,
                    sort_order INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS seeded_issue_repos (
                    full_name TEXT PRIMARY KEY,
                    seeded_at TEXT NOT NULL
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

    def _row_to_repo(self, row: sqlite3.Row) -> TrackedIssueRepo:
        return TrackedIssueRepo(
            slug=row["slug"],
            full_name=row["full_name"],
            label=row["label"],
            is_default=bool(row["is_default"]),
            sort_order=int(row["sort_order"]),
            created_at=row["created_at"],
        )

    def seed_tracked_repos(self, full_names: tuple[str, ...]) -> None:
        if not full_names:
            return
        with self._connect() as conn:
            seeded_rows = conn.execute("SELECT LOWER(full_name) FROM seeded_issue_repos").fetchall()
            seeded_set = {r[0] for r in seeded_rows}
            existing_rows = conn.execute(
                "SELECT slug, LOWER(full_name), is_default, sort_order FROM tracked_issue_repos"
            ).fetchall()
            existing_slugs = {r[0] for r in existing_rows}
            existing_names = {r[1] for r in existing_rows}
            has_default = any(bool(r[2]) for r in existing_rows)
            next_order = max((int(r[3]) for r in existing_rows), default=-1) + 1
            now = _utc_now_iso()

            for raw_name in full_names:
                cleaned = raw_name.strip()
                if not cleaned or not _REPO_NAME_RE.match(cleaned):
                    continue
                lower = cleaned.lower()
                if lower in seeded_set:
                    continue
                conn.execute(
                    "INSERT OR IGNORE INTO seeded_issue_repos (full_name, seeded_at) VALUES (?, ?)",
                    (cleaned, now),
                )
                seeded_set.add(lower)
                if lower in existing_names:
                    continue
                slug = make_repo_slug(cleaned, existing_slugs)
                label = cleaned.split("/", 1)[1]
                is_default = 0
                if not has_default:
                    is_default = 1
                    has_default = True
                conn.execute(
                    """
                    INSERT INTO tracked_issue_repos (
                        slug, full_name, label, is_default, sort_order, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (slug, cleaned, label, is_default, next_order, now),
                )
                existing_slugs.add(slug)
                existing_names.add(lower)
                next_order += 1
            conn.commit()

    def list_tracked_repos(self) -> list[TrackedIssueRepo]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT slug, full_name, label, is_default, sort_order, created_at
                FROM tracked_issue_repos
                ORDER BY is_default DESC, sort_order ASC, LOWER(label) ASC
                """
            ).fetchall()
        return [self._row_to_repo(r) for r in rows]

    def get_tracked_repo(self, ref: str) -> TrackedIssueRepo | None:
        cleaned = ref.strip()
        if not cleaned:
            return None
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT slug, full_name, label, is_default, sort_order, created_at
                FROM tracked_issue_repos
                WHERE LOWER(slug) = LOWER(?) OR LOWER(full_name) = LOWER(?)
                LIMIT 1
                """,
                (cleaned, cleaned),
            ).fetchone()
        return self._row_to_repo(row) if row is not None else None

    def get_default_tracked_repo(self) -> TrackedIssueRepo | None:
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT slug, full_name, label, is_default, sort_order, created_at
                FROM tracked_issue_repos
                ORDER BY is_default DESC, sort_order ASC, LOWER(label) ASC
                LIMIT 1
                """
            ).fetchone()
        return self._row_to_repo(row) if row is not None else None

    def add_tracked_repo(
        self, full_name: str, label: str | None = None, is_default: bool = False
    ) -> TrackedIssueRepo:
        cleaned = full_name.strip()
        if not _REPO_NAME_RE.match(cleaned):
            raise ValueError(f"Invalid repository name '{full_name}'; expected 'owner/repo'")
        resolved_label = _clean_optional(label) or cleaned.split("/", 1)[1]
        now = _utc_now_iso()

        with self._connect() as conn:
            dup = conn.execute(
                "SELECT slug FROM tracked_issue_repos WHERE LOWER(full_name) = LOWER(?)",
                (cleaned,),
            ).fetchone()
            if dup is not None:
                raise ValueError(f"Repository '{cleaned}' is already tracked")

            existing_rows = conn.execute(
                "SELECT slug, is_default, sort_order FROM tracked_issue_repos"
            ).fetchall()
            existing_slugs = {r[0] for r in existing_rows}
            has_default = any(bool(r[1]) for r in existing_rows)
            next_order = max((int(r[2]) for r in existing_rows), default=-1) + 1
            slug = make_repo_slug(cleaned, existing_slugs)
            default_flag = 1 if (is_default or not has_default) else 0
            if default_flag == 1 and has_default:
                conn.execute("UPDATE tracked_issue_repos SET is_default = 0")

            conn.execute(
                """
                INSERT INTO tracked_issue_repos (
                    slug, full_name, label, is_default, sort_order, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (slug, cleaned, resolved_label, default_flag, next_order, now),
            )
            conn.commit()

        return TrackedIssueRepo(
            slug=slug,
            full_name=cleaned,
            label=resolved_label,
            is_default=bool(default_flag),
            sort_order=next_order,
            created_at=now,
        )

    def remove_tracked_repo(self, slug: str) -> bool:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT slug, is_default FROM tracked_issue_repos WHERE LOWER(slug) = LOWER(?)",
                (slug.strip(),),
            ).fetchone()
            if row is None:
                return False
            was_default = bool(row["is_default"])
            conn.execute("DELETE FROM tracked_issue_repos WHERE slug = ?", (row["slug"],))
            if was_default:
                next_row = conn.execute(
                    """
                    SELECT slug FROM tracked_issue_repos
                    ORDER BY sort_order ASC, LOWER(label) ASC
                    LIMIT 1
                    """
                ).fetchone()
                if next_row is not None:
                    conn.execute(
                        "UPDATE tracked_issue_repos SET is_default = 1 WHERE slug = ?",
                        (next_row["slug"],),
                    )
            conn.commit()
        return True


def _clean_optional(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None

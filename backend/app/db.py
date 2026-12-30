from __future__ import annotations

import re
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from app.models import (
    ActionItem,
    OpenRouterSnapshot,
    ProxyMetadata,
    ProxyMetadataUpdate,
    PullRequestItem,
    TrackedIssueRepo,
)

_REPO_NAME_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_RESERVED_SLUGS = {"repos", "labels", "new", "all", "mark-all-read", "order"}


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_iso_utc(value: str | None) -> datetime | None:
    if not value:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if cleaned.endswith("Z"):
        cleaned = cleaned[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(cleaned)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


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
                    notifications_enabled INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL
                )
                """
            )
            tracked_cols = {
                str(r["name"])
                for r in conn.execute("PRAGMA table_info(tracked_issue_repos)").fetchall()
            }
            if "notifications_enabled" not in tracked_cols:
                conn.execute(
                    "ALTER TABLE tracked_issue_repos "
                    "ADD COLUMN notifications_enabled INTEGER NOT NULL DEFAULT 1"
                )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS seeded_issue_repos (
                    full_name TEXT PRIMARY KEY,
                    seeded_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS openrouter_snapshots (
                    date_utc TEXT PRIMARY KEY,
                    total_credits REAL,
                    total_usage REAL,
                    remaining_credits REAL,
                    usage_daily REAL,
                    usage_weekly REAL,
                    usage_monthly REAL,
                    key_usage_total REAL,
                    recorded_at TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS issue_read_state (
                    repo TEXT NOT NULL,
                    issue_number INTEGER NOT NULL,
                    last_read_at TEXT,
                    forced_unread INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (repo, issue_number)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS issue_repo_watermarks (
                    repo TEXT PRIMARY KEY,
                    read_all_before TEXT NOT NULL
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS pr_read_state (
                    repo TEXT NOT NULL,
                    pr_number INTEGER NOT NULL,
                    last_read_at TEXT,
                    forced_unread INTEGER NOT NULL DEFAULT 0,
                    PRIMARY KEY (repo, pr_number)
                )
                """
            )
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS pr_repo_watermarks (
                    repo TEXT PRIMARY KEY,
                    read_all_before TEXT NOT NULL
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
            notifications_enabled=bool(row["notifications_enabled"]),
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
                SELECT slug, full_name, label, is_default, sort_order,
                       notifications_enabled, created_at
                FROM tracked_issue_repos
                ORDER BY sort_order ASC, is_default DESC, LOWER(label) ASC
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
                SELECT slug, full_name, label, is_default, sort_order,
                       notifications_enabled, created_at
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
                SELECT slug, full_name, label, is_default, sort_order,
                       notifications_enabled, created_at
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
                    slug, full_name, label, is_default, sort_order,
                    notifications_enabled, created_at
                )
                VALUES (?, ?, ?, ?, ?, 1, ?)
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
            notifications_enabled=True,
            created_at=now,
        )

    def update_tracked_repo_notifications(
        self, slug_or_name: str, notifications_enabled: bool
    ) -> TrackedIssueRepo | None:
        cleaned = slug_or_name.strip()
        if not cleaned:
            return None
        with self._connect() as conn:
            row = conn.execute(
                """
                SELECT slug
                FROM tracked_issue_repos
                WHERE LOWER(slug) = LOWER(?) OR LOWER(full_name) = LOWER(?)
                LIMIT 1
                """,
                (cleaned, cleaned),
            ).fetchone()
            if row is None:
                return None
            conn.execute(
                "UPDATE tracked_issue_repos SET notifications_enabled = ? WHERE slug = ?",
                (int(notifications_enabled), row["slug"]),
            )
            conn.commit()
            updated = conn.execute(
                """
                SELECT slug, full_name, label, is_default, sort_order,
                       notifications_enabled, created_at
                FROM tracked_issue_repos
                WHERE slug = ?
                """,
                (row["slug"],),
            ).fetchone()
        return self._row_to_repo(updated) if updated is not None else None

    def reorder_tracked_repos(self, slugs: list[str]) -> list[TrackedIssueRepo]:
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT slug, full_name
                FROM tracked_issue_repos
                ORDER BY sort_order ASC, is_default DESC, LOWER(label) ASC
                """
            ).fetchall()
            by_lower = {str(r["slug"]).lower(): str(r["slug"]) for r in rows}
            ordered: list[str] = []
            seen: set[str] = set()
            for raw in slugs:
                cleaned = raw.strip()
                if not cleaned:
                    continue
                canonical = by_lower.get(cleaned.lower())
                if canonical is None:
                    raise ValueError(f"Unknown tracked repository slug '{cleaned}'")
                if canonical not in seen:
                    seen.add(canonical)
                    ordered.append(canonical)
            if not ordered:
                raise ValueError("At least one valid repository slug is required")
            for row in rows:
                canonical = str(row["slug"])
                if canonical not in seen:
                    seen.add(canonical)
                    ordered.append(canonical)
            for idx, canonical in enumerate(ordered):
                conn.execute(
                    "UPDATE tracked_issue_repos SET sort_order = ? WHERE slug = ?",
                    (idx, canonical),
                )
            conn.commit()
        return self.list_tracked_repos()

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

    def record_openrouter_snapshot(
        self,
        *,
        date_utc: str,
        total_credits: float | None,
        total_usage: float | None,
        remaining_credits: float | None,
        usage_daily: float | None,
        usage_weekly: float | None,
        usage_monthly: float | None,
        key_usage_total: float | None,
        recorded_at: str | None = None,
    ) -> OpenRouterSnapshot:
        ts = recorded_at or _utc_now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO openrouter_snapshots (
                    date_utc,
                    total_credits,
                    total_usage,
                    remaining_credits,
                    usage_daily,
                    usage_weekly,
                    usage_monthly,
                    key_usage_total,
                    recorded_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(date_utc) DO UPDATE SET
                    total_credits = excluded.total_credits,
                    total_usage = excluded.total_usage,
                    remaining_credits = excluded.remaining_credits,
                    usage_daily = excluded.usage_daily,
                    usage_weekly = excluded.usage_weekly,
                    usage_monthly = excluded.usage_monthly,
                    key_usage_total = excluded.key_usage_total,
                    recorded_at = excluded.recorded_at
                """,
                (
                    date_utc,
                    total_credits,
                    total_usage,
                    remaining_credits,
                    usage_daily,
                    usage_weekly,
                    usage_monthly,
                    key_usage_total,
                    ts,
                ),
            )
            conn.commit()
        return OpenRouterSnapshot(
            date_utc=date_utc,
            total_credits=total_credits,
            total_usage=total_usage,
            remaining_credits=remaining_credits,
            usage_daily=usage_daily,
            usage_weekly=usage_weekly,
            usage_monthly=usage_monthly,
            key_usage_total=key_usage_total,
            recorded_at=ts,
        )

    def list_openrouter_snapshots(self, limit: int = 30) -> list[OpenRouterSnapshot]:
        safe_limit = max(1, min(int(limit), 365))
        with self._connect() as conn:
            rows = conn.execute(
                """
                SELECT date_utc, total_credits, total_usage, remaining_credits,
                       usage_daily, usage_weekly, usage_monthly, key_usage_total, recorded_at
                FROM openrouter_snapshots
                ORDER BY date_utc DESC
                LIMIT ?
                """,
                (safe_limit,),
            ).fetchall()
        items = [
            OpenRouterSnapshot(
                date_utc=str(row["date_utc"]),
                total_credits=row["total_credits"],
                total_usage=row["total_usage"],
                remaining_credits=row["remaining_credits"],
                usage_daily=row["usage_daily"],
                usage_weekly=row["usage_weekly"],
                usage_monthly=row["usage_monthly"],
                key_usage_total=row["key_usage_total"],
                recorded_at=str(row["recorded_at"]),
            )
            for row in rows
        ]
        items.reverse()
        return items

    def _compute_read_state_for_timestamp(
        self,
        updated_at: str,
        row: sqlite3.Row | None,
        watermark_iso: str | None,
    ) -> tuple[bool, str | None]:
        if row is not None and bool(row["forced_unread"]):
            return True, row["last_read_at"]

        row_iso = str(row["last_read_at"]) if row is not None and row["last_read_at"] else None
        row_dt = _parse_iso_utc(row_iso)
        watermark_dt = _parse_iso_utc(watermark_iso)

        effective_dt: datetime | None = None
        effective_iso: str | None = None
        if row_dt is not None and watermark_dt is not None:
            if row_dt >= watermark_dt:
                effective_dt, effective_iso = row_dt, row_iso
            else:
                effective_dt, effective_iso = watermark_dt, watermark_iso
        elif row_dt is not None:
            effective_dt, effective_iso = row_dt, row_iso
        elif watermark_dt is not None:
            effective_dt, effective_iso = watermark_dt, watermark_iso

        if effective_dt is None:
            return True, None

        updated_dt = _parse_iso_utc(updated_at)
        unread = bool(updated_dt is not None and updated_dt > effective_dt)
        return unread, effective_iso

    def _compute_read_state(
        self,
        item: ActionItem,
        row: sqlite3.Row | None,
        watermark_iso: str | None,
    ) -> tuple[bool, str | None]:
        return self._compute_read_state_for_timestamp(item.updated_at, row, watermark_iso)

    def annotate_issues(self, repo: str, items: list[ActionItem]) -> list[ActionItem]:
        if not items:
            return []
        repo_key = repo.strip().lower()
        with self._connect() as conn:
            wm_row = conn.execute(
                "SELECT read_all_before FROM issue_repo_watermarks WHERE repo = ?",
                (repo_key,),
            ).fetchone()
            watermark_iso = str(wm_row["read_all_before"]) if wm_row is not None else None
            state_rows = conn.execute(
                """
                SELECT issue_number, last_read_at, forced_unread
                FROM issue_read_state
                WHERE repo = ?
                """,
                (repo_key,),
            ).fetchall()
        row_map = {int(r["issue_number"]): r for r in state_rows}
        annotated: list[ActionItem] = []
        for item in items:
            unread, last_read_at = self._compute_read_state(
                item, row_map.get(item.number), watermark_iso
            )
            annotated.append(
                item.model_copy(update={"unread": unread, "last_read_at": last_read_at})
            )
        return annotated

    def annotate_issue(self, repo: str, item: ActionItem) -> ActionItem:
        repo_key = repo.strip().lower()
        with self._connect() as conn:
            wm_row = conn.execute(
                "SELECT read_all_before FROM issue_repo_watermarks WHERE repo = ?",
                (repo_key,),
            ).fetchone()
            watermark_iso = str(wm_row["read_all_before"]) if wm_row is not None else None
            state_row = conn.execute(
                """
                SELECT issue_number, last_read_at, forced_unread
                FROM issue_read_state
                WHERE repo = ? AND issue_number = ?
                """,
                (repo_key, item.number),
            ).fetchone()
        unread, last_read_at = self._compute_read_state(item, state_row, watermark_iso)
        return item.model_copy(update={"unread": unread, "last_read_at": last_read_at})

    def mark_issue_read(
        self, repo: str, issue_number: int, seen_updated_at: str | None = None
    ) -> str:
        repo_key = repo.strip().lower()
        now_dt = datetime.now(timezone.utc)
        seen_dt = _parse_iso_utc(seen_updated_at)
        target_dt = max(now_dt, seen_dt) if seen_dt is not None else now_dt
        target_iso = target_dt.isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO issue_read_state (repo, issue_number, last_read_at, forced_unread)
                VALUES (?, ?, ?, 0)
                ON CONFLICT(repo, issue_number) DO UPDATE SET
                    last_read_at = excluded.last_read_at,
                    forced_unread = 0
                """,
                (repo_key, issue_number, target_iso),
            )
            conn.commit()
        return target_iso

    def mark_issue_unread(self, repo: str, issue_number: int) -> str | None:
        repo_key = repo.strip().lower()
        with self._connect() as conn:
            existing_row = conn.execute(
                "SELECT last_read_at FROM issue_read_state WHERE repo = ? AND issue_number = ?",
                (repo_key, issue_number),
            ).fetchone()
            existing_iso = (
                str(existing_row["last_read_at"])
                if existing_row is not None and existing_row["last_read_at"]
                else None
            )
            conn.execute(
                """
                INSERT INTO issue_read_state (repo, issue_number, last_read_at, forced_unread)
                VALUES (?, ?, ?, 1)
                ON CONFLICT(repo, issue_number) DO UPDATE SET
                    last_read_at = excluded.last_read_at,
                    forced_unread = 1
                """,
                (repo_key, issue_number, existing_iso),
            )
            conn.commit()
        return existing_iso

    def mark_repo_all_read(self, repo: str, up_to: str | None = None) -> str:
        repo_key = repo.strip().lower()
        now_dt = datetime.now(timezone.utc)
        up_to_dt = _parse_iso_utc(up_to)
        target_dt = max(now_dt, up_to_dt) if up_to_dt is not None else now_dt
        watermark_iso = target_dt.isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO issue_repo_watermarks (repo, read_all_before)
                VALUES (?, ?)
                ON CONFLICT(repo) DO UPDATE SET
                    read_all_before = excluded.read_all_before
                """,
                (repo_key, watermark_iso),
            )
            conn.execute(
                "UPDATE issue_read_state SET forced_unread = 0 WHERE repo = ?",
                (repo_key,),
            )
            conn.commit()
        return watermark_iso

    def annotate_pull_requests(self, items: list[PullRequestItem]) -> list[PullRequestItem]:
        if not items:
            return []
        repo_keys = sorted({pr.repo.strip().lower() for pr in items if pr.repo.strip()})
        if not repo_keys:
            return items
        placeholders = ", ".join("?" for _ in repo_keys)
        with self._connect() as conn:
            wm_rows = conn.execute(
                f"SELECT repo, read_all_before FROM pr_repo_watermarks "
                f"WHERE repo IN ({placeholders})",
                repo_keys,
            ).fetchall()
            state_rows = conn.execute(
                f"SELECT repo, pr_number, last_read_at, forced_unread FROM pr_read_state "
                f"WHERE repo IN ({placeholders})",
                repo_keys,
            ).fetchall()
        wm_map = {str(r["repo"]): str(r["read_all_before"]) for r in wm_rows}
        row_map = {(str(r["repo"]), int(r["pr_number"])): r for r in state_rows}
        annotated: list[PullRequestItem] = []
        for pr in items:
            repo_key = pr.repo.strip().lower()
            if not repo_key:
                annotated.append(pr)
                continue
            unread, last_read_at = self._compute_read_state_for_timestamp(
                pr.updated_at,
                row_map.get((repo_key, pr.number)),
                wm_map.get(repo_key),
            )
            annotated.append(
                pr.model_copy(update={"unread": unread, "last_read_at": last_read_at})
            )
        return annotated

    def annotate_pull_request(self, pr: PullRequestItem) -> PullRequestItem:
        return self.annotate_pull_requests([pr])[0]

    def mark_pr_read(
        self, repo: str, pr_number: int, seen_updated_at: str | None = None
    ) -> str:
        repo_key = repo.strip().lower()
        now_dt = datetime.now(timezone.utc)
        seen_dt = _parse_iso_utc(seen_updated_at)
        target_dt = max(now_dt, seen_dt) if seen_dt is not None else now_dt
        target_iso = target_dt.isoformat()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO pr_read_state (repo, pr_number, last_read_at, forced_unread)
                VALUES (?, ?, ?, 0)
                ON CONFLICT(repo, pr_number) DO UPDATE SET
                    last_read_at = excluded.last_read_at,
                    forced_unread = 0
                """,
                (repo_key, pr_number, target_iso),
            )
            conn.commit()
        return target_iso

    def mark_pr_unread(self, repo: str, pr_number: int) -> str | None:
        repo_key = repo.strip().lower()
        with self._connect() as conn:
            existing_row = conn.execute(
                "SELECT last_read_at FROM pr_read_state WHERE repo = ? AND pr_number = ?",
                (repo_key, pr_number),
            ).fetchone()
            existing_iso = (
                str(existing_row["last_read_at"])
                if existing_row is not None and existing_row["last_read_at"]
                else None
            )
            conn.execute(
                """
                INSERT INTO pr_read_state (repo, pr_number, last_read_at, forced_unread)
                VALUES (?, ?, ?, 1)
                ON CONFLICT(repo, pr_number) DO UPDATE SET
                    last_read_at = excluded.last_read_at,
                    forced_unread = 1
                """,
                (repo_key, pr_number, existing_iso),
            )
            conn.commit()
        return existing_iso

    def mark_pr_repos_all_read(self, repos: list[str], up_to: str | None = None) -> str:
        now_dt = datetime.now(timezone.utc)
        up_to_dt = _parse_iso_utc(up_to)
        target_dt = max(now_dt, up_to_dt) if up_to_dt is not None else now_dt
        watermark_iso = target_dt.isoformat()
        unique_keys = sorted({r.strip().lower() for r in repos if r.strip()})
        with self._connect() as conn:
            for repo_key in unique_keys:
                conn.execute(
                    """
                    INSERT INTO pr_repo_watermarks (repo, read_all_before)
                    VALUES (?, ?)
                    ON CONFLICT(repo) DO UPDATE SET
                        read_all_before = excluded.read_all_before
                    """,
                    (repo_key, watermark_iso),
                )
                conn.execute(
                    "UPDATE pr_read_state SET forced_unread = 0 WHERE repo = ?",
                    (repo_key,),
                )
            conn.commit()
        return watermark_iso

    def sync_external_read(
        self,
        kind: Literal["issue", "pr"],
        repo: str,
        number: int,
        read_at: str | None,
    ) -> bool:
        incoming_dt = _parse_iso_utc(read_at)
        if incoming_dt is None:
            return False
        if kind == "issue":
            table = "issue_read_state"
            num_col = "issue_number"
        elif kind == "pr":
            table = "pr_read_state"
            num_col = "pr_number"
        else:
            raise ValueError(f"Unsupported read-state kind '{kind}'")

        repo_key = repo.strip().lower()
        incoming_iso = incoming_dt.isoformat()
        with self._connect() as conn:
            existing = conn.execute(
                f"SELECT last_read_at, forced_unread FROM {table} "
                f"WHERE repo = ? AND {num_col} = ?",
                (repo_key, number),
            ).fetchone()
            if existing is not None:
                existing_dt = _parse_iso_utc(
                    str(existing["last_read_at"]) if existing["last_read_at"] else None
                )
                if existing_dt is not None and incoming_dt <= existing_dt:
                    return False
            conn.execute(
                f"""
                INSERT INTO {table} (repo, {num_col}, last_read_at, forced_unread)
                VALUES (?, ?, ?, 0)
                ON CONFLICT(repo, {num_col}) DO UPDATE SET
                    last_read_at = excluded.last_read_at,
                    forced_unread = 0
                """,
                (repo_key, number, incoming_iso),
            )
            conn.commit()
        return True


def _clean_optional(value: str | None) -> str | None:
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None

import gzip
import json
import sqlite3
import time
import unicodedata

from pathlib import Path
from collections import Counter
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]

RAW = ROOT / "data" / "linguistics" / "raw"
DB_DIR = ROOT / "data" / "linguistics" / "db"

FINAL_DB = DB_DIR / "ark-linguistics.sqlite"
TEMP_DB = DB_DIR / "ark-linguistics.importing.sqlite"

LANGUAGES = {"en", "ja"}

BATCH_SIZE = 5000

DB_DIR.mkdir(parents=True, exist_ok=True)

files = sorted(RAW.glob("*.gz"))

if len(files) != 1:
    raise SystemExit(
        "Expected exactly one GZ file in raw directory."
    )

if FINAL_DB.exists() or TEMP_DB.exists():
    raise SystemExit(
        "Database already exists. No files overwritten."
    )

source = files[0]

def encode(value):
    return json.dumps(
        value,
        ensure_ascii=False,
        separators=(",", ":")
    )

def normalize(value):
    return unicodedata.normalize(
        "NFC", value
    ).casefold().strip()

conn = sqlite3.connect(TEMP_DB)

conn.execute("PRAGMA journal_mode=DELETE")
conn.execute("PRAGMA synchronous=NORMAL")
conn.execute("PRAGMA temp_store=FILE")
conn.execute("PRAGMA cache_size=-65536")

conn.executescript("""
CREATE TABLE metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE entries (
    id INTEGER PRIMARY KEY,
    word TEXT NOT NULL,
    normalized TEXT NOT NULL,
    language TEXT NOT NULL,
    pos TEXT,
    senses_json TEXT NOT NULL,
    translations_json TEXT NOT NULL,
    forms_json TEXT NOT NULL,
    source_title TEXT NOT NULL
);
""")

metadata = {
    "source": "English Wiktionary via Wiktextract / Kaikki",
    "source_url": "https://kaikki.org/dictionary/rawdata.html",
    "source_file": source.name,
    "source_size": str(source.stat().st_size),
    "imported_at": datetime.now(timezone.utc).isoformat(),
    "languages": "en,ja",
    "schema_version": "1",
    "license_notice": (
        "See Wiktionary copyright terms and original "
        "entry history for attribution and applicable licenses."
    )
}

conn.executemany(
    "INSERT INTO metadata VALUES (?, ?)",
    metadata.items()
)

insert_sql = """
INSERT INTO entries (
    word,
    normalized,
    language,
    pos,
    senses_json,
    translations_json,
    forms_json,
    source_title
)
VALUES (?, ?, ?, ?, ?, ?, ?, ?)
"""

processed = 0
imported = 0
invalid = 0

counts = Counter()
batch = []

start = time.monotonic()

print("\n=== ARK WIKTIONARY IMPORT ===", flush=True)
print(f"SOURCE: {source.name}", flush=True)
print("LANGUAGES: ENGLISH, JAPANESE", flush=True)
print("IMPORT MODE: STREAMING GZIP", flush=True)

try:
    with source.open("rb") as raw:
        with gzip.GzipFile(fileobj=raw) as gz:

            for line in gz:

                processed += 1

                try:
                    entry = json.loads(line)

                    if not isinstance(entry, dict):
                        invalid += 1
                        continue

                except (ValueError, UnicodeError):
                    invalid += 1
                    continue

                lang = entry.get("lang_code")

                if lang in LANGUAGES:

                    word = entry.get("word")
                    senses = entry.get("senses") or []

                    if isinstance(word, str) and word and senses:

                        translations = [
                            item
                            for item in entry.get("translations", [])
                            if isinstance(item, dict)
                            and (
                                item.get("lang_code")
                                or item.get("code")
                            ) in {"pt", "en", "ja"}
                        ]

                        batch.append((
                            word,
                            normalize(word),
                            lang,
                            entry.get("pos"),
                            encode(senses),
                            encode(translations),
                            encode(entry.get("forms") or []),
                            entry.get("original_title") or word
                        ))

                        counts[lang] += 1
                        imported += 1

                if len(batch) >= BATCH_SIZE:
                    conn.executemany(insert_sql, batch)
                    conn.commit()
                    batch.clear()

                if processed % 100000 == 0:

                    progress = (
                        raw.tell() / source.stat().st_size
                    ) * 100

                    elapsed = time.monotonic() - start

                    print(
                        f"READ: {processed:,} | "
                        f"IMPORTED: {imported:,} | "
                        f"GZ: {progress:.1f}% | "
                        f"TIME: {elapsed:.0f}s",
                        flush=True
                    )

    if batch:
        conn.executemany(insert_sql, batch)
        conn.commit()

    if not imported:
        raise RuntimeError("No dictionary entries imported.")

    print("\nCREATING INDEXES...", flush=True)

    conn.executescript("""
    CREATE INDEX idx_language_word
    ON entries(language, normalized);
    """)

    conn.execute("ANALYZE")
    conn.commit()

    print("CHECKING DATABASE...", flush=True)

    status = conn.execute(
        "PRAGMA quick_check"
    ).fetchone()[0]

    if status != "ok":
        raise RuntimeError(status)

finally:
    conn.close()

TEMP_DB.rename(FINAL_DB)

elapsed = time.monotonic() - start

print("\n=== ARK-TRN-0063 ===")
print("IMPORT: SUCCESS")
print(f"RECORDS READ: {processed:,}")
print(f"ENTRIES IMPORTED: {imported:,}")
print(f"ENGLISH: {counts['en']:,}")
print(f"JAPANESE: {counts['ja']:,}")
print(f"INVALID RECORDS: {invalid:,}")
print("INDEXES: CREATED")
print("DATABASE INTEGRITY: OK")
print(f"DATABASE: {FINAL_DB}")
print(f"SIZE MB: {FINAL_DB.stat().st_size / 1024**2:.2f}")
print(f"TOTAL MINUTES: {elapsed / 60:.2f}")

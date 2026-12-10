import json
import re
import sqlite3
import time
import unicodedata
import threading

from contextlib import closing

from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]

DB = ROOT / "data" / "linguistics" / "db" / "ark-linguistics.sqlite"

HOST = "127.0.0.1"
PORT = 11435

ORIGIN = "chrome-extension://gobcleihiinmeefgeochfkiccbfkobej"

RARE_TAGS = {
    "obsolete", "archaic", "dated",
    "rare", "historical", "nonstandard"
}

STOPWORDS = {
    "a", "an", "the", "to", "of",
    "in", "on", "at", "and", "or",
    "i", "you", "he", "she", "it",
    "we", "they", "my", "your"
}

def normalize(text):
    return unicodedata.normalize(
        "NFC", text
    ).casefold().replace("\u2019", "'").strip()

def connect():
    conn = sqlite3.connect(
        DB.as_uri() + "?mode=ro",
        uri=True
    )
    conn.row_factory = sqlite3.Row
    return conn

def lookup(conn, language, term):

    rows = conn.execute(
        """
        SELECT word, pos, senses_json, source_title
        FROM entries
        WHERE language = ?
        AND normalized = ?
        LIMIT 30
        """,
        (language, normalize(term))
    ).fetchall()

    results = []

    for row in rows:

        senses = json.loads(row["senses_json"])

        for sense in senses:

            glosses = sense.get("glosses") or []

            if not glosses:
                continue

            tags = sense.get("tags") or []

            examples = [
                e.get("text", "")[:300]
                for e in sense.get("examples", [])
                if isinstance(e, dict) and e.get("text")
            ][:2]

            results.append({
                "word": row["word"],
                "pos": row["pos"],
                "definitions": [
                    str(g)[:400] for g in glosses[:3]
                ],
                "tags": tags,
                "examples": examples,
                "rare_or_historical": bool(
                    RARE_TAGS.intersection(tags)
                ),
                "source": (
                    "https://en.wiktionary.org/wiki/"
                    + quote(row["source_title"], safe="")
                )
            })

    results.sort(
        key=lambda item: item["rare_or_historical"]
    )

    return results[:12]

def search(text, language):

    start = time.perf_counter()

    normalized = normalize(text)

    candidates = []

    if language == "en":

        tokens = re.findall(
            r"[a-z]+(?:'[a-z]+)*",
            normalized
        )

        for size in range(min(6, len(tokens)), 0, -1):

            for index in range(len(tokens) - size + 1):

                term = " ".join(
                    tokens[index:index + size]
                )

                if size == 1 and term in STOPWORDS:
                    continue

                candidates.append(term)

    else:

        candidates.append(normalized)

        # Basic Japanese substring lookup.
        # Full morphological analysis is not implemented.

        for size in range(min(6, len(normalized)), 0, -1):

            for index in range(len(normalized) - size + 1):

                term = normalized[index:index + size]

                if re.search(
                    r"[\u3040-\u30ff\u3400-\u9fff]",
                    term
                ):
                    candidates.append(term)

    candidates = list(
        dict.fromkeys(candidates)
    )[:400]

    matches = []
    covered = set()

    with closing(connect()) as conn:

        for term in candidates:

            if language == "en" and term in covered:
                continue

            entries = lookup(conn, language, term)

            if not entries:
                continue

            matches.append({
                "term": term,
                "entries": entries
            })

            if language == "en" and " " in term:
                covered.update(term.split())

            if len(matches) >= 6:
                break

    return {
        "query": text,
        "language": language,
        "matches": matches,
        "found": len(matches),
        "search_ms": round(
            (time.perf_counter() - start) * 1000,
            3
        ),
        "source": "English Wiktionary via Kaikki/Wiktextract",
        "license_info": (
            "https://en.wiktionary.org/wiki/Wiktionary:Copyrights"
        )
    }


class LimitedHTTPServer(ThreadingHTTPServer):

    daemon_threads = True
    request_queue_size = 16

    def __init__(self, *args, **kwargs):
        self.slots = threading.BoundedSemaphore(8)
        super().__init__(*args, **kwargs)

    def get_request(self):
        sock, address = super().get_request()
        sock.settimeout(10)
        return sock, address

    def process_request(self, request, client_address):

        if not self.slots.acquire(blocking=False):
            self.shutdown_request(request)
            return

        try:
            super().process_request(request, client_address)
        except BaseException:
            self.slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(
                request, client_address
            )
        finally:
            self.slots.release()


class Handler(BaseHTTPRequestHandler):

    def allowed(self):

        return (
            self.headers.get("Host") == f"{HOST}:{PORT}"
            and self.headers.get("Origin") in (None, ORIGIN)
        )

    def respond(self, status, payload):

        data = json.dumps(
            payload,
            ensure_ascii=False
        ).encode("utf-8")

        self.send_response(status)

        if self.headers.get("Origin") == ORIGIN:
            self.send_header(
                "Access-Control-Allow-Origin", ORIGIN
            )

        self.send_header("Vary", "Origin")
        self.send_header(
            "Content-Type",
            "application/json; charset=utf-8"
        )
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):

        if not self.allowed():
            return self.respond(403, {"error": "Forbidden"})

        if self.path != "/lookup":
            return self.respond(404, {"error": "Not found"})

        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", ORIGIN)
        self.send_header("Access-Control-Allow-Methods", "POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Vary", "Origin")
        self.end_headers()

    def do_GET(self):

        if not self.allowed():
            return self.respond(403, {"error": "Forbidden"})

        if self.path != "/health":
            return self.respond(404, {"error": "Not found"})

        return self.respond(200, {
            "service": "ARK Linguistic API",
            "version": "0.1.0",
            "database": "read-only",
            "languages": ["en", "ja"],
            "status": "online"
        })

    def do_POST(self):

        if not self.allowed():
            return self.respond(403, {"error": "Forbidden"})

        if self.path != "/lookup":
            return self.respond(404, {"error": "Not found"})

        if self.headers.get_content_type() != "application/json":
            return self.respond(415, {"error": "JSON required"})

        try:

            length = int(
                self.headers.get("Content-Length", "0")
            )

            if not 0 < length <= 8192:
                return self.respond(413, {"error": "Invalid size"})

            payload = json.loads(
                self.rfile.read(length)
            )

            text = payload.get("text")
            language = payload.get("language", "en")

            if not isinstance(text, str) or not text.strip():
                raise ValueError("Invalid text")

            if len(text) > 500:
                raise ValueError("Text too long")

            if language not in ("en", "ja"):
                raise ValueError("Unsupported language")

        except (ValueError, TypeError, AttributeError):
            return self.respond(400, {"error": "Invalid request"})

        try:
            return self.respond(200, search(text, language))

        except Exception:
            return self.respond(500, {"error": "Lookup failed"})

    def log_message(self, *args):
        pass

if __name__ == "__main__":

    if not DB.is_file():
        raise SystemExit("Database not found.")

    with closing(connect()) as conn:
        conn.execute("SELECT 1 FROM entries LIMIT 1")

    server = LimitedHTTPServer((HOST, PORT), Handler)

    print("=== ARK LINGUISTIC API ===", flush=True)
    print(f"SERVER: http://{HOST}:{PORT}", flush=True)
    print("DATABASE: READ ONLY", flush=True)
    print("LANGUAGES: ENGLISH, JAPANESE", flush=True)
    print("STATUS: ONLINE", flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()

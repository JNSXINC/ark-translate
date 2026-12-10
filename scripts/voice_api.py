from pathlib import Path
from http.server import HTTPServer, BaseHTTPRequestHandler
from collections import OrderedDict
import hashlib
import io
import json
import math
import os
import time

os.environ["ONNX_PROVIDER"] = "CPUExecutionProvider"
os.environ.setdefault("OMP_NUM_THREADS", "4")

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

HOST = "127.0.0.1"
PORT = 11436

ORIGIN = (
    "chrome-extension://"
    "gobcleihiinmeefgeochfkiccbfkobej"
)

ROOT = Path(__file__).resolve().parents[1]
MODELS = ROOT / ".runtime/voice/models"

VOICES = {
    "af_heart": ("en", "en-us", "ARK Luna"),
    "af_aoede": ("en", "en-us", "ARK Aoede"),
    "af_bella": ("en", "en-us", "ARK Bella"),
    "af_sarah": ("en", "en-us", "ARK Sarah"),
    "am_adam": ("en", "en-us", "ARK Zero"),
    "am_liam": ("en", "en-us", "ARK Liam"),
    "am_puck": ("en", "en-us", "ARK Puck"),
    "am_santa": ("en", "en-us", "ARK Santa"),
    "bf_isabella": ("en", "en-gb", "ARK Isabella"),
    "bm_lewis": ("en", "en-gb", "ARK Lewis"),
    "jf_alpha": ("ja", "ja", "ARK Sakura")
}

DEFAULTS = {
    "en": "af_heart",
    "ja": "jf_alpha"
}

with np.load(MODELS / "voices-v1.0.bin") as bank:
    available = set(bank.files)

VOICES = {
    key: value
    for key, value in VOICES.items()
    if key in available
}

for voice in DEFAULTS.values():
    if voice not in VOICES:
        raise RuntimeError("Default voice missing: " + voice)

CACHE = OrderedDict()
CACHE_LIMIT = 64 * 1024 * 1024
CACHE_MAX_ENTRIES = 128
cache_bytes = 0

engine = None
japanese_g2p = None


def get_engine():
    global engine

    if engine is None:
        engine = Kokoro(
            str(MODELS / "kokoro-v1.0.onnx"),
            str(MODELS / "voices-v1.0.bin")
        )

    return engine


def synthesize(text, language, voice, speed):
    global japanese_g2p, cache_bytes

    key = hashlib.sha256(
        json.dumps(
            [text, language, voice, speed],
            ensure_ascii=False
        ).encode("utf-8")
    ).hexdigest()

    if key in CACHE:
        CACHE.move_to_end(key)
        return CACHE[key], True

    kokoro = get_engine()
    locale = VOICES[voice][1]

    if language == "ja":

        if japanese_g2p is None:
            from misaki import ja
            japanese_g2p = ja.JAG2P()

        phonemes, _ = japanese_g2p(text)

        audio, rate = kokoro.create(
            phonemes,
            voice=voice,
            speed=speed,
            is_phonemes=True
        )

    else:

        audio, rate = kokoro.create(
            text,
            voice=voice,
            speed=speed,
            lang=locale
        )

    buffer = io.BytesIO()

    sf.write(
        buffer,
        audio,
        rate,
        format="WAV",
        subtype="PCM_16"
    )

    data = buffer.getvalue()

    if len(data) <= CACHE_LIMIT:

        while CACHE and (
            cache_bytes + len(data) > CACHE_LIMIT
            or len(CACHE) >= CACHE_MAX_ENTRIES
        ):
            _, removed = CACHE.popitem(last=False)
            cache_bytes -= len(removed)

        CACHE[key] = data
        cache_bytes += len(data)

    return data, False


class Handler(BaseHTTPRequestHandler):

    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def log_message(self, *args):
        pass

    def allowed(self):

        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")

        return (
            host == f"{HOST}:{PORT}"
            and origin in (None, ORIGIN)
        )

    def reply(self, status, data, content_type, headers=None):

        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Vary", "Origin")

        if self.headers.get("Origin") == ORIGIN:
            self.send_header(
                "Access-Control-Allow-Origin", ORIGIN
            )
            self.send_header(
                "Access-Control-Expose-Headers",
                "X-ARK-Cache, X-ARK-Time-Ms"
            )

        for key, value in (headers or {}).items():
            self.send_header(key, str(value))

        self.end_headers()

        if data:
            self.wfile.write(data)

    def json_reply(self, status, value):

        self.reply(
            status,
            json.dumps(value).encode("utf-8"),
            "application/json; charset=utf-8"
        )

    def do_OPTIONS(self):

        if not self.allowed():
            return self.json_reply(
                403, {"error": "Forbidden"}
            )

        self.reply(204, b"", "text/plain", {
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
            "Access-Control-Max-Age": "600"
        })

    def do_GET(self):

        if not self.allowed():
            return self.json_reply(
                403, {"error": "Forbidden"}
            )

        if self.path == "/health":

            return self.json_reply(200, {
                "status": "ok",
                "engine": "kokoro-onnx",
                "device": "cpu",
                "loaded": engine is not None,
                "voices": len(VOICES),
                "cache_entries": len(CACHE),
                "cache_bytes": cache_bytes
            })

        if self.path == "/voices":

            return self.json_reply(200, {
                "defaults": DEFAULTS,
                "voices": [
                    {
                        "id": key,
                        "language": value[0],
                        "locale": value[1],
                        "name": value[2]
                    }
                    for key, value in VOICES.items()
                ]
            })

        self.json_reply(404, {"error": "Not found"})

    def do_POST(self):

        if not self.allowed():
            return self.json_reply(
                403, {"error": "Forbidden"}
            )

        if self.path != "/speak":
            return self.json_reply(
                404, {"error": "Not found"}
            )

        if self.headers.get_content_type() != "application/json":
            return self.json_reply(
                415, {"error": "JSON required"}
            )

        try:

            size = int(self.headers.get("Content-Length", "0"))

            if not 0 < size <= 8192:
                raise ValueError("Invalid request size")

            body = json.loads(
                self.rfile.read(size).decode("utf-8")
            )

            if not isinstance(body, dict):
                raise ValueError("Invalid JSON object")

            text = body.get("text", "")
            language = body.get("language", "")
            speed = body.get("speed", 1.0)

            if not isinstance(language, str):
                raise ValueError("Invalid language")

            voice = body.get(
                "voice", DEFAULTS.get(language)
            )

            if not isinstance(text, str):
                raise ValueError("Invalid text")

            text = text.strip()

            if not 1 <= len(text) <= 500:
                raise ValueError("Text must contain 1-500 characters")

            if not isinstance(voice, str) or voice not in VOICES:
                raise ValueError("Unsupported voice")

            if VOICES[voice][0] != language:
                raise ValueError("Voice language mismatch")

            if (
                type(speed) not in (int, float)
                or not math.isfinite(speed)
                or not 0.5 <= speed <= 1.5
            ):
                raise ValueError("Invalid speed")

            speed = round(float(speed), 2)

        except Exception:
            return self.json_reply(
                400, {"error": "Invalid speech request"}
            )

        try:

            started = time.perf_counter()

            data, cached = synthesize(
                text, language, voice, speed
            )

            elapsed = round(
                (time.perf_counter() - started) * 1000
            )

            self.reply(200, data, "audio/wav", {
                "X-ARK-Cache": "HIT" if cached else "MISS",
                "X-ARK-Time-Ms": elapsed
            })

        except (BrokenPipeError, ConnectionResetError):
            return

        except Exception as error:

            print(
                "SYNTHESIS ERROR:",
                type(error).__name__,
                flush=True
            )

            self.json_reply(
                500, {"error": "Speech generation failed"}
            )


if __name__ == "__main__":

    server = HTTPServer((HOST, PORT), Handler)

    print(
        f"ARK VOICE API: http://{HOST}:{PORT}",
        flush=True
    )

    server.serve_forever()
import os
import sys
import subprocess
import logging
from logging.handlers import RotatingFileHandler
import urllib.request

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

try:
    with urllib.request.urlopen(
        "http://127.0.0.1:11434/api/version",
        timeout=3
    ) as response:
        if response.status == 200:
            sys.exit(0)
except Exception:
    pass

env = os.environ.copy()

env.update({
    "OLLAMA_ORIGINS": "chrome-extension://gobcleihiinmeefgeochfkiccbfkobej",
    "OLLAMA_HOST": "127.0.0.1:11434",
    "OLLAMA_NO_CLOUD": "1"
})

log_dir = ROOT / ".runtime" / "logs"
log_dir.mkdir(parents=True, exist_ok=True)

logger = logging.getLogger("ark.ollama")
logger.setLevel(logging.INFO)

handler = RotatingFileHandler(
    log_dir / "ollama.log",
    maxBytes=5 * 1024 * 1024,
    backupCount=2,
    encoding="utf-8"
)

logger.addHandler(handler)

try:
    with subprocess.Popen(
        [sys.argv[1], "serve"],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        creationflags=subprocess.CREATE_NO_WINDOW
    ) as process:

        for line in iter(process.stdout.readline, b""):
            logger.info(
                line.decode("utf-8", errors="replace").rstrip()
            )

        sys.exit(process.wait())

finally:
    handler.close()

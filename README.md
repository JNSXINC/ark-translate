# ARK Translate

Tradutor flutuante desenvolvido pela ARK SYSTEM.

## Version

1.0.0 - December 9, 2026

## Features

- Floating and draggable translation panel
- Automatic language detection
- Native Chrome translation
- Contextual explanations using Gemini Nano
- Non-blocking contextual processing
- Shared AI initialization
- Context cache with 200 entries
- Normal and slow pronunciation
- Local speech synthesis
- Language preference persistence
- Universal website support
- Restricted-page handling

## Installation

1. Open chrome://extensions/
2. Enable Developer Mode
3. Select Load unpacked
4. Select the project directory
5. Pin ARK Translate to the Chrome toolbar

## Requirements

- Compatible Google Chrome desktop version
- Hardware compatible with Chrome built-in AI
- Local speech voices for pronunciation

## Privacy

No external API integration.
No API keys.
No external database.
Language processing uses Chrome built-in APIs.

## Future roadmap

- Native iPhone application
- Fullscreen support

Developed by ARK SYSTEM.

---

## Version 1.0.1

### Local contextual intelligence

- Qwen3.5 9B through Ollama.
- Contextual interpretation of words and sentences.
- Local GPU inference when supported.
- Contextual response caching.
- No paid external AI API required.

### Linguistic dictionary

- English and Japanese linguistic database.
- 1,699,191 imported lexical records.
- Indexed SQLite searches.
- Read-only database access.
- On-demand expandable dictionary.
- Automatic translation of English definitions.
- Wiktionary source attribution.

### Windows integration

Local services:

- Ollama: 127.0.0.1:11434
- ARK Linguistic API: 127.0.0.1:11435

Both services can be started automatically through
Windows Task Scheduler using standard user privileges.

Requirements:

- Compatible Google Chrome installation.
- Python 3.12 or compatible version.
- Ollama installed separately.
- Qwen model: qwen3.5:9b-q4_K_M.
- Imported linguistic SQLite database.

The extension identifier must match the permitted
origin configured in the local services.

### Security

- Manifest V3.
- Localhost-only service configuration.
- Restricted browser origins.
- Parameterized SQLite queries.
- Read-only linguistic database.
- Input and concurrency limits.
- Stale translation protection.
- Local speech synthesis.

CORS restrictions do not constitute authentication.
Local applications may still access local services.

### Known limitations

- AI-generated interpretations may contain errors.
- Japanese morphological analysis is limited.
- Dictionary results may include unrelated meanings.
- Some translations may fall back to their original language.
- Initial model loading may take longer than subsequent requests.
- Installation requires local service configuration.

### Third-party components

See THIRD_PARTY_NOTICES.md.

Model weights, raw linguistic datasets and derived SQLite
databases are not distributed with this repository.

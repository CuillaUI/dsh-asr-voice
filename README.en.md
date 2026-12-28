---
display_name: 本地语音输入与朗读
display_name_en: Local Voice Input & Read-Aloud
description_zh: 为 DSH 添加浏览器录音、本机 tinyasr CPU 零显存转写与系统中文语音朗读。
description_en: Adds browser dictation via local tinyasr CPU transcription and system Chinese read-aloud to DSH.
author: CuillaUI
homepage: cuillaui.github.io
---

# dsh-asr-voice · Local Voice Input & Read-Aloud

[中文](README.md)

Browser dictation and reply read-aloud for DeepSeek Harness (DSH). Recorded audio is transcribed by the bundled tinyasr CPU model at `127.0.0.1:8790`; replies are read aloud with the Windows system Chinese voice. All traffic stays on loopback, with **zero GPU usage**.

Community plugin, not an official DeepSeek AI product.

## Features

- Composer microphone button: records 16 kHz mono WAV, VAD sentence splitting, inserts the transcript in one undo step
- Conversation mode: hands-free loop — transcript is sent automatically, replies can be read aloud, and speaking interrupts playback
- Read-aloud button on each finished assistant turn, plus an audio preview in settings
- Settings page: auto-read replies, read in conversation mode, barge-in, filler-word stripping, VAD silence, language, speech rate, voice, service check
- Auto-starts the bundled `server.py` detached on port 8790 when missing, so dictation works after a DSH restart

## Self-contained layout

```
dsh-asr-voice/
├─ index.js / client.js            # DSH plugin host and browser side
├─ server.py / tinyasr_worker.py   # local 8790 transcription server and tinyasr worker
├─ start.bat                       # starts the backend hidden on loopback 8790
├─ tinyasr/
│  ├─ venv/                        # dedicated tinyasr Python environment
│  └─ models/                      # zh/ar/vad model cache (~88MB)
├─ tts_worker.ps1 / tts_wav.ps1    # system Chinese voice read-aloud scripts
└─ cordis.patch.yml                # DSH bundle patch
```

## Prerequisites

- The backend `server.py` needs a Python environment with `fastapi`, `uvicorn`, `av`, and `numpy`; `tinyasr\venv` ships with the repo (Python 3.12 based; activate once on a new machine to fix venv absolute paths)
- For `start.bat` and plugin auto-start, set `DSH_ASR_PYTHON` to that Python interpreter. `DSH_LOCAL_ASR_SCRIPT` is optional and defaults to `server.py` beside the plugin.

## Installation

Install from the DSH plugin market, or mount the directory as `node_modules/dsh-asr-voice` via `file:` / `link:`. It has no dependency on `@handelxh/dsh-voice`.

## Configuration

In `~/.dsh/profiles/<profile>/cordis.patch.yml`:

```yaml
- id: voice
  name: dsh-asr-voice
  config:
    asrEngine: custom
    asrBaseUrl: http://127.0.0.1:8790
    asrModel: tinyasr
    ttsVoice: zh-CN-XiaoxiaoNeural
- id: dsh-asr-voice
  disabled: false
```

Browser settings are stored in `localStorage` under `dsh.asrVoice.v1`; host logs go to `~/.dsh/storages/dsh-asr-voice/logs`.

## Endpoints

| Path | Purpose |
|---|---|
| `POST /plugins/dsh-asr-voice/transcribe` | Accepts `{wav, format, language}`, returns `{ok, text, language, duration, ms}` |
| `GET /plugins/dsh-asr-voice/health` | Probes 8790 and TTS status |
| `POST /plugins/dsh-asr-voice/warmup` | Probes and starts 8790 if needed |
| `POST /plugins/dsh-asr-voice/tts` | Synthesizes base64 WAV chunks with the system voice |
| `POST /plugins/dsh-asr-voice/speak` / `speak-stop` | Streaming playback and stop |
| `GET /plugins/dsh-asr-voice/text` | Reads completed assistant text for the current session |

## License

MIT. The front-end structure derives from [@handelxh/dsh-voice](https://github.com/handelxh/dsh-voice) (MIT); its faster-whisper worker was removed in favor of direct 8790 calls, bundled TTS scripts, and the bundled tinyasr backend.

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.

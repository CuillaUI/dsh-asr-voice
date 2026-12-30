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

## Why tinyasr: compared with the old faster-whisper large-v3

This plugin's predecessor transcribed on the GPU with faster-whisper large-v3 (the 8790 service from the dsh-local-asr era). It now uses the bundled tinyasr CPU model instead:

| Aspect | Old: faster-whisper large-v3 | Now: tinyasr |
|---|---|---|
| Runtime device | GPU (CUDA) | Pure CPU, zero VRAM |
| VRAM footprint | ~3.5GB resident (per this repo's `server.py` notes) | 0 |
| Model size on disk | ~3GB (float16 weights) | ~67MB (zh 35.5MB + ar 29.8MB + vad 1.8MB, measured) |
| Transcription speed | GPU, lazy-loaded and kept resident | Measured locally: ~2.8s first call on a 10.5s clip (worker cold start), ~1.4s reused |
| Coexistence with local LLMs | Contends for VRAM with 8B / ComfyUI | Zero VRAM, no conflict |
| Accuracy positioning | Large model, stronger on long audio / complex scenes | Dictation is short-form and low-concurrency; tinyasr is sufficient |

In one line: tinyasr trades ~1/50 of the model size and all of the 3.5GB resident VRAM for nothing lost in the short-utterance "speech to composer" scenario. Speeds are local loopback measurements (`test_zh.wav`); large-v3 has no same-method timing on record, so no number is claimed.

## Self-contained layout

```
dsh-asr-voice/
├─ index.js / client.js            # DSH plugin host and browser side
├─ server.py / tinyasr_worker.py   # local 8790 transcription server and tinyasr worker
├─ start.bat                       # starts the backend hidden on loopback 8790
├─ tinyasr/
│  ├─ venv/                        # dedicated tinyasr Python environment
│  └─ models/                      # zh/ar/vad model cache (~67MB, measured)
├─ tts_worker.ps1 / tts_wav.ps1    # system Chinese voice read-aloud scripts
└─ cordis.patch.yml                # DSH bundle patch
```

## Prerequisites

- The backend `server.py` needs a Python environment with `fastapi`, `uvicorn`, `av`, and `numpy`; `tinyasr\venv` ships with the repo (Python 3.12 based; activate once on a new machine to fix venv absolute paths)
- For `start.bat` and plugin auto-start, set `DSH_ASR_PYTHON` to that Python interpreter. `DSH_LOCAL_ASR_SCRIPT` is optional and defaults to `server.py` beside the plugin.

## Installation

No dependency on `@handelxh/dsh-voice`. Pick one of four methods:

**Method 1: DSH plugin market (recommended)**

1. Open the DSH plugin market, search for "dsh-asr-voice" (本地语音输入与朗读), and install
2. Restart DSH when it finishes

**Method 2: npm install**

1. Run under the profile directory (`~/.dsh/profiles/<profile>/`):
   ```powershell
   npm install dsh-asr-voice
   ```
   Pulls the latest release from the npm registry into `node_modules`; the plugin lands in the profile's `package.json` dependencies
2. Restart DSH when it finishes

**Method 3: source mount (if you want to edit the code)**

1. Clone it under the profile directory (`~/.dsh/profiles/<profile>/`) — no target path needed, it creates `dsh-asr-voice` in the current directory (put it wherever you like):
   ```powershell
   git clone https://github.com/CuillaUI/dsh-asr-voice
   ```
2. Mount it into the profile's `node_modules` (run in the same directory as step 1):
   ```powershell
   npm install ./dsh-asr-voice   # file: copy, relative path
   # or use npm link to keep a symlink so source edits take effect
   ```

**Method 4: GitHub install (straight from GitHub, no clone, no registry)**

1. One command, run under the profile directory (`~/.dsh/profiles/<profile>/`):
   ```powershell
   npm install github:CuillaUI/dsh-asr-voice
   ```
   npm pulls the repo's default branch directly into `node_modules` — no manual clone, bypasses the npm registry
2. **One-liner (let DSH do it for you)**: paste this to DSH —
   > Install https://github.com/CuillaUI/dsh-asr-voice as a plugin for me, and restart DSH when done

   DSH runs the `npm install github:…` command in your profile and restarts on its own

**First-time setup (once per machine)**

3. Inside the cloned `dsh-asr-voice` directory, activate the bundled tinyasr venv once to fix the absolute paths inside it:
   ```powershell
   .\tinyasr\venv\Scripts\activate
   ```
4. Set `DSH_ASR_PYTHON` to a Python interpreter that has `fastapi`, `uvicorn`, `av`, and `numpy` (used by the 8790 auto-start). Or skip it and run `start.bat` manually.

## Frequently asked questions

**Q1: No microphone button after installation**
- Check that `cordis.patch.yml` has been written correctly and restart DSH
- Ensure the 8790 service is running: the "service check" in settings should show online
- If using auto-start, confirm that `start.bat` was run as administrator or that port 8790 is not occupied

**Q2: Transcription returns empty text or frequent errors**
- Confirm that `tinyasr\venv` has been activated and the absolute paths were fixed (mandatory on first use)
- Check that `DSH_ASR_PYTHON` points to a Python containing `fastapi`, `uvicorn`, `av`, and `numpy`
- Verify that `test_zh.wav` exists and is a 16kHz mono WAV file

**Q3: TTS silent or errors**
- Check whether the system has Chinese speech installed: Windows Settings → Time & language → Speech → Add voice
- `tts_worker.ps1` requires a system voice such as `zh-CN-XiaoxiaoNeural`; if missing, enable it in Windows "Speech" settings

**Q4: First run is slow (initial model load)**
- Symptom: First transcription of a 10.5s audio clip takes ~2.8s, including worker cold start
- Explanation: The tinyasr worker needs to load the model into memory on first use; subsequent calls reuse the cached model at ~1.4s
- After the first run, future transcriptions will not be affected by the cold start; to accelerate immediately, manually start `start.bat` to warm up the model

## Update & uninstall

**Update the plugin**

- **npm users**: run `npm update dsh-asr-voice` in the profile directory and restart DSH
- **source/mount users**: `git pull` then re-run `npm install ./dsh-asr-voice` (or `npm link`) and restart DSH
- **GitHub one-click**: send "Install https://github.com/CuillaUI/dsh-asr-voice as my plugin and restart DSH when done" to DSH

**Uninstall the plugin**

- **npm users**: run `npm uninstall dsh-asr-voice` in the profile directory, remove the dependency from `package.json`, and restart DSH
- **source users**: delete `node_modules\dsh-asr-voice` from the profile and clean up `package.json` entries
- **manual cleanup**: optionally remove `~/.dsh/storages/dsh-asr-voice/` logs and settings (keeping them will preserve the last configuration)

## Setup & verification

1. Add the config below to `cordis.patch.yml` and restart DSH
2. A microphone button should appear next to the composer; run "service check" in settings — 8790 should show online
3. Optional CLI smoke test:
   ```powershell
   curl.exe -s -F "file=@test_zh.wav" -F "model=tinyasr" http://127.0.0.1:8790/audio/transcriptions
   ```
   A response containing `text` means the transcription pipeline works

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

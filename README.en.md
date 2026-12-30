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
│  ├─ venv/                        # Python 3.12 venv for the tinyasr worker (must be rebuilt on a new machine)
│  └─ models/                      # zh/ar/vad model cache (~67MB, bundled, no download needed)
├─ tts_worker.ps1 / tts_wav.ps1    # system Chinese voice read-aloud scripts
└─ cordis.patch.yml                # DSH bundle patch
```

## Prerequisites (read before installing)

This plugin **does not bundle a Python interpreter**. The backend needs the following on the host machine. Since you already run DSH, you can simply paste the "First-time setup prompt" below into DSH and let it install everything for you.

| Item | Requirement | Why |
|---|---|---|
| OS | Windows 10/11 x64 | `start.bat` is a batch file; TTS uses `powershell.exe` + `System.Speech`. macOS/Linux are unsupported |
| DSH / Node | Working DSH (Node ≥ 20) | The plugin injects itself via `cordis.patch.yml`; restart DSH and the microphone button appears |
| Python | **Python 3.12 x64** (`py -3.12`) | Must match the bundled tinyasr extension ABI (`_native.pyd` is cp312); 3.11/3.13 will not work |
| Main interpreter packages | `fastapi`, `uvicorn`, `av`, `numpy`, `python-multipart` | `server.py` imports `av, numpy, fastapi` at startup, and FastAPI's `File/Form` endpoint requires `python-multipart` |
| Worker venv | `tinyasr==0.2.0`, `av>=19,<20`, `platformdirs>=4,<5`, `zhconv>=1.4` inside `tinyasr/venv` | The bundled venv's `pyvenv.cfg` points to the author's Python path and **must be rebuilt on a new machine**; `server.py` always launches `tinyasr_worker.py` with it |
| Models | `tinyasr/models/` containing `zh` (35.5MB), `ar` (29.8MB), `vad` (1.8MB) | Shipped with the package, no download needed; the worker is pointed at them via `TINYASR_CACHE`, default model `zh` (override with `TINYASR_MODEL`) |
| Port | `127.0.0.1:8790` free | Loopback only, audio never leaves the machine; a conflict breaks transcription |
| Read-aloud (optional) | Windows Chinese speech voice | Windows Settings → Time & language → Speech → Add voice. Without it, read-aloud is silent while transcription still works |
| Env var | `DSH_ASR_PYTHON` pointing to the `python.exe` with the packages above | Used when auto-starting 8790; `DSH_LOCAL_ASR_SCRIPT` is optional and defaults to `server.py` beside the plugin |

**Zero VRAM**: CPU-only transcription, no contention with local LLMs or ComfyUI.

## Installation

No dependency on `@handelxh/dsh-voice`. **Whichever method you choose, "First-time setup" is mandatory** — without it the microphone button appears but transcription fails because the Python backend cannot start.

### Method 1: paste the whole flow into DSH (easiest, recommended)

Paste this entire block into DSH. It installs the plugin, completes initialization, and verifies:

> Please install and initialize the dsh-asr-voice voice plugin (local voice input & read-aloud):
> 1. Run `npm install dsh-asr-voice` in my DSH profile directory; do not stop after installation.
> 2. Check that `py -3.12` works; if not, tell me to install Python 3.12 x64 (tick "Add Python to PATH") first — do not download or run an installer yourself.
> 3. In `~/.dsh/profiles/<profile>/node_modules/dsh-asr-voice`, run:
>    - `py -3.12 -m venv tinyasr\venv --clear`
>    - `.\tinyasr\venv\Scripts\python.exe -m pip install --only-binary=:all: "tinyasr==0.2.0" "av>=19,<20" "platformdirs>=4,<5" "zhconv>=1.4"`
>    - `py -3.12 -m pip install "fastapi" "uvicorn" "av>=19,<20" "numpy" "python-multipart"`
>    - Set the user-level environment variable `DSH_ASR_PYTHON` to the absolute path of `py -3.12`'s `python.exe`.
>    - Note: do not delete `tinyasr\models`; rebuilding the venv only touches `tinyasr\venv`.
> 4. Restart DSH and click "service check" in settings — "就绪（8790 tinyasr）" means ready.
> 5. Tell me whether the microphone button appears and 8790 is online; if it fails, paste the exact error message.

### Method 2: npm install yourself, then let DSH initialize

1. In the profile directory (`~/.dsh/profiles/<profile>/`), run:
   ```powershell
   npm install dsh-asr-voice
   ```
   Pulls the latest release from the npm registry into `node_modules`; the plugin lands in the profile's `package.json` dependencies
2. Restart DSH, then **paste this into DSH for initialization** (do not skip this step):
   > I already installed dsh-asr-voice with npm. Please finish its first-time setup (do not reinstall the plugin):
   > 1. Check that `py -3.12` works; if not, tell me to install Python 3.12 x64 (tick "Add Python to PATH").
   > 2. In `~/.dsh/profiles/<profile>/node_modules/dsh-asr-voice`, run:
   >    - `py -3.12 -m venv tinyasr\venv --clear`
   >    - `.\tinyasr\venv\Scripts\python.exe -m pip install --only-binary=:all: "tinyasr==0.2.0" "av>=19,<20" "platformdirs>=4,<5" "zhconv>=1.4"`
   >    - `py -3.12 -m pip install "fastapi" "uvicorn" "av>=19,<20" "numpy" "python-multipart"`
   >    - Set the user-level environment variable `DSH_ASR_PYTHON` to the absolute path of `py -3.12`'s `python.exe`.
   >    - Do not delete `tinyasr\models`.
   > 3. Restart DSH, click "service check" in settings, and confirm "就绪（8790 tinyasr）"; if it fails, send me the exact error.

### Method 3: DSH plugin market / GitHub direct install

- **Plugin market**: search for "dsh-asr-voice" (本地语音输入与朗读) in the DSH plugin market and click install; then paste the initialization prompt from "Method 2 step 2" into DSH
- **GitHub direct (no clone, no registry)**: run `npm install github:CuillaUI/dsh-asr-voice` in the profile directory; or paste "Install https://github.com/CuillaUI/dsh-asr-voice as my plugin, then complete its first-time setup and restart DSH" into DSH

### Method 4: fully manual installation

1. **Install Python 3.12 x64** from python.org, tick **Add Python to PATH**; verify `py -3.12 --version` prints 3.12.x (3.11/3.13 are incompatible with the bundled cp312 `_native.pyd`)
2. In PowerShell, `cd` into your DSH profile directory and run `npm install dsh-asr-voice`, then restart DSH so `cordis.patch.yml` takes effect
3. `cd` into `~/.dsh/profiles/<profile>/node_modules/dsh-asr-voice` and run the manual initialization commands below
4. Set `DSH_ASR_PYTHON` and restart DSH
5. Verify via "service check" showing "就绪（8790 tinyasr）", or run `.\start.bat` and smoke-test with curl

## First-time setup (mandatory after every install/update)

After installing the plugin, **paste the following into DSH** — it will rebuild the worker venv against your local Python 3.12, install the backend packages, and set `DSH_ASR_PYTHON`:

> Please finish the first-time setup for `~/.dsh/profiles/<profile>/node_modules/dsh-asr-voice`:
> 1. Check that `py -3.12` works; if not, tell me to install Python 3.12 x64 (tick "Add Python to PATH") — do not download or run an installer yourself.
> 2. In the plugin directory, run `py -3.12 -m venv tinyasr\venv --clear` to rebuild the worker venv (the shipped venv is bound to the author's Python path and cannot be reused).
> 3. In the rebuilt venv, run `tinyasr\venv\Scripts\python.exe -m pip install --only-binary=:all: "tinyasr==0.2.0" "av>=19,<20" "platformdirs>=4,<5" "zhconv>=1.4"` and verify `import tinyasr` succeeds.
> 4. Install the main backend dependencies for `py -3.12`: `py -3.12 -m pip install "fastapi" "uvicorn" "av>=19,<20" "numpy" "python-multipart"`.
> 5. Set the user-level environment variable `DSH_ASR_PYTHON` to the absolute path of `py -3.12`'s `python.exe` (restart DSH to pick it up).
> 6. Restart DSH and click "service check" in settings — "就绪（8790 tinyasr）" means setup is complete; if it fails, paste the exact error.

Equivalent manual commands (in the plugin directory, PowerShell; run line by line, stop at the first error and check Troubleshooting):

```powershell
# 0) Confirm Python 3.12 x64 (if "'py' is not recognized", install Python 3.12 with Add Python to PATH)
py -3.12 --version

# 1) Rebuild the worker venv (shipped venv is bound to the author's Python path; only touches venv, not models)
py -3.12 -m venv tinyasr\venv --clear

# 2) Install tinyasr and its runtime deps into the worker venv (--only-binary avoids compiling Rust/C extensions)
.\tinyasr\venv\Scripts\python.exe -m pip install --only-binary=:all: "tinyasr==0.2.0" "av>=19,<20" "platformdirs>=4,<5" "zhconv>=1.4"

# 2b) Verify worker deps (should print the tinyasr version with no error)
.\tinyasr\venv\Scripts\python.exe -c "import tinyasr, av, platformdirs, zhconv; print('worker deps ok')"

# 3) Install the 8790 server.py dependencies for the main interpreter (python-multipart is required by FastAPI File/Form)
py -3.12 -m pip install "fastapi" "uvicorn" "av>=19,<20" "numpy" "python-multipart"

# 3b) Verify main interpreter deps
py -3.12 -c "import fastapi, uvicorn, av, numpy, multipart; print('server deps ok')"

# 4) Set the user-level env var automatically to the current py -3.12 python.exe (restart DSH to pick it up)
[Environment]::SetEnvironmentVariable('DSH_ASR_PYTHON', (py -3.12 -c "import sys;print(sys.executable)"), 'User')

# 5) Start the backend manually to verify (pythonw hides the window; listens on 127.0.0.1:8790 only)
.\start.bat

# 6) Smoke test: JSON containing "text" means transcription works (replace test_zh.wav with any 16kHz mono WAV)
curl.exe -s -F "file=@test_zh.wav" -F "model=tinyasr" http://127.0.0.1:8790/audio/transcriptions
```

After verification, close the manually started backend (or restart DSH). Clicking the microphone then auto-starts 8790 via `DSH_ASR_PYTHON`.

> `tinyasr\models` ships with the package — **do not delete it**. Rebuilding the venv only touches `tinyasr\venv` and leaves the model cache intact.

## Troubleshooting

**Q1: No microphone button after installation**
- Restart DSH (the plugin is injected automatically by `cordis.patch.yml`; no manual config file is needed)
- Ensure the plugin lives in `~/.dsh/profiles/<profile>/node_modules/dsh-asr-voice` and is not disabled in the DSH plugin manager
- If using `npm link`, check which `node_modules` DSH loads; try `npm install ./dsh-asr-voice` (copy install) to rule out symlink issues

**Q2: "8790 转写服务拉起失败" on microphone click / service check shows 8790 offline**
- Finish "First-time setup" first: rebuild `tinyasr\venv` and install both dependency sets. The most common causes are the shipped venv bound to the author's Python path (`pyvenv.cfg` `home`) or `DSH_ASR_PYTHON` pointing to an interpreter missing `fastapi/uvicorn/av/numpy/python-multipart`
- Check port conflict: `netstat -ano | findstr :8790`; stop the occupying process or let it provide the 8790 service
- Inspect the host log: `~/.dsh/storages/dsh-asr-voice/logs/voice.log`
- Locate the exact error: with `DSH_ASR_PYTHON` set, run `py -3.12 server.py` in the plugin directory to see `ModuleNotFoundError` or other startup errors directly

**Q3: `py -3.12` says "not recognized" / wrong version**
- Install Python 3.12 x64 with **Add Python to PATH** checked, or call it by full path, e.g. `& "<Python312-install-dir>\python.exe" -m venv tinyasr\venv --clear`
- Must be 3.12.x: the bundled `tinyasr/_native.pyd` uses the cp312 ABI; 3.11/3.13 fail on `import tinyasr`

**Q4: pip errors / download timeout / `No matching distribution found for tinyasr`**
- Confirm 64-bit Python: `py -3.12 -c "import struct;print(struct.calcsize('P')*8)"` should print 64
- Try a mirror: `... -m pip install -i https://pypi.tuna.tsinghua.edu.cn/simple ...`; if behind a corporate proxy, check `HTTP_PROXY` / `HTTPS_PROXY`
- `tinyasr` ships wheels only; keep `--only-binary=:all:` and do not attempt a source build

**Q5: `import tinyasr` fails / worker exits immediately**
- Confirm the venv was rebuilt with `py -3.12 -m venv tinyasr\venv --clear` and pip was invoked via `.\tinyasr\venv\Scripts\python.exe`
- Confirm `tinyasr/venv/Lib/site-packages/tinyasr/_native.pyd` exists
- If you switched Python versions, delete `tinyasr\venv` and redo steps 1–2

**Q6: Empty or garbled transcript**
- Speech shorter than 450ms is treated as silence by VAD; speak longer
- CLI smoke test: `curl.exe -s -F "file=@test_zh.wav" -F "model=tinyasr" http://127.0.0.1:8790/audio/transcriptions`; JSON containing `text` means the pipeline works
- Chinese output is converted to Simplified Chinese with `zhconv`; set `TINYASR_MODEL=zh` if needed (already the default)

**Q7: TTS silent or errors**
- Check whether the system has Chinese speech installed: Windows Settings → Time & language → Speech → Add voice
- `tts_worker.ps1` uses Windows `System.Speech` with a `zh*` voice (prefers Huihui); without a Chinese voice pack, read-aloud is silent while transcription still works

**Q8: First run is slow (initial model load)**
- Symptom: first transcription of a 10.5s audio clip takes ~2.8s, including worker cold start
- Explanation: the tinyasr worker loads the model into memory once; subsequent calls reuse it at ~1.4s
- To warm up immediately, manually start `start.bat`

## Update & uninstall

**Update the plugin**

- **npm users**: run `npm update dsh-asr-voice` in the profile directory and restart DSH
- **source/mount users**: `git pull` then re-run `npm install ./dsh-asr-voice` (or `npm link`) and restart DSH
- **GitHub one-click**: send "Install https://github.com/CuillaUI/dsh-asr-voice as my plugin and restart DSH when done" to DSH
- ⚠️ **Re-run "First-time setup" after every update**: `npm update` overwrites `tinyasr\venv` with the shipped copy bound to the author's Python path. Rebuilding the venv only touches `tinyasr\venv` and leaves the `tinyasr\models` cache intact
- If an update changes the tinyasr version (`tinyasr_worker.py` or `models/`), adjust the `tinyasr==x.y.z` pin in the setup commands accordingly

**Uninstall the plugin**

- **npm users**: run `npm uninstall dsh-asr-voice` in the profile directory, remove the dependency from `package.json`, and restart DSH
- **source users**: delete `node_modules\dsh-asr-voice` from the profile and clean up `package.json` entries
- **manual cleanup**: optionally remove `~/.dsh/storages/dsh-asr-voice/` logs and settings (keeping them will preserve the last configuration)

## Verification

1. After restarting DSH, a microphone button should appear next to the composer
2. Run "service check" in settings — 8790 should show ready; the first microphone click auto-starts 8790 with `DSH_ASR_PYTHON`
3. Optional CLI smoke test:
   ```powershell
   curl.exe -s -F "file=@test_zh.wav" -F "model=tinyasr" http://127.0.0.1:8790/audio/transcriptions
   ```
   A response containing `text` means the transcription pipeline works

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

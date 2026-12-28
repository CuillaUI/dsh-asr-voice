---
display_name: 本地语音输入与朗读
display_name_en: Local Voice Input & Read-Aloud
description_zh: 为 DSH 添加浏览器录音、本机 tinyasr CPU 零显存转写与系统中文语音朗读。
description_en: Adds browser dictation via local tinyasr CPU transcription and system Chinese read-aloud to DSH.
author: CuillaUI
homepage: cuillaui.github.io
---

# dsh-asr-voice —— 自包含本地语音输入与朗读插件

[English](README.en.md)

为 DeepSeek Harness（DSH）提供语音输入与回复朗读：浏览器录音后由本机 `127.0.0.1:8790` 的 tinyasr CPU 模型转写，朗读使用 Windows 系统中文语音。全程回环通信，音频不出本机，**不占显存**。

社区插件，非 DeepSeek AI 官方产品。

## 功能

- 输入框右侧麦克风按钮：录音 → 16kHz WAV 编码 → VAD 断句 → 转写文本插入输入框（一次撤销）
- 对话模式：免手连续语音对话，说完自动发送，回复按需朗读，说话可打断朗读
- 每条助手回复末尾的「朗读」按钮，以及设置页「试听」
- 设置页：自动朗读新回复、对话模式朗读、允许说话打断、过滤口语填充词、断句等待、语言、语速、音色、服务检查
- 8790 服务不在线时自动 detached 拉起同目录 `server.py`，DSH 重启后无需手动启动

## 仓库结构（自包含）

```
dsh-asr-voice/
├─ index.js / client.js            # DSH 插件入口与浏览器端
├─ server.py / tinyasr_worker.py   # 8790 本地转写服务与 tinyasr 桥接 worker
├─ start.bat                       # 启动后端（隐藏窗口，8790）
├─ tinyasr/
│  ├─ venv/                        # tinyasr 专用 Python 环境
│  └─ models/                      # zh/ar/vad 模型缓存（约 88MB）
├─ tts_worker.ps1 / tts_wav.ps1    # 系统中文语音朗读脚本
└─ cordis.patch.yml                # DSH bundle patch
```

## 前置依赖

- 后端 `server.py` 需要 Python 环境安装 `fastapi`、`uvicorn`、`av`、`numpy`；`tinyasr\venv` 已随仓库提供（基于 Python 3.12，首次使用需在本机激活一次以修正 venv 绝对路径）
- 如用 `start.bat` 或自动拉起，设置环境变量 `DSH_ASR_PYTHON` 指向该 Python 解释器；`DSH_LOCAL_ASR_SCRIPT` 可选，默认同目录 `server.py`

## 安装

在 DSH 插件市场安装本插件，或以 `file:` / `link:` 方式挂载到 profile 的 `node_modules/dsh-asr-voice`。不依赖 `@handelxh/dsh-voice`。

## 配置

`~/.dsh/profiles/<profile>/cordis.patch.yml`：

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

浏览器设置保存在 `localStorage` 的 `dsh.asrVoice.v1`；Host 日志写 `~/.dsh/storages/dsh-asr-voice/logs`。

## 接口

| 路径 | 说明 |
|---|---|
| `POST /plugins/dsh-asr-voice/transcribe` | 收 `{wav, format, language}`，转写后返回 `{ok, text, language, duration, ms}` |
| `GET /plugins/dsh-asr-voice/health` | 探测 8790 与 TTS 状态 |
| `POST /plugins/dsh-asr-voice/warmup` | 探活并按需拉起 8790 |
| `POST /plugins/dsh-asr-voice/tts` | 合成 WAV base64（系统语音，分块朗读） |
| `POST /plugins/dsh-asr-voice/speak` / `speak-stop` | 常驻进程流式朗读与打断 |
| `GET /plugins/dsh-asr-voice/text` | 读取当前会话已完成的助手文本 |

## 许可

MIT。原前端结构源自 [@handelxh/dsh-voice](https://github.com/handelxh/dsh-voice)（MIT），已移除其 faster-whisper worker 并改为直连 8790、自带 TTS 脚本与 tinyasr 后端。

This project authorizes [DSH Plugin](https://dsh-plugin.org/) to list this repository and display its plugin information.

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

## 为什么用 tinyasr：与旧模型（faster-whisper large-v3）对比

本插件的前身转写走 GPU 上的 faster-whisper large-v3（dsh-local-asr 时代的 8790 服务），现已全部换成本仓库自带的 tinyasr CPU 模型：

| 维度 | 旧：faster-whisper large-v3 | 现：tinyasr |
|---|---|---|
| 运行设备 | GPU（CUDA） | 纯 CPU，零显存 |
| 显存占用 | 约 3.5GB 常驻（本仓库 `server.py` 注释口径） | 0 |
| 模型体积（磁盘） | 约 3GB（float16 权重） | 约 67MB（zh 35.5MB + ar 29.8MB + vad 1.8MB） |
| 转写速度 | GPU，模型懒加载常驻 | 本机实测：10.5s 音频首调约 2.8s（含 worker 冷启动），复用约 1.4s |
| 与本地大模型共存 | 挤占显存，与 8B/ComfyUI 等不能长期同驻 | 零显存，互不影响 |
| 精度定位 | 大模型，长音频/复杂场景更强 | 语音输入是短句、低并发场景，日常听写足够 |

取舍一句话：tinyasr 用约 1/50 的模型体积、零显存换掉了 3.5GB 常驻显存，对本插件「说话转输入框」的短句场景是净收益；速度为本机回环实测（`test_zh.wav`），large-v3 无同口径留档计时故不填数。

## 仓库结构（自包含）

```
dsh-asr-voice/
├─ index.js / client.js            # DSH 插件入口与浏览器端
├─ server.py / tinyasr_worker.py   # 8790 本地转写服务与 tinyasr 桥接 worker
├─ start.bat                       # 启动后端（隐藏窗口，8790）
├─ tinyasr/
│  ├─ venv/                        # tinyasr 专用 Python 环境
│  └─ models/                      # zh/ar/vad 模型缓存（约 67MB，实测）
├─ tts_worker.ps1 / tts_wav.ps1    # 系统中文语音朗读脚本
└─ cordis.patch.yml                # DSH bundle patch
```

## 前置依赖

- 后端 `server.py` 需要 Python 环境安装 `fastapi`、`uvicorn`、`av`、`numpy`；`tinyasr\venv` 已随仓库提供（基于 Python 3.12，首次使用需在本机激活一次以修正 venv 绝对路径）
- 如用 `start.bat` 或自动拉起，设置环境变量 `DSH_ASR_PYTHON` 指向该 Python 解释器；`DSH_LOCAL_ASR_SCRIPT` 可选，默认同目录 `server.py`

## 安装

不依赖 `@handelxh/dsh-voice`。四种方式任选其一：

**方式一：DSH 插件市场（推荐）**

1. 打开 DSH 的插件市场，搜索「本地语音输入与朗读」（dsh-asr-voice），点安装
2. 装完重启 DSH

**方式二：npm 安装**

1. 在 profile 目录（`~/.dsh/profiles/<profile>/`）下执行：
   ```powershell
   npm install dsh-asr-voice
   ```
   从 npm registry 拉最新版装进 `node_modules`，插件出现在 profile 的 `package.json` 依赖里
2. 装完重启 DSH

**方式三：源码挂载（想改代码用）**

1. 在 profile 目录（`~/.dsh/profiles/<profile>/`）下 clone（不写目标路径，默认在当前目录建 `dsh-asr-voice`；想放别处自行替换）：
   ```powershell
   git clone https://github.com/CuillaUI/dsh-asr-voice
   ```
2. 挂载到 profile 的 `node_modules`（同在第 1 步的目录里执行）：
   ```powershell
   npm install ./dsh-asr-voice   # file: 拷贝式，相对路径
   # 或用 npm link 保持软链，改源目录即生效
   ```

**方式四：GitHub 安装（不 clone，直接从 GitHub 装）**

1. 一条命令，在 profile 目录（`~/.dsh/profiles/<profile>/`）下执行：
   ```powershell
   npm install github:CuillaUI/dsh-asr-voice
   ```
   npm 直接拉 GitHub 仓库默认分支装进 `node_modules`，不需要先 clone、不经过 npm registry
2. **一句话安装（让 DSH 代劳）**：把这句话发给 DSH——
   > 把 https://github.com/CuillaUI/dsh-asr-voice 装成我的插件，装完重启 DSH

   DSH 会自己在 profile 里跑上面的 `npm install github:…` 并完成重启

**首次初始化（换机器必做一次）**

3. 在 clone 出来的 `dsh-asr-voice` 目录里激活随仓库提供的 tinyasr venv 一次，修正 venv 内的绝对路径：
   ```powershell
   .\tinyasr\venv\Scripts\activate
   ```
4. 设置环境变量 `DSH_ASR_PYTHON` 指向装有 `fastapi`、`uvicorn`、`av`、`numpy` 的 Python（8790 自动拉起用它）；也可不设，改为手动跑 `start.bat`

## 配置与验证

1. 按下节写入 `cordis.patch.yml`，重启 DSH
2. 输入框右侧应出现麦克风按钮；设置页点「服务检查」应显示 8790 在线
3. 命令行冒烟（可选）：
   ```powershell
   curl.exe -s -F "file=@test_zh.wav" -F "model=tinyasr" http://127.0.0.1:8790/audio/transcriptions
   ```
   返回含 `text` 即转写链路正常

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

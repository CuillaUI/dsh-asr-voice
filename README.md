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
│  ├─ venv/                        # tinyasr worker 专用 Python 3.12 环境（需按本机重建，见下）
│  └─ models/                      # zh/ar/vad 模型缓存（约 67MB，随包发布，无需下载）
├─ tts_worker.ps1 / tts_wav.ps1    # 系统中文语音朗读脚本
└─ cordis.patch.yml                # DSH bundle patch
```

## 前置依赖（安装前必看）

本插件**不打包 Python 解释器**，后端转写需要本机具备以下环境。因为使用者本来就运行 DSH，可以直接把下一节的「初始化指令」发给 DSH，让它替你逐项装好。

| 项目 | 要求 | 说明 |
|---|---|---|
| 操作系统 | Windows 10/11 x64 | `start.bat` 是批处理，TTS 走 `powershell.exe` + `System.Speech`；macOS/Linux 不可用 |
| DSH / Node | DSH 可正常运行（Node ≥ 20） | 插件由 `cordis.patch.yml` 自动注入，重启 DSH 即出现麦克风按钮 |
| Python | **Python 3.12 x64**（`py -3.12`） | 必须与随包 `tinyasr` 扩展ABI一致（`_native.pyd` 为 cp312）；3.11/3.13 不兼容 |
| 主解释器依赖 | `fastapi`、`uvicorn`、`av`、`numpy`、`python-multipart` | `server.py` 顶层 `import av, numpy, fastapi`，且 FastAPI 的 `File/Form` 端点必需 `python-multipart`；缺一即 8790 起不来 |
| worker 环境 | `tinyasr/venv` 装 `tinyasr==0.2.0`、`av>=19,<20`、`platformdirs>=4,<5`、`zhconv>=1.4` | 随包 venv 的 `pyvenv.cfg` 绑定了作者本机 Python 路径，**换机器必须按初始化指令重建**；`server.py` 固定用它跑 `tinyasr_worker.py` |
| 模型文件 | `tinyasr/models/` 下的 `zh`（35.5MB）、`ar`（29.8MB）、`vad`（1.8MB） | 已随包发布，无需额外下载；worker 通过 `TINYASR_CACHE` 指向该目录，默认模型 `zh`（可用 `TINYASR_MODEL` 覆盖） |
| 端口 | `127.0.0.1:8790` 空闲 | 只监听回环，音频不出本机；被占用会导致转写失败 |
| 朗读（可选） | Windows 中文语音包 | Windows 设置 → 时间和语言 → 语音 → 添加语音；未安装时仅朗读无声，转写不受影响 |
| 环境变量 | `DSH_ASR_PYTHON` 指向装好上述依赖的 `python.exe` | 8790 自动拉起时用它；`DSH_LOCAL_ASR_SCRIPT` 可选，默认同目录 `server.py` |

**零显存**：纯 CPU 转写，与本地大模型、ComfyUI 等不争抢显存。

## 安装

不依赖 `@handelxh/dsh-voice`。**无论用哪种方式，装完都必须做「首次初始化」**，否则转写后端起不来（麦克风按钮会出现，但点了会报错）。

### 方式一：把整段流程喂给 DSH（最省事，推荐）

把下面整段原样发给 DSH，它会依次完成安装、初始化和重启验证：

> 请帮我安装并初始化 dsh-asr-voice 语音插件（本地语音输入与朗读）：
> 1. 在我的 DSH profile 目录执行 `npm install dsh-asr-voice`，装完不要急着结束。
> 2. 检查 `py -3.12` 是否可用；若不可用，告诉我需要先安装 Python 3.12 x64（勾选 Add Python to PATH），不要自行下载安装器。
> 3. 在 `~/.dsh/profiles/<profile>/node_modules/dsh-asr-voice` 目录执行：
>    - `py -3.12 -m venv tinyasr\venv --clear`
>    - `.\tinyasr\venv\Scripts\python.exe -m pip install --only-binary=:all: "tinyasr==0.2.0" "av>=19,<20" "platformdirs>=4,<5" "zhconv>=1.4"`
>    - `py -3.12 -m pip install "fastapi" "uvicorn" "av>=19,<20" "numpy" "python-multipart"`
>    - 把用户级环境变量 `DSH_ASR_PYTHON` 设为 `py -3.12` 对应的 `python.exe` 绝对路径。
>    - 注意：`tinyasr\models` 不要删，重建 venv 只动 `tinyasr\venv`。
> 4. 重启 DSH，在设置页点「服务检查」，确认显示「就绪（8790 tinyasr）」。
> 5. 告诉我麦克风按钮是否出现、8790 是否在线；如果失败，把报错原文贴给我。

### 方式二：自己 npm 安装，再让 DSH 初始化

1. 在 profile 目录（`~/.dsh/profiles/<profile>/`）下执行：
   ```powershell
   npm install dsh-asr-voice
   ```
   从 npm registry 拉最新版装进 `node_modules`，插件出现在 profile 的 `package.json` 依赖里
2. 装完重启 DSH，然后**把下面这段话发给 DSH 做初始化**（这一步不能省）：
   > 我已经用 npm 安装了 dsh-asr-voice，请帮我完成首次初始化（不要重复安装插件）：
   > 1. 检查 `py -3.12` 是否可用；若不可用，提示我安装 Python 3.12 x64（勾选 Add Python to PATH）。
   > 2. 在 `~/.dsh/profiles/<profile>/node_modules/dsh-asr-voice` 下执行：
   >    - `py -3.12 -m venv tinyasr\venv --clear`
   >    - `.\tinyasr\venv\Scripts\python.exe -m pip install --only-binary=:all: "tinyasr==0.2.0" "av>=19,<20" "platformdirs>=4,<5" "zhconv>=1.4"`
   >    - `py -3.12 -m pip install "fastapi" "uvicorn" "av>=19,<20" "numpy" "python-multipart"`
   >    - 把用户级环境变量 `DSH_ASR_PYTHON` 设为 `py -3.12` 对应的 `python.exe` 绝对路径。
   >    - 不要删除 `tinyasr\models`。
   > 3. 重启 DSH，点设置页「服务检查」，确认显示「就绪（8790 tinyasr）」；失败就把报错原文发给我。

### 方式三：DSH 插件市场 / GitHub 直装

- **插件市场**：在 DSH 插件市场搜索「本地语音输入与朗读」（dsh-asr-voice）点安装；装完按「方式二第 2 步」把初始化提示词发给 DSH
- **GitHub 直装（不 clone，不经 registry）**：在 profile 目录执行 `npm install github:CuillaUI/dsh-asr-voice`；或把「把 https://github.com/CuillaUI/dsh-asr-voice 装成我的插件，并接着按首次初始化流程帮我初始化，最后重启 DSH」发给 DSH 代劳

### 方式四：完全手动安装（不用 DSH 代劳）

适合自己控制每一步的情况，按顺序执行：

1. **装 Python 3.12 x64**：从 python.org 下载 3.12 x64 安装器，安装时勾选 **Add Python to PATH**；验证 `py -3.12 --version` 输出 3.12.x（3.11/3.13 与随包 `_native.pyd` 的 cp312 ABI 不兼容）
2. **装插件**：在 PowerShell 进入 DSH profile 目录，执行 `npm install dsh-asr-voice`，然后重启 DSH 一次让 `cordis.patch.yml` 生效
3. **重建 worker venv**：进入 `~/.dsh/profiles/<profile>/node_modules/dsh-asr-voice`，执行下面的命令（详细解释见「首次初始化」）
4. **设 `DSH_ASR_PYTHON` 并重启 DSH**
5. **验证**：设置页「服务检查」显示「就绪（8790 tinyasr）」，或执行 `.\start.bat` 后用 curl 冒烟

## 首次初始化（每次安装/更新后必做）

安装完插件后，**把下面这段话发给 DSH**，它会按本机 Python 3.12 重建 worker 环境、装齐后端依赖并设好 `DSH_ASR_PYTHON`：

> 请为 `~/.dsh/profiles/<profile>/node_modules/dsh-asr-voice` 完成首次初始化：
> 1. 确认 `py -3.12` 可用；若没有，先提示我安装 Python 3.12 x64（勾选 Add Python to PATH），不要自行下载安装器。
> 2. 在插件目录执行 `py -3.12 -m venv tinyasr\venv --clear` 重建 worker venv（随包 venv 绑定作者本机路径，不能直接激活）。
> 3. 在重建的 venv 里执行 `tinyasr\venv\Scripts\python.exe -m pip install --only-binary=:all: "tinyasr==0.2.0" "av>=19,<20" "platformdirs>=4,<5" "zhconv>=1.4"`，验证 `import tinyasr` 成功。
> 4. 给 `py -3.12` 安装主后端依赖：`py -3.12 -m pip install "fastapi" "uvicorn" "av>=19,<20" "numpy" "python-multipart"`。
> 5. 把环境变量 `DSH_ASR_PYTHON` 设为 `py -3.12` 对应的 `python.exe` 绝对路径（用户级，重启 DSH 生效）。
> 6. 重启 DSH，在设置页点「服务检查」，显示「就绪（8790 tinyasr）」即完成；失败请贴出报错原文。

手动执行等价命令（在插件目录，PowerShell，逐行执行、任一行报错就先按「常见问题」排查）：

```powershell
# 0) 确认 Python 3.12 x64 可用（若报 "'py' 不是内部或外部命令"，先装 Python 3.12 并勾选 Add Python to PATH）
py -3.12 --version

# 1) 重建 worker venv（随包 venv 绑定作者本机路径，必须 --clear；只动 venv，不碰 models）
py -3.12 -m venv tinyasr\venv --clear

# 2) 给 worker venv 装 tinyasr 及运行依赖（--only-binary 避免本机编译 Rust/C 扩展）
.\tinyasr\venv\Scripts\python.exe -m pip install --only-binary=:all: "tinyasr==0.2.0" "av>=19,<20" "platformdirs>=4,<5" "zhconv>=1.4"

# 2b) 验证 worker 依赖（应打印 tinyasr 版本 0.2.0，无报错）
.\tinyasr\venv\Scripts\python.exe -c "import tinyasr, av, platformdirs, zhconv; print('worker deps ok')"

# 3) 给主解释器装 8790 server.py 的依赖（python-multipart 是 FastAPI File/Form 端点必需项）
py -3.12 -m pip install "fastapi" "uvicorn" "av>=19,<20" "numpy" "python-multipart"

# 3b) 验证主解释器依赖
py -3.12 -c "import fastapi, uvicorn, av, numpy, multipart; print('server deps ok')"

# 4) 设置用户级环境变量（用命令自动取当前 py -3.12 的 python.exe 绝对路径，重启 DSH 生效）
[Environment]::SetEnvironmentVariable('DSH_ASR_PYTHON', (py -3.12 -c "import sys;print(sys.executable)"), 'User')

# 5) 手动启动后端验证（pythonw 隐藏窗口，只听 127.0.0.1:8790）
.\start.bat

# 6) 冒烟测试：返回含 text 的 JSON 即转写链路正常（若提示找不到 test_zh.wav，用任意 16kHz 单声道 WAV 替换）
curl.exe -s -F "file=@test_zh.wav" -F "model=tinyasr" http://127.0.0.1:8790/audio/transcriptions
```

验证通过后关掉手动启动的后端（或重启 DSH），之后点麦克风时 `index.js` 会自动用 `DSH_ASR_PYTHON` 拉起 8790。

> `tinyasr\models` 已随包发布，**不要删除**；重建 venv 只动 `tinyasr\venv`，不会影响模型缓存。

## 常见问题与排障

**Q1：安装后没有麦克风按钮**
- 确认已重启 DSH（插件由 `cordis.patch.yml` 自动注入，无需手写配置文件）
- 确认插件位于 `~/.dsh/profiles/<profile>/node_modules/dsh-asr-voice` 且未被 DSH 插件管理页禁用
- 若用了 `npm link` 软链，确认 DSH 加载的是当前 profile 的 `node_modules`；可用 `npm install ./dsh-asr-voice` 拷贝式安装排除软链问题

**Q2：点麦克风报错「8790 转写服务拉起失败」/ 服务检查显示 8790 未就绪**
- 先按「首次初始化」跑完两套依赖，最常见原因是随包 venv 绑定作者本机路径（`pyvenv.cfg` 的 `home`）或 `DSH_ASR_PYTHON` 指向缺依赖的解释器
- 检查端口占用：`netstat -ano | findstr :8790`；若有其他进程占用，结束它或改由其提供 8790 服务
- 看 Host 日志：`~/.dsh/storages/dsh-asr-voice/logs/voice.log`
- 手动定位报错：设置 `DSH_ASR_PYTHON` 后在插件目录执行 `py -3.12 server.py`，控制台会直接打印 `ModuleNotFoundError` 等具体缺项

**Q3：`py -3.12` 提示「不是内部或外部命令」/ `py -3.12 --version` 不对**
- 安装 Python 3.12 x64 时勾选 **Add Python to PATH**；或用完整路径调用，如 `& "<Python312安装目录>\python.exe" -m venv tinyasr\venv --clear`
- 版本必须是 3.12.x：随包 `tinyasr/_native.pyd` 是 cp312 ABI，3.11/3.13 会 `import tinyasr` 失败

**Q4：pip 安装报错 / 下载超时 / `No matching distribution found for tinyasr`**
- 确认 Python 是 **64 位**（`py -3.12 -c "import struct;print(struct.calcsize('P')*8)"` 应为 64）
- 换国内镜像重试：`... -m pip install -i https://pypi.tuna.tsinghua.edu.cn/simple ...`；若公司在代理后，检查 `HTTP_PROXY` / `HTTPS_PROXY`
- `tinyasr` 只发行 wheel，务必保留 `--only-binary=:all:`，不要尝试从源码编译

**Q5：`import tinyasr` 失败 / worker 启动即退出**
- 确认 venv 是用 `py -3.12 -m venv tinyasr\venv --clear` 重建的，且是由 `.\tinyasr\venv\Scripts\python.exe` 执行的 pip
- 确认 `tinyasr/venv/Lib/site-packages/tinyasr/_native.pyd` 存在
- 若换过 Python 版本，删掉 `tinyasr\venv` 后重跑第 1、2 步

**Q6：转写返回空文本或结果乱码**
- 麦克风输入过短会被 VAD 判为静音，确保说话时长 > 450ms
- 命令行冒烟：`curl.exe -s -F "file=@test_zh.wav" -F "model=tinyasr" http://127.0.0.1:8790/audio/transcriptions`；返回含 `text` 即链路正常
- 中文结果由 worker 用 `zhconv` 转简体；若模型默认不是中文，可设环境变量 `TINYASR_MODEL=zh`（默认即 `zh`）

**Q7：TTS 朗读无声音或报错**
- 检查系统是否安装中文语音：Windows 设置 → 时间和语言 → 语音 → 添加语音
- `tts_worker.ps1` 使用 Windows `System.Speech` 的 `zh*` 语音（优先 Huihui）；未装语音包时朗读无声，转写不受影响

**Q8：首次使用很慢（首调卡顿）**
- 现象：首次转写 10.5s 音频约需 2.8s，含 worker 冷启动
- 解释：tinyasr worker 需要首次加载模型至内存，随后复用将恢复 ~1.4s 水平
- 对策：首次使用后的后续转写将不再受冷启动影响；如需立即加速，可手动启动 `start.bat` 预热模型

## 更新与卸载

**更新插件**

- **npm 安装用户**：在 profile 目录下执行 `npm update dsh-asr-voice` 并重启 DSH
- **源码/挂载用户**：`git pull` 后重新 `npm install ./dsh-asr-voice`（或 `npm link`）并重启 DSH
- **GitHub 一键**：发送“把 https://github.com/CuillaUI/dsh-asr-voice 更新成我的插件，并重启 DSH”给 DSH
- ⚠️ **更新后必须重跑「首次初始化」**：`npm update` 会用包内文件覆盖 `tinyasr\venv`，把你在本机重建好的 venv 换回绑定作者路径的旧副本；重建 venv 只动 `tinyasr\venv`，不影响 `tinyasr\models` 模型缓存
- 若更新涉及 tinyasr 升级（`tinyasr_worker.py` 或 `models/` 变动），按新版本 README 的初始化命令同步调整 `tinyasr==x.y.z` 版本约束

**卸载插件**

- **npm 用户**：在 profile 目录下执行 `npm uninstall dsh-asr-voice`，删除 `package.json` 中的依赖项，重启 DSH
- **源码用户**：删除 profile 中的 `node_modules\dsh-asr-voice` 及 `package.json` 中的相关依赖
- **手动清理**：删除 `~/.dsh/storages/dsh-asr-voice/` 下的日志与设置（可选，保留即可延续上次设置）

## 验证

1. 重启 DSH 后，输入框右侧应出现麦克风按钮
2. 设置页点「服务检查」应显示「就绪（8790 tinyasr）」；首次点麦克风会自动用 `DSH_ASR_PYTHON` 拉起 8790
3. 命令行冒烟（可选）：
   ```powershell
   curl.exe -s -F "file=@test_zh.wav" -F "model=tinyasr" http://127.0.0.1:8790/audio/transcriptions
   ```
   返回含 `text` 即转写链路正常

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

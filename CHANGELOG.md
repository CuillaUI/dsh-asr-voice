# CHANGELOG

## 未发布（纯文档改动，随下次代码改动一并发布）

- README.md / README.en.md 新增「tinyasr vs 旧模型（faster-whisper large-v3）对比」小节：设备、显存、模型体积、实测速度、共存与精度定位；模型缓存体积按实测修正为约 67MB（原写约 88MB）。
- README.md / README.en.md 安装章节从一句话扩写为完整步骤：市场安装 / npm 安装 / 源码挂载 / GitHub 直装（`npm install github:…` + 发给 DSH 的一句话安装短语）四种方式、换机器首次初始化（venv 激活 + DSH_ASR_PYTHON）、配置后的验证与冒烟测试。
- README.md / README.en.md 不再暴露本机绝对路径：`D:\Programs\…` 全部改为相对路径（clone 不带目标路径、`npm install ./dsh-asr-voice`、`.\tinyasr\venv\Scripts\activate`）。

## 1.0.0

- 从 `@handelxh/dsh-voice` 前端瘦身整合为自有语音按钮模块：浏览器录音、16kHz WAV 编码、VAD 断句、自动发送、系统中文语音朗读。
- 移除插件自带的 faster-whisper worker，转写统一 HTTP 调用 `127.0.0.1:8790`（tinyasr CPU，零显存）；`ensureAsrServer()` 在 8790 缺失时 detached 拉起 `server.py`。
- 将 `tts_worker.ps1` / `tts_wav.ps1` 收进本插件根目录，日志独立到 `~/.dsh/storages/dsh-asr-voice/logs`，不再依赖旧插件目录。
- 设置页 `/health` 改为真实探测 8790，`/warmup` 改为探活并按需拉起服务。
- 补齐 npm / GitHub 发布文档：`repository`、`publishConfig`、位图图标 `icon-256.png`、`screenshots.json`、README frontmatter 六字段、`README.en.md`、dsh-plugin.org 授权声明。
- 合并为单一自包含包 `dsh-asr-voice`：`server.py`、`tinyasr_worker.py`、`start.bat`、`tinyasr/` 与插件代码同目录；自动拉起改按同目录推导 `server.py`，`server.py` 经 `TINYASR_CACHE` 显式传递模型目录，清除源码/文档里的本机绝对路径。

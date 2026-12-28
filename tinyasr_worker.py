#!/usr/bin/env python3
r"""tinyasr 常驻转写 worker：与 dsh-voice stt_worker.py 同一 JSON 行协议。

为什么单独成文件：tinyasr 装在项目内独立 venv（tinyasr\venv），本包的
主服务跑在带 fastapi/uvicorn/av/numpy 的 Python 环境，两边 Python 互不 import；主服务以子进程
方式拉起本脚本，模型只加载一次，之后逐行收发请求。模型缓存也收进项目内
（tinyasr\models），靠 main() 里的 platformdirs 补丁重定向。

协议：启动先发 {"ready": true}；之后每行输入 {"id","wav","language"}，
每行输出 {"id","text","language","duration"} 或 {"id","error"}。
"""

import json  # JSON 行协议的编解码
import os  # 读环境变量（模型 ID、线程数）
import platformdirs  # 其 user_cache_path 要在 import tinyasr 前打补丁重定向缓存目录
import sys  # stdin/stdout 行协议
import wave  # 读 WAV 头拿时长（tinyasr 不回传时长，自己算）
from pathlib import Path  # 缓存目录补丁需返回 Path 对象（与 platformdirs 原行为同型）


def load_wav_duration(path):  # 打开 WAV 数帧算秒数，只读头不读数据
    with wave.open(path, "rb") as handle:  # wave 是标准库，venv 里无需额外依赖
        return handle.getnframes() / handle.getframerate()  # 帧数 / 采样率 = 秒


def emit(payload):  # 输出一行 JSON 并立即 flush（协议要求：必须逐行可读）
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")  # ensure_ascii=False 保中文原文
    sys.stdout.flush()  # 不 flush 的话主服务会一直等不到这行


def main() -> int:
    model_id = os.environ.get("TINYASR_MODEL", "zh")  # 默认中文模型，可用环境变量覆盖
    try:  # 线程数非法时回落到 1，不让 worker 因配置起不来
        threads = int(os.environ.get("TINYASR_THREADS", "1"))  # 默认单线程，tinyasr 要求 1~64
    except ValueError:
        threads = 1
    threads = max(1, min(64, threads))  # 夹进 [1,64]：tinyasr 构造参数硬校验范围
    TINYASR_CACHE = os.environ.get("TINYASR_CACHE") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "tinyasr", "models")  # 模型缓存随包内 tinyasr\
    platformdirs.user_cache_path = lambda app, *args, **kwargs: Path(TINYASR_CACHE)  # 重定向缓存目录到项目内（保持 Path 类型）
    from tinyasr import Model  # 延迟 import：worker 启动失败也能打出协议错误

    try:
        model = Model(model_id, threads=threads)  # 常驻实例：模型只加载一次
    except Exception as error:  # noqa: BLE001 - 协议要求：致命错误也要发一行 JSON
        emit({"error": f"{type(error).__name__}: {error}", "fatal": True})  # fatal 触发主服务放弃
        return 1  # 非零退出码，主服务据此判定 worker 起不来

    emit({"ready": True, "model": model_id})  # 就绪信号：主服务收到才发第一条请求
    for raw in sys.stdin:  # 逐行读请求，直到 EOF（主服务关闭管道即退出）
        line = raw.strip()  # 去掉换行与空白
        if line == "":  # 空行跳过（协议容错）
            continue
        request_id = None  # 每条请求带回 id，响应才能对上号
        try:
            request = json.loads(line)  # 解析请求行
            request_id = request.get("id")  # 先取 id，失败时错误行也能带上
            if request.get("ping") is True:  # 心跳请求：回 pong 不转写
                emit({"id": request_id, "pong": True})  # 主服务可用来探活
                continue
            wav_path = str(request["wav"])  # 主服务落好的临时 WAV 路径
            requested = request.get("language")  # 语言参数：zh/en/auto
            language = requested if isinstance(requested, str) and requested not in ("", "auto") else None  # auto/空 = 让 tinyasr 自检（tinylid）
            if language == "zh":  # tinyasr 的 zh 模型只认 zh-Hans/zh-Hant，OpenAI 口径的 zh 映射过去
                language = "zh-Hans"  # 简体为主；调用方传 zh-Hant 时原样保留
            try:
                result = model.transcribe(wav_path, language=language)  # 转写：文件路径直传
            except ValueError as error:  # 模型不支持该语言码（如 zh 模型拒 en）：退化为自动检测
                if "unsupported language" not in str(error):  # 其他 ValueError 按原样抛出
                    raise
                result = model.transcribe(wav_path, language=None)  # tinylid 自动判语种兜底
            text = result.text.strip()  # 去首尾空白
            detected = str(result.pieces[0].language) if result.pieces else "unknown"  # 首块语言码，如 zh-Hans
            if detected.startswith("zh") and text:  # 中文结果统一转简体（zhconv 幂等）
                try:
                    import zhconv  # venv 已装；缺失不阻断转写

                    text = zhconv.convert(text, "zh-cn")  # 繁体残留统一转简体
                except Exception:  # noqa: BLE001 - 转写主流程不能因简繁转换挂掉
                    pass
            emit(  # 协议响应：text/language/duration 与 OpenAI 兼容口径对齐
                {
                    "id": request_id,
                    "text": text,
                    "language": detected.split("-")[0],  # zh-Hans → zh，OpenAI 兼容口径
                    "duration": round(load_wav_duration(wav_path), 2),  # 自己算：tinyasr 不回传
                }
            )
        except Exception as error:  # noqa: BLE001 - 单条失败不杀 worker，主服务继续用
            emit({"id": request_id, "error": f"{type(error).__name__}: {error}"})  # 错误也走协议行
    return 0  # EOF：主服务主动关闭，正常退出


if __name__ == "__main__":  # 直接运行入口（主服务 spawn 的就是这个文件）
    raise SystemExit(main())  # 协议 worker 惯例：退出码交给 main

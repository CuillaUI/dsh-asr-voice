#!/usr/bin/env python3
"""dsh-asr-voice 本地后端：OpenAI 兼容 /audio/transcriptions，单一 tinyasr CPU 轻量后端。

为什么只有一条路：本机语音输入走 127.0.0.1:8790，回环免密钥、音频不出本机；
tinyasr INT4 模型约 35MB、零显存，替代了原先占 3.5GB 显存的 whisper-large-v3 A 路。
模型只加载一次，常驻复用（tinyasr_worker.py 跑在项目内独立 venv）。
"""

import asyncio  # 上传解码与转写放线程池，避免阻塞事件循环
import json  # 与 tinyasr worker 通信的 JSON 行协议
import os  # 环境变量与临时路径
import subprocess  # 拉起 tinyasr venv 里的常驻 worker 子进程
import wave  # 把解码出的 PCM 写成 16kHz WAV 喂给 tinyasr worker

import av  # PyAV 解码任意容器（wav/mp3/m4a 等），video 环境自带
import numpy as np  # 承载解码出的 float32 PCM
from fastapi import FastAPI, File, Form, UploadFile  # OpenAI 兼容 multipart 端点
from fastapi.responses import JSONResponse

TARGET_RATE = 16000  # tinyasr 固定 16kHz 输入，多采样率统一重采样
TINYASR_PYTHON = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tinyasr", "venv", "Scripts", "python.exe")
TINYASR_WORKER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tinyasr_worker.py")
TINYASR_MODELS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tinyasr", "models")  # 模型缓存随包内 tinyasr\
TINYASR_DEFAULT_MODEL = os.environ.get("TINYASR_MODEL", "zh")  # 未指定语言时默认中文模型
TINYASR_READY_TIMEOUT = 60  # worker 就绪等待上限（秒）；保留供运维参考

app = FastAPI(title="dsh-asr-voice")
_tiny = None  # 懒加载的 tinyasr worker 子进程；None 表示还没拉起
_tiny_lock = asyncio.Lock()  # worker 是单线程行协议，并发请求串行化避免行交错


def _decode_upload(upload: UploadFile) -> np.ndarray:
    """把上传的音频容器解码为 16kHz 单声道 float32 数组（wav/mp3/m4a/webm 等通吃）。"""
    tmp_path = os.path.join(os.environ.get("TEMP", "."), f"asr-{os.getpid()}-{upload.filename or 'audio'}")
    try:
        with open(tmp_path, "wb") as out:  # 分块写，避免大文件一次性进内存
            while chunk := upload.file.read(1024 * 1024):
                out.write(chunk)
        container = av.open(tmp_path)
        resampler = av.AudioResampler(format="fltp", layout="mono", rate=TARGET_RATE)
        chunks = []
        for frame in container.decode(audio=0):  # 只取音轨
            for resampled in resampler.resample(frame):
                chunks.append(resampled.to_ndarray().ravel().astype(np.float32))
        audio = np.concatenate(chunks) if chunks else np.zeros(0, dtype=np.float32)
        if audio.size == 0:
            raise ValueError("音频为空或无可解码音轨")
        return audio
    finally:
        try:  # 无论成败都清临时文件（AGENTS.md：中间文件用完即清）
            os.unlink(tmp_path)
        except OSError:
            pass


def _write_wav(path: str, audio: np.ndarray) -> None:
    """float32 PCM → 16-bit WAV：tinyasr worker 只收文件路径，不收字节流。"""
    pcm = (audio * 32768.0).clip(-32768, 32767).astype(np.int16)  # 量化回 int16 并防溢出
    with wave.open(path, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(TARGET_RATE)
        out.writeframes(pcm.tobytes())


def _spawn_tiny_worker(model_id: str) -> subprocess.Popen:
    """拉起 tinyasr venv 的常驻 worker 并等到就绪行；起不来抛异常。"""
    # 把同包 tinyasr\models 传给 worker，避免依赖其相对 cwd
    env = {**os.environ, "PYTHONIOENCODING": "utf-8", "TINYASR_MODEL": model_id, "TINYASR_CACHE": TINYASR_MODELS}
    proc = subprocess.Popen(
        [TINYASR_PYTHON, TINYASR_WORKER],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        text=True, encoding="utf-8", env=env,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),  # 静默后台跑，不弹黑窗
    )
    line = proc.stdout.readline()  # 阻塞等就绪行（子进程内加载模型，几秒）
    try:
        message = json.loads(line)
    except ValueError:
        raise RuntimeError(f"tinyasr worker 启动失败: {line[:200]}") from None
    if message.get("ready") is not True:
        raise RuntimeError(f"tinyasr worker 未就绪: {line[:200]}")
    return proc


async def _ensure_tiny(model_id: str) -> subprocess.Popen:
    """懒加载 tinyasr worker：首次请求才拉起，之后常驻复用（双检锁）。"""
    global _tiny
    if _tiny is not None and _tiny.poll() is None:  # poll() None = 子进程还活着
        return _tiny
    async with _tiny_lock:
        if _tiny is not None and _tiny.poll() is None:
            return _tiny
        _tiny = await asyncio.to_thread(_spawn_tiny_worker, model_id)
        return _tiny


def _tiny_call(proc: subprocess.Popen, wav_path: str, language: str | None) -> dict:
    """向 worker 发一条转写请求并读回协议响应行（调用方须持 _tiny_lock）。"""
    proc.stdin.write(json.dumps({"id": 1, "wav": wav_path, "language": language}) + "\n")
    proc.stdin.flush()  # 不 flush worker 收不到
    response = json.loads(proc.stdout.readline())
    if "error" in response:  # worker 单条失败：转成服务端异常，由 FastAPI 变 500
        raise RuntimeError(response["error"])
    return response


@app.post("/audio/transcriptions")
async def transcriptions(
    file: UploadFile = File(...),  # 插件 multipart 的 file 字段
    model: str = Form("tinyasr"),  # OpenAI 兼容字段；只认 tinyasr 系列，其余一律归一到默认模型
    language: str = Form(""),  # 空/auto = 自动检测
    prompt: str = Form(""),  # OpenAI 兼容字段，本机忽略
    response_format: str = Form("json"),  # verbose_json 时附加字段兼容调用方
):
    audio = await asyncio.to_thread(_decode_upload, file)
    lowered = model.lower().replace(":", "-")  # 兼容 tinyasr-zh / tinyasr:zh 两种写法
    model_id = lowered[7:].lstrip("-") if lowered.startswith("tinyasr") else ""
    model_id = model_id or TINYASR_DEFAULT_MODEL  # 空或旧 whisper 名都落到 tinyasr 默认模型
    proc = await _ensure_tiny(model_id)
    tmp_path = os.path.join(os.environ.get("TEMP", "."), f"tiny-{os.getpid()}-{file.filename or 'audio'}.wav")
    try:
        await asyncio.to_thread(_write_wav, tmp_path, audio)
        async with _tiny_lock:  # worker 单线程行协议，调用串行化防交错
            result = await asyncio.to_thread(_tiny_call, proc, tmp_path, language or None)
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
    if response_format == "verbose_json":
        result["task"] = "transcribe"
    return JSONResponse(result)


if __name__ == "__main__":  # 直接 python server.py 启动（start.bat 走这条路径）
    import uvicorn  # video 环境自带

    uvicorn.run(app, host="127.0.0.1", port=8790, log_level="warning")  # 只听回环：不出本机

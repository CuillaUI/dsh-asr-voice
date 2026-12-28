#!/usr/bin/env python3
"""用本机 Qwen3-VL-8B（127.0.0.1:8090）看本地图片，输出中文描述。"""
import base64  # 图片转 data URI
import json  # OpenAI 兼容请求体
import sys  # 命令行参数
import urllib.request  # 标准库 HTTP，无需额外依赖

DEFAULT_QUESTION = "用中文简明描述这张图的内容，逐条列出所有文字与数字。"  # 默认问题


def main() -> int:
    if len(sys.argv) < 2:  # 至少给图片路径
        print("用法: look.py <图片路径> [问题]", file=sys.stderr)
        return 2
    path = sys.argv[1]  # 本地图片绝对路径
    question = sys.argv[2] if len(sys.argv) > 2 else DEFAULT_QUESTION  # 可选自定义问题
    with open(path, "rb") as f:  # 读图片二进制
        b64 = base64.b64encode(f.read()).decode("ascii")  # base64 编码进 data URI
    body = {  # OpenAI chat/completions 格式；llama-server 原生支持 image_url
        "model": "qwen3-vl-8b",  # 与 vision-router localOllama.model 一致
        "messages": [{"role": "user", "content": [
            {"type": "text", "text": question},  # 文本指令
            {"type": "image_url", "image_url": {"url": "data:image/png;base64," + b64}},  # 内嵌图片
        ]}],
        "max_tokens": 1024,  # 描述足够，防止过长
        "temperature": 0.1,  # 低随机性，忠实于图片内容
    }
    req = urllib.request.Request(  # 发往本地 8090
        "http://127.0.0.1:8090/v1/chat/completions",
        data=json.dumps(body).encode("utf-8"),  # UTF-8 请求体
        headers={"Content-Type": "application/json"},  # JSON 类型
    )
    with urllib.request.urlopen(req, timeout=180) as resp:  # 首次加载模型可能较慢
        out = json.load(resp)  # 解析响应
    print(out["choices"][0]["message"]["content"])  # 输出视觉模型描述
    return 0


if __name__ == "__main__":  # 直接运行入口
    raise SystemExit(main())  # 退出码交给 main

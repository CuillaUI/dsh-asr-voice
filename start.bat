@echo off
rem dsh-asr-voice 后端启动：pythonw 隐藏窗口，只听回环 127.0.0.1:8790
rem 解释器路径可由 DSH_ASR_PYTHON 指定；默认用 PATH 中的 pythonw.exe。
setlocal
if "%DSH_ASR_PYTHON%"=="" (
  set "ASR_PYTHONW=pythonw.exe"
) else (
  set "ASR_PYTHONW=%DSH_ASR_PYTHON:python.exe=pythonw.exe%"
)
start "" /B "%ASR_PYTHONW%" "%~dp0server.py"
endlocal

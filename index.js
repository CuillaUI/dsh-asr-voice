/**
 * Host half for dsh-asr-voice (self-contained local voice entry).
 *
 * The browser records a WAV clip and posts it here; the Host forwards it to
 * the local 8790 server and returns the transcript.
 * Read-aloud uses the Windows Chinese voice via the bundled TTS scripts.
 * Nothing leaves the machine; no dependency on @handelxh/dsh-voice.
 */

import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-asr-voice'

const TRANSCRIBE_PATH = '/plugins/dsh-asr-voice/transcribe'
// 本地补丁（2026-12-28）：STT 不再 spawn 常驻 worker——转写统一走 8790
// （见下方 transcribe 的 fetch 调用），避免 large-v3 常驻显存；旧 startWorker 已删除。
const HEALTH_PATH = '/plugins/dsh-asr-voice/health'
const WARMUP_PATH = '/plugins/dsh-asr-voice/warmup'
const SPEAK_PATH = '/plugins/dsh-asr-voice/speak'
const SPEAK_STOP_PATH = '/plugins/dsh-asr-voice/speak-stop'
const TEXT_PATH = '/plugins/dsh-asr-voice/text'
const TTS_PATH = '/plugins/dsh-asr-voice/tts'
const LOG_PATH = '/plugins/dsh-asr-voice/log'
// 语音播报脚本收进本插件根目录，不再引用已禁用的 @handelxh/dsh-voice
const TTS_SCRIPT = fileURLToPath(new URL('./tts_worker.ps1', import.meta.url))
const TTS_WAV_SCRIPT = fileURLToPath(new URL('./tts_wav.ps1', import.meta.url))
// 日志独立到本插件目录，不再共用旧 dsh-voice 的存储路径
const LOG_DIR = path.join(os.homedir(), '.dsh', 'storages', 'dsh-asr-voice', 'logs')
const MAX_BODY_BYTES = 40 * 1024 * 1024
const TTS_IDLE_MS = 20 * 60 * 1000
const WEB_SERVER_KEYS = ['webServer', 'httpServer']

/** @param {import('node:http').ServerResponse} res @param {number} status @param {unknown} body */
function sendJson(res, status, body) {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(text),
  })
  res.end(text)
}

/**
 * @param {import('node:http').IncomingMessage} req
 * @param {number} limit
 */
function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    req.on('data', (chunk) => {
      total += chunk.length
      if (total > limit) {
        reject(new Error(`request body exceeds ${limit} bytes`))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  // Assistant reply text per Session and Turn, captured from committed
  // assistant/message events so read-aloud never depends on client internals.
  const assistantTexts = new Map()
  const completedTurns = new Map()

  ctx.on('session/event', (session, event) => {
    if (event === null || event === undefined || event.type !== 'assistant/message') return
    const sessionId = typeof session?.id === 'string' ? session.id : ''
    if (sessionId === '') return
    const turn = event.data?.turn
    const content = Array.isArray(event.data?.message?.content) ? event.data.message.content : []
    const parts = []
    for (const block of content) {
      if (block !== null && block !== undefined && block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') {
        parts.push(block.text)
      }
    }
    const text = parts.join('\n').trim()
    if (text === '') return
    let turns = assistantTexts.get(sessionId)
    if (turns === undefined) {
      turns = new Map()
      assistantTexts.set(sessionId, turns)
    }
    turns.set(String(turn), text)
    if (turns.size > 120) {
      const oldest = turns.keys().next().value
      turns.delete(oldest)
    }
  })

  ctx.on('session/event', (session, event) => {
    if (event === null || event === undefined || event.type !== 'turn/end') return
    const sessionId = typeof session?.id === 'string' ? session.id : ''
    if (sessionId === '') return
    let done = completedTurns.get(sessionId)
    if (done === undefined) {
      done = new Set()
      completedTurns.set(sessionId, done)
    }
    done.add(String(event.data?.turn))
    if (done.size > 120) {
      const oldest = done.values().next().value
      done.delete(oldest)
    }
  })
  let lastError = ''
  let lastMs = 0
  let requests = 0

  // 本地补丁（2026-12-28）：点麦克风时确保 8790 在线——
  // DSH 重启不会带起 8790，服务缺了语音转写全失败；缺失时自动拉起（detached，存活过插件重启）。
  let asrStarting = null // 进行中的拉起任务：防并发重复 spawn
  const probeAsr = () => new Promise((resolve) => { // 探测 8790 是否已监听
    const probe = net.connect({ host: '127.0.0.1', port: 8790 }, () => { probe.destroy(); resolve(true) })
    probe.on('error', () => resolve(false)) // ECONNREFUSED = 服务不在
  })
  const ensureAsrServer = () => {
    if (asrStarting !== null) return asrStarting // 已在拉起中：并发请求复用同一 Promise
    asrStarting = (async () => {
      if (await probeAsr()) return true // 已在跑：直接转写
      // 后端位置由运行环境提供，不在源码里写死本机绝对路径：
      // DSH_ASR_PYTHON 指向带 fastapi/uvicorn/av/numpy 的解释器，DSH_LOCAL_ASR_SCRIPT 指向 server.py。
      // 默认按「server.py 与插件同目录」推导，适配自包含单包布局。
      const asrPython = process.env.DSH_ASR_PYTHON || 'python'
      const asrScript = process.env.DSH_LOCAL_ASR_SCRIPT ||
        path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'server.py')
      if (!fs.existsSync(asrScript)) {
        lastError = '8790 未在线，且未找到同目录 server.py（请设置 DSH_LOCAL_ASR_SCRIPT 或手动启动 8790）'
        return false
      }
      const child = spawn(asrPython, [asrScript], {
        cwd: path.dirname(asrScript), // server.py 内的 tinyasr 相对路径以自身目录为基准        detached: true, // 脱离插件进程：插件重启后 8790 继续活
        stdio: 'ignore',
        windowsHide: true, // 不弹黑窗
      })
      child.unref() // 插件不等待它退出
      for (let i = 0; i < 60; i += 1) { // 最多等约 42 秒（服务冷启动 + tinyasr 加载）
        await new Promise((resolve) => setTimeout(resolve, 700))
        if (await probeAsr()) return true // 就绪：放行转写
      }
      return false // 拉不起来：按失败上报（日志可见）
    })()
    asrStarting.finally(() => { asrStarting = null }) // 完成后清引用，允许下次再拉
    return asrStarting
  }

  const transcribe = async (wavPath, language = 'auto') => {
    const started = Date.now()
    requests += 1
    // 本地补丁（2026-12-28）：转写统一走 8790 tinyasr，
    // 不再 spawn 常驻 worker——避免 large-v3 常驻显存；语音输入链路保持可用。
    const asrOk = await ensureAsrServer() // 点麦克风即拉起 8790（不在时）
    if (!asrOk) {
      lastMs = Date.now() - started
      lastError = '8790 转写服务拉起失败'
      return { ok: false, error: lastError, ms: lastMs }
    }
    try {
      const form = new FormData()  // Node 18+ 内置 FormData/Blob，无需依赖
      const bytes = fs.readFileSync(wavPath)  // 插件已落好的 WAV 文件
      form.append('file', new Blob([bytes]), path.basename(wavPath))
      form.append('model', 'tinyasr')  // 8790 唯一后端：tinyasr CPU 轻量
      form.append('language', language === 'auto' ? '' : language)  // auto 传空让服务自检
      const response = await fetch('http://127.0.0.1:8790/audio/transcriptions', {
        method: 'POST',  // OpenAI 兼容端点，回环免密钥
        body: form,  // 必须带 multipart body：漏传会导致 8790 返回 422
      })
      if (!response.ok) throw new Error(`8790 responded ${response.status}: ${(await response.text()).slice(0, 200)}`)
      const result = await response.json()  // {text, language, duration}
      lastMs = Date.now() - started
      lastError = ''
      return { ok: true, text: result.text, language: result.language, duration: result.duration, ms: lastMs }
    } catch (error) {
      lastMs = Date.now() - started
      lastError = String(error)
      return { ok: false, error: lastError, ms: lastMs }
    }
  }

  const synthWav = (text, rate, language, outPath) => new Promise((resolve) => {
    const child = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', TTS_WAV_SCRIPT,
      '-TextB64', Buffer.from(text, 'utf8').toString('base64'),
      '-Rate', String(rate),
      '-Lang', language,
      '-OutPath', outPath,
    ], { windowsHide: true })
    let stderr = ''
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      finish({ ok: false, error: 'speech synthesis timed out' })
    }, 60000)
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 2000) stderr = stderr.slice(-2000)
    })
    child.on('error', (error) => {
      clearTimeout(timer)
      finish({ ok: false, error: String(error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) {
        finish({ ok: false, error: stderr.trim() || `speech synthesis exited with ${String(code)}` })
        return
      }
      try {
        const size = fs.statSync(outPath).size
        finish(size > 100 ? { ok: true } : { ok: false, error: 'synthesized file is empty' })
      } catch (error) {
        finish({ ok: false, error: String(error) })
      }
    })
  })
  // ------------------------------------------------------------ speech output

  let tts = null
  let ttsIdleTimer = null

  const stopTts = (reason = 'idle') => {
    if (ttsIdleTimer !== null) {
      clearTimeout(ttsIdleTimer)
      ttsIdleTimer = null
    }
    const current = tts
    tts = null
    if (current === null) return
    try {
      current.child.stdin.write(JSON.stringify({ cmd: 'quit' }) + '\n')
    } catch {
      // ignore
    }
    try {
      current.child.kill()
    } catch {
      // ignore
    }
    void reason
  }

  const scheduleTtsIdle = () => {
    if (ttsIdleTimer !== null) clearTimeout(ttsIdleTimer)
    ttsIdleTimer = setTimeout(() => stopTts('idle'), TTS_IDLE_MS)
    if (typeof ttsIdleTimer.unref === 'function') ttsIdleTimer.unref()
  }

  const ensureTts = () => new Promise((resolve) => {
    if (tts !== null && tts.ready) {
      resolve({ ok: true, voice: tts.voice })
      return
    }
    if (tts !== null) {
      resolve({ ok: false, error: 'tts worker is starting' })
      return
    }
    let settled = false
    let stdout = ''
    let stderr = ''
    const child = spawn('powershell.exe', [
      '-NoLogo', '-NoProfile', '-NonInteractive', '-STA', '-ExecutionPolicy', 'Bypass', '-File', TTS_SCRIPT,
    ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    const state = { child, ready: false, voice: '' }
    tts = state
    const finish = (result) => {
      if (!settled) {
        settled = true
        resolve(result)
      }
    }
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8')
      let index = stdout.indexOf('\n')
      while (index >= 0) {
        const line = stdout.slice(0, index).trim()
        stdout = stdout.slice(index + 1)
        index = stdout.indexOf('\n')
        if (line === '') continue
        try {
          const message = JSON.parse(line)
          if (message.ready === true) {
            state.ready = true
            state.voice = typeof message.voice === 'string' ? message.voice : ''
            finish({ ok: true, voice: state.voice })
          }
        } catch {
          // ignore non-JSON lines
        }
      }
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > 2000) stderr = stderr.slice(-2000)
    })
    child.on('error', (error) => {
      finish({ ok: false, error: String(error) })
      if (tts === state) tts = null
    })
    child.on('close', (code) => {
      finish({ ok: false, error: stderr.trim() || `tts worker exited with ${String(code)}` })
      if (tts === state) tts = null
    })
  })

  const speak = (text, rate) => {
    if (tts === null || !tts.ready) return { ok: false, error: 'tts worker is not ready' }
    try {
      tts.child.stdin.write(JSON.stringify({
        cmd: 'speak',
        textB64: Buffer.from(text, 'utf8').toString('base64'),
        rate,
      }) + '\n')
      scheduleTtsIdle()
      return { ok: true }
    } catch (error) {
      return { ok: false, error: String(error) }
    }
  }

  const stopSpeak = () => {
    if (tts === null) return { ok: true }
    try {
      tts.child.stdin.write(JSON.stringify({ cmd: 'stop' }) + '\n')
    } catch {
      // ignore
    }
    scheduleTtsIdle()
    return { ok: true }
  }
  const registerRoutes = (server) => {
    const disposal = []
    disposal.push(server.register({
      kind: 'exact',
      method: 'GET',
      path: HEALTH_PATH,
      handler: async (req, res) => {
        // 健康检查直接探测 8790，避免用无关 python 依赖误报「未就绪」
        const ok = await probeAsr()
        sendJson(res, 200, {
          ok,
          pythonOk: ok,
          ttsAlive: tts !== null && tts.ready,
          ttsVoice: tts !== null ? tts.voice : '',
          requests,
          lastMs,
          lastError,
        })
      },
    }))
    disposal.push(server.register({
      kind: 'exact',
      method: 'POST',
      path: WARMUP_PATH,
      handler: async (req, res) => {
        // 预热即探活并按需拉起 8790（同点麦克风的自愈逻辑）
        const ok = await ensureAsrServer()
        const ready = ok ? { ok: true } : { ok: false, error: '8790 转写服务拉起失败' }
        sendJson(res, ready.ok ? 200 : 500, ready)
      },
    }))
    disposal.push(server.register({
      kind: 'exact',
      method: 'GET',
      path: TEXT_PATH,
      handler: async (req, res) => {
        const rejection = ctx.get('connection')?.requestRejection?.(req)
        if (rejection !== undefined) {
          sendJson(res, rejection, { error: rejection === 503 ? 'authentication unavailable' : 'unauthorized' })
          return
        }
        let url
        try {
          url = new URL(req.url ?? '/', 'http://127.0.0.1')
        } catch {
          sendJson(res, 400, { error: 'bad request' })
          return
        }
        const sessionId = url.searchParams.get('sessionId') ?? ''
        const turn = url.searchParams.get('turn') ?? ''
        const turns = assistantTexts.get(sessionId)
        const keys = turns === undefined ? [] : Array.from(turns.keys())
        const latestTurn = keys.length > 0 ? keys[keys.length - 1] : ''
        const effectiveTurn = turn === '' ? latestTurn : turn
        const text = turns === undefined ? '' : turns.get(effectiveTurn) ?? ''
        const done = completedTurns.get(sessionId)
        const complete = done === undefined ? false : done.has(effectiveTurn)
        sendJson(res, 200, { text, turn: effectiveTurn, done: complete })
      },
    }))
    disposal.push(server.register({
      kind: 'exact',
      method: 'POST',
      path: LOG_PATH,
      handler: async (req, res) => {
        let body
        try {
          body = await readBody(req, 64 * 1024)
        } catch {
          res.writeHead(204)
          res.end()
          return
        }
        try {
          fs.mkdirSync(LOG_DIR, { recursive: true })
          const line = `${new Date().toISOString()} ${body.toString('utf8').slice(0, 12000)}\n`
          fs.appendFileSync(path.join(LOG_DIR, 'voice.log'), line)
        } catch {
          // Logging must never break the caller.
        }
        res.writeHead(204)
        res.end()
      },
    }))
    disposal.push(server.register({
      kind: 'exact',
      method: 'POST',
      path: TTS_PATH,
      handler: async (req, res) => {
        const rejection = ctx.get('connection')?.requestRejection?.(req)
        if (rejection !== undefined) {
          sendJson(res, rejection, { error: rejection === 503 ? 'authentication unavailable' : 'unauthorized' })
          return
        }
        let body
        try {
          body = await readBody(req, 256 * 1024)
        } catch (error) {
          sendJson(res, 413, { error: String(error && error.message ? error.message : error) })
          return
        }
        let parsed
        try {
          parsed = JSON.parse(body.toString('utf8'))
        } catch {
          sendJson(res, 400, { error: 'invalid JSON body' })
          return
        }
        const text = typeof parsed.text === 'string' ? parsed.text.trim() : ''
        if (text === '') {
          sendJson(res, 400, { error: 'text is required' })
          return
        }
        const rate = typeof parsed.rate === 'number' ? Math.round((parsed.rate - 1) * 10) : 0
        const language = typeof parsed.language === 'string' && parsed.language !== '' ? parsed.language : 'auto'
        const tempDir = path.join(os.tmpdir(), 'dsh-voice')
        fs.mkdirSync(tempDir, { recursive: true })
        const outPath = path.join(tempDir, `${Date.now()}-${Math.random().toString(36).slice(2)}.wav`)
        const result = await synthWav(text, rate, language, outPath)
        if (!result.ok) {
          sendJson(res, 500, { error: result.error })
          return
        }
        try {
          const buffer = fs.readFileSync(outPath)
          sendJson(res, 200, { wav: buffer.toString('base64'), bytes: buffer.length })
        } finally {
          try { fs.unlinkSync(outPath) } catch { /* ignore */ }
        }
      },
    }))
    disposal.push(server.register({
      kind: 'exact',
      method: 'POST',
      path: SPEAK_PATH,
      handler: async (req, res) => {
        const rejection = ctx.get('connection')?.requestRejection?.(req)
        if (rejection !== undefined) {
          sendJson(res, rejection, { error: rejection === 503 ? 'authentication unavailable' : 'unauthorized' })
          return
        }
        let body
        try {
          body = await readBody(req, 1024 * 1024)
        } catch (error) {
          sendJson(res, 413, { error: String(error && error.message ? error.message : error) })
          return
        }
        let parsed
        try {
          parsed = JSON.parse(body.toString('utf8'))
        } catch {
          sendJson(res, 400, { error: 'invalid JSON body' })
          return
        }
        const text = typeof parsed.text === 'string' ? parsed.text.trim() : ''
        if (text === '') {
          sendJson(res, 400, { error: 'text is required' })
          return
        }
        const ready = await ensureTts()
        if (!ready.ok) {
          sendJson(res, 503, { error: ready.error })
          return
        }
        const rate = typeof parsed.rate === 'number' ? parsed.rate : 1
        const result = speak(text, Math.round((rate - 1) * 10))
        sendJson(res, result.ok ? 200 : 500, { ...result, voice: ready.voice })
      },
    }))
    disposal.push(server.register({
      kind: 'exact',
      method: 'POST',
      path: SPEAK_STOP_PATH,
      handler: async (req, res) => {
        const rejection = ctx.get('connection')?.requestRejection?.(req)
        if (rejection !== undefined) {
          sendJson(res, rejection, { error: rejection === 503 ? 'authentication unavailable' : 'unauthorized' })
          return
        }
        sendJson(res, 200, stopSpeak())
      },
    }))
    disposal.push(server.register({
      kind: 'exact',
      method: 'POST',
      path: TRANSCRIBE_PATH,
      handler: async (req, res) => {
        const rejection = ctx.get('connection')?.requestRejection?.(req)
        if (rejection !== undefined) {
          sendJson(res, rejection, { error: rejection === 503 ? 'authentication unavailable' : 'unauthorized' })
          return
        }
        let body
        try {
          body = await readBody(req)
        } catch (error) {
          sendJson(res, 413, { error: String(error && error.message ? error.message : error) })
          return
        }
        let parsed
        try {
          parsed = JSON.parse(body.toString('utf8'))
        } catch {
          sendJson(res, 400, { error: 'invalid JSON body' })
          return
        }
        const encoded = typeof parsed.wav === 'string' ? parsed.wav : ''
        if (encoded === '') {
          sendJson(res, 400, { error: 'wav (base64) is required' })
          return
        }
        const buffer = Buffer.from(encoded, 'base64')
        if (buffer.length < 128) {
          sendJson(res, 400, { error: 'recording is empty' })
          return
        }
        const tempDir = path.join(os.tmpdir(), 'dsh-voice')
        fs.mkdirSync(tempDir, { recursive: true })
        const wavPath = path.join(tempDir, `${Date.now()}-${Math.random().toString(36).slice(2)}.wav`)
        fs.writeFileSync(wavPath, buffer)
        try {
          const result = await transcribe(wavPath, typeof parsed.language === 'string' && parsed.language !== '' ? parsed.language : 'auto')
          if (!result.ok) {
            ctx.logger?.warn?.(`dsh-asr-voice: transcribe failed: ${result.error}`) // 本地补丁：失败留日志，不再静默
            sendJson(res, 500, { error: result.error })
            return
          }
          sendJson(res, 200, result)
        } finally {
          try {
            fs.unlinkSync(wavPath)
          } catch {
            // ignore
          }
        }
      },
    }))
    return () => {
      for (const dispose of disposal) {
        try { dispose?.() } catch { /* ignore */ }
      }
    }
  }

  const webServer = () => {
    for (const key of WEB_SERVER_KEYS) {
      const server = ctx.get(key)
      if (server !== undefined && server !== null) return server
    }
    return undefined
  }

  const install = () => {
    const server = webServer()
    if (server === undefined) return undefined
    try {
      return registerRoutes(server)
    } catch (error) {
      ctx.logger?.warn?.(`dsh-asr-voice: route registration failed: ${String(error)}`)
      return undefined
    }
  }

  if (typeof ctx.effect === 'function') {
    ctx.effect(() => {
      let dispose = undefined
      let retry = null
      const start = () => {
        if (dispose !== undefined) return
        dispose = install()
        if (dispose === undefined) retry = setTimeout(start, 300)
      }
      start()
      return () => {
        if (retry !== null) clearTimeout(retry)
        stopTts('dispose')
        try { dispose?.() } catch { /* ignore */ }
      }
    }, 'dsh-asr-voice: routes')
  } else {
    install()
  }
}

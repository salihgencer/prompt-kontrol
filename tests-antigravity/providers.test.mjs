import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  PROVIDER_ORDER,
  detectProviders,
  findExecutable,
  resolveSpawnCommand,
  reviewWithProviders,
} from '../scripts/lib/providers.mjs'
import { agySays } from './fake-agy.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLEAR = { language: 'tr', open: [], quality: 92, impact: 88, risky: false, suggestion: '' }
const OPEN = {
  language: 'tr',
  open: ['Hangi hata?'],
  quality: 35,
  impact: 45,
  risky: false,
  suggestion: 'Login ekranında [şifre doğrulama hatasını] düzelt.',
}

function makeFakeBinDir(bins) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-bin-'))
  for (const [name, jsBody] of Object.entries(bins)) {
    const file = path.join(dir, name)
    fs.writeFileSync(file, `#!${process.execPath}\n${jsBody}\n`, { mode: 0o755 })
  }
  return dir
}

describe('detectProviders & findExecutable', () => {
  test('PROVIDER_ORDER claude -> agy -> codex sırasındadır ve opencode içermez', () => {
    assert.deepEqual(PROVIDER_ORDER, ['claude', 'agy', 'codex'])
    const dir = makeFakeBinDir({ codex: '', agy: '', opencode: '' })
    try {
      const env = { PATH: dir }
      assert.deepEqual(detectProviders(env), ['agy', 'codex'])
      assert.equal(findExecutable('claude', env), null)
      assert.equal(findExecutable('agy', env), path.join(dir, 'agy'))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('macOS/Linux GUI dar PATH durumunda HOME altındaki standart dizinlerden claude ve agy yi bulur', () => {
    const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-home-'))
    const emptyPath = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-empty-path-'))
    try {
      const localBin = path.join(fakeHome, '.local', 'bin')
      const agyBin = path.join(fakeHome, '.antigravity', 'bin')
      fs.mkdirSync(localBin, { recursive: true })
      fs.mkdirSync(agyBin, { recursive: true })
      const claudeFile = path.join(localBin, 'claude')
      const agyFile = path.join(agyBin, 'agy')
      fs.writeFileSync(claudeFile, '#!/bin/sh\n', { mode: 0o755 })
      fs.writeFileSync(agyFile, '#!/bin/sh\n', { mode: 0o755 })

      const env = { PATH: emptyPath, HOME: fakeHome, PROMPT_KONTROL_NO_SYSTEM_PATHS: '1' }
      assert.equal(findExecutable('claude', env), claudeFile)
      assert.equal(findExecutable('agy', env), agyFile)
      assert.deepEqual(detectProviders(env), ['claude', 'agy'])
    } finally {
      fs.rmSync(fakeHome, { recursive: true, force: true })
      fs.rmSync(emptyPath, { recursive: true, force: true })
    }
  })
})

describe('reviewWithProviders', () => {
  test('claude varsa öncelikli olarak --model sonnet ve PROMPT_KONTROL_INTERNAL=1 ile çalışır', async () => {
    const capture = path.join(os.tmpdir(), `pk-cap-${randomUUID()}.json`)
    const dir = makeFakeBinDir({
      claude: `
        const fs = require('node:fs')
        let buf = ''
        process.stdin.setEncoding('utf8')
        process.stdin.on('data', c => buf += c)
        process.stdin.on('end', () => {
          fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify({
            argv: process.argv.slice(2),
            stdin: buf,
            internal: process.env.PROMPT_KONTROL_INTERNAL,
            cwd: process.cwd(),
            pathIncludesNode: (process.env.PATH || '').includes(${JSON.stringify(path.dirname(process.execPath))}),
          }))
          process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))})
        })
      `,
      agy: agySays(OPEN),
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\nuser: merhaba\n</conversation>',
        prompt: 'testleri çalıştır',
        env: { PATH: dir },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'claude')
      assert.deepEqual(res.verdict, CLEAR)

      const logged = JSON.parse(fs.readFileSync(capture, 'utf8'))
      assert.equal(logged.internal, '1')
      assert.equal(logged.pathIncludesNode, true)
      assert.equal(fs.realpathSync(logged.cwd), fs.realpathSync(os.tmpdir()))
      assert.ok(logged.stdin.includes('testleri çalıştır'))
      const modelIdx = logged.argv.indexOf('--model')
      assert.equal(logged.argv[modelIdx + 1], 'sonnet')
      assert.ok(logged.argv.includes('--no-session-persistence'))
      // Kişinin hook, MCP ve araçları denetçide çalışmaz.
      assert.ok(logged.argv.includes('--safe-mode'))
      assert.equal(logged.argv[logged.argv.indexOf('--tools') + 1], '')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
      fs.rmSync(capture, { force: true })
    }
  })

  test('claude yoksa agy (--model gemini-4-neon-high) -> codex sırasıyla yedeklenir', async () => {
    const capture = path.join(os.tmpdir(), `pk-agy-${randomUUID()}.json`)
    const dirAgy = makeFakeBinDir({
      agy: agySays(OPEN, `require('node:fs').writeFileSync(${JSON.stringify(capture)}, JSON.stringify({ argv: process.argv.slice(2), prompt }))`),
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'hatayı düzelt',
        env: { PATH: dirAgy },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'agy')
      assert.deepEqual(res.verdict, OPEN)
      const { argv, prompt } = JSON.parse(fs.readFileSync(capture, 'utf8'))
      const valueOf = flag => argv[argv.indexOf(flag) + 1]
      // Komut satırını bilgisayardaki herkes görebilir: metin orada olmaz.
      assert.ok(prompt.includes('hatayı düzelt'))
      assert.equal(argv.join(' ').includes('hatayı düzelt'), false)
      assert.equal(valueOf('--model'), 'gemini-4-neon-high')
      assert.equal(valueOf('--input-format'), 'stream-json')
      assert.equal(valueOf('--output-format'), 'stream-json')
      assert.ok(argv.includes('--disable-slash-commands'))
      // Kişi bütün izinleri açmış olsa da denetçi komut çalıştıramaz, dosya açamaz. `*` kuralını agy yok sayıyor.
      const { toolPermission, permissions } = JSON.parse(valueOf('--settings'))
      assert.equal(toolPermission, 'request-review')
      assert.deepEqual(permissions.deny, ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'])
    } finally {
      fs.rmSync(dirAgy, { recursive: true, force: true })
      fs.rmSync(capture, { force: true })
    }

    const dirCodex = makeFakeBinDir({
      codex: `
        let buf = ''
        process.stdin.setEncoding('utf8')
        process.stdin.on('data', c => buf += c)
        process.stdin.on('end', () => {
          if (!buf.includes('hatayı düzelt')) process.exit(2)
          if (process.argv[2] !== 'exec' || process.argv.at(-1) !== '-') process.exit(3)
          if (!process.argv.includes('--skip-git-repo-check')) process.exit(4)
          process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))})
        })
      `,
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'hatayı düzelt',
        env: { PATH: dirCodex },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'codex')
      assert.deepEqual(res.verdict, CLEAR)
    } finally {
      fs.rmSync(dirCodex, { recursive: true, force: true })
    }
  })

  test('claude hata veya bozuk JSON döndürürse agy (gemini-4-neon-high) yedeğine düşer', async () => {
    const dir = makeFakeBinDir({
      claude: `
        process.stdin.resume()
        process.stdin.on('end', () => {
          process.stderr.write('model unavailable')
          process.exit(1)
        })
      `,
      agy: agySays(CLEAR),
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'tamam yap',
        env: { PATH: dir },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'agy')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('hiçbir CLI kurulu değilse (yalnızca opencode varsa bile) no_cli döner', async () => {
    const dir = makeFakeBinDir({
      opencode: `process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))})`,
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'selam',
        env: { PATH: dir },
      })
      assert.equal(res.status, 'no_cli')
      assert.deepEqual(res.tried, [])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('zaman aşımında takılan CLI sonlandırılır ve failed + hata detayı döner', async () => {
    const dir = makeFakeBinDir({
      agy: `setTimeout(() => {}, 30000)`,
    })
    try {
      const start = Date.now()
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'bekle',
        timeoutMs: 250,
        env: { PATH: dir },
      })
      const elapsed = Date.now() - start
      assert.equal(res.status, 'failed')
      assert.deepEqual(res.tried, ['agy'])
      assert.ok(Array.isArray(res.errors) && res.errors[0].includes('timeout'))
      assert.ok(elapsed < 2000, `Expected quick timeout, got ${elapsed}ms`)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('kabuk meta karakterleri kabuk çalıştırmadan olduğu gibi iletilir', async () => {
    const marker = path.join(os.tmpdir(), `pk-pwn-${randomUUID()}`)
    const payload = `$(touch ${marker}) \`touch ${marker}\` "quotes" 'single'`
    const dir = makeFakeBinDir({
      agy: agySays(CLEAR, `if (!prompt.includes(${JSON.stringify(payload)})) process.exit(5)`),
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: payload,
        env: { PATH: dir },
      })
      assert.equal(res.status, 'ok')
      assert.equal(fs.existsSync(marker), false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
      fs.rmSync(marker, { force: true })
    }
  })

  test('PROMPT_KONTROL_PROVIDER ve model ortam değişkenleri çalışır', async () => {
    const dir = makeFakeBinDir({
      agy: agySays(CLEAR, `if (process.argv[process.argv.indexOf('--model') + 1] !== 'gemini-helium-low') process.exit(9)`),
      claude: `
        process.stdin.resume()
        process.stdin.on('end', () => process.stdout.write(${JSON.stringify(JSON.stringify(OPEN))}))
      `,
    })
    try {
      const res1 = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'test',
        env: { PATH: dir, PROMPT_KONTROL_PROVIDER: 'agy', PROMPT_KONTROL_AGY_MODEL: 'gemini-helium-low' },
      })
      assert.equal(res1.status, 'ok')
      assert.equal(res1.provider, 'agy')
      assert.deepEqual(res1.verdict, CLEAR)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('PROMPT_KONTROL_PROVIDER tanınmazsa hiçbir sağlayıcıya bir şey gitmez', async () => {
    const dir = makeFakeBinDir(
      Object.fromEntries(PROVIDER_ORDER.map(name => [name, `require('node:fs').writeFileSync(__dirname + '/cagrildi', '')`])),
    )
    try {
      for (const name of ['cluade', 'claude,codex']) {
        const res = await reviewWithProviders({ context: '', prompt: 'test', env: { PATH: dir, PROMPT_KONTROL_PROVIDER: name } })
        assert.equal(res.status, 'unknown_provider')
        assert.deepEqual(res.tried, [])
        assert.ok(res.errors[0].includes(name))
      }
      assert.equal(fs.existsSync(path.join(dir, 'cagrildi')), false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('agy 0 ile çıksa da sonucu yoksa veya hatalıysa kontrol başarısız sayılır', async () => {
    const line = one => `${JSON.stringify(one)}\n`
    const failed = { event: 'result', result: { status: 'ERROR', response: JSON.stringify(CLEAR), error: 'quota exceeded' } }
    for (const [out, error] of [
      ['', 'agy: no result'],
      [JSON.stringify(CLEAR), 'agy: no result'],
      [line({ event: 'init', init: {} }), 'agy: no result'],
      [line(failed), 'agy: ERROR: quota exceeded'],
      [line({ event: 'result', result: { status: 'SUCCESS', response: 'Bir plan hazırladım.' } }), 'agy: invalid-json'],
    ]) {
      const dir = makeFakeBinDir({ agy: `process.stdin.resume(); process.stdin.on('end', () => process.stdout.write(${JSON.stringify(out)}))` })
      try {
        const res = await reviewWithProviders({ context: '', prompt: 'test', env: { PATH: dir } })
        assert.equal(res.status, 'failed')
        assert.deepEqual(res.errors, [error])
      } finally {
        fs.rmSync(dir, { recursive: true, force: true })
      }
    }
  })

  test('SIGTERM yakalayan takılı CLI SIGKILL ile gerçekten sonlandırılır', async () => {
    const pidFile = path.join(os.tmpdir(), `pk-sigkill-${randomUUID()}.pid`)
    const dir = makeFakeBinDir({
      agy: `
        const fs = require('node:fs')
        process.on('SIGTERM', () => {})
        fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid))
        setTimeout(() => {}, 30000)
      `,
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'bekle',
        // Yoğun makinede de sahte CLI açılıp PID yazabilsin.
        timeoutMs: 1500,
        env: { PATH: dir },
      })
      assert.equal(res.status, 'failed')
      assert.deepEqual(res.tried, ['agy'])
      const pid = Number(fs.readFileSync(pidFile, 'utf8'))
      let alive = true
      try {
        process.kill(pid, 0)
      } catch {
        alive = false
      }
      assert.equal(alive, false, `Expected child PID ${pid} to be terminated by SIGKILL`)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
      fs.rmSync(pidFile, { force: true })
    }
  })

  /** Runs the hook with an `agy` that is a wrapper: it starts the real program, which writes its PID and hangs. */
  async function hookWithWrapper({ detached = false, signal } = {}) {
    const pidFile = path.join(os.tmpdir(), `pk-sarmalayici-${randomUUID()}.pid`)
    const program = `require('node:fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setTimeout(() => {}, 30000)`
    const dir = makeFakeBinDir({
      agy: `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(program)}], { stdio: 'inherit', detached: ${detached} })`,
    })
    const readPid = () => Number(fs.existsSync(pidFile) && fs.readFileSync(pidFile, 'utf8'))
    const isAlive = pid => {
      try {
        return pid > 0 && process.kill(pid, 0)
      } catch {
        return false
      }
    }
    try {
      const start = Date.now()
      const hook = spawn(process.execPath, ['--no-warnings', path.join(ROOT, 'scripts', 'pre-invocation.mjs')], {
        env: { PATH: dir, PROMPT_KONTROL_STATE_DIR: dir, PROMPT_KONTROL_TIMEOUT_MS: '2000', PROMPT_KONTROL_PROVIDER: 'agy' },
        stdio: ['pipe', 'ignore', 'ignore'],
      })
      const closed = new Promise(resolve => hook.on('close', (code, by) => resolve({ code, by })))
      hook.stdin.end(JSON.stringify({ conversationId: 'c', artifactDirectoryPath: dir, cwd: dir, invocationNum: 0, lastUserInput: 'hatayı düzelt' }))
      if (signal) {
        while (!readPid() && Date.now() - start < 10_000) await new Promise(resolve => setTimeout(resolve, 20))
        hook.kill(signal)
      }
      const end = await closed
      const elapsed = Date.now() - start
      // A killed program is gone a moment later, not at once.
      for (let i = 0; i < 50 && !detached && isAlive(readPid()); i++) await new Promise(resolve => setTimeout(resolve, 20))
      return { ...end, elapsed, hasRun: readPid() > 0, isLeft: isAlive(readPid()) }
    } finally {
      if (readPid() && isAlive(readPid())) process.kill(readPid(), 'SIGKILL')
      fs.rmSync(dir, { recursive: true, force: true })
      fs.rmSync(pidFile, { force: true })
    }
  }

  test('sarmalayıcı betiğin başlattığı program da süre dolunca kapanır, hook bekletmez', async () => {
    const { code, elapsed, hasRun, isLeft } = await hookWithWrapper()
    assert.deepEqual({ code, hasRun, isLeft }, { code: 0, hasRun: true, isLeft: false })
    assert.ok(elapsed < 15_000, `${elapsed} ms`)
  })

  test('kendi grubuna geçen program hook’u bekletmez', async () => {
    const { code, elapsed, hasRun } = await hookWithWrapper({ detached: true })
    assert.deepEqual({ code, hasRun }, { code: 0, hasRun: true })
    assert.ok(elapsed < 15_000, `${elapsed} ms`)
  })

  test('hook durdurulursa denetçi de durur', async () => {
    const { by, hasRun, isLeft } = await hookWithWrapper({ signal: 'SIGTERM' })
    assert.deepEqual({ by, hasRun, isLeft }, { by: 'SIGTERM', hasRun: true, isLeft: false })
  })

  test('birincil CLI (claude) takılırsa kalan bütçe ile agy yedeğine geçilir', async () => {
    const dir = makeFakeBinDir({
      claude: `setTimeout(() => {}, 30000)`,
      agy: agySays(CLEAR),
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'devam et',
        timeoutMs: 1200,
        env: { PATH: dir },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'agy')
      assert.deepEqual(res.verdict, CLEAR)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('uzun bağlam agy için kırpılmadan gider', async () => {
    const dir = makeFakeBinDir({
      agy: agySays(CLEAR, `if (!prompt.includes('a'.repeat(80000))) process.exit(7)`),
    })
    try {
      const hugeContext = `<conversation>\n${'a'.repeat(80000)}\n</conversation>`
      const res = await reviewWithProviders({
        context: hugeContext,
        prompt: 'kısa soru',
        env: { PATH: dir },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'agy')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('Windows .cmd npm shim dosyaları node + script yoluna çözümlenir (shell:false güvenli)', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-winshim-'))
    try {
      const targetDir = path.join(dir, 'node_modules', 'agy', 'bin')
      fs.mkdirSync(targetDir, { recursive: true })
      const script = path.join(targetDir, 'cli.js')
      fs.writeFileSync(script, 'console.log("ok")', 'utf8')
      const cmdFile = path.join(dir, 'agy.cmd')
      fs.writeFileSync(
        cmdFile,
        '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\agy\\bin\\cli.js" %*\r\n',
        'utf8',
      )

      const resolved = resolveSpawnCommand(cmdFile, ['-p', 'hi'], 'win32')
      assert.equal(resolved.command, process.execPath)
      assert.deepEqual(resolved.args, [script, '-p', 'hi'])
      assert.equal(resolved.shell, false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

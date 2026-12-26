import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'

import {
  PROVIDER_ORDER,
  detectProviders,
  findExecutable,
  resolveSpawnCommand,
  reviewWithProviders,
} from '../scripts/lib/providers.mjs'

const CLEAR = { open: [], quality: 92, impact: 88, suggestion: '' }
const OPEN = {
  open: ['Hangi hata?'],
  quality: 35,
  impact: 45,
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
  test('PROVIDER_ORDER doğru sıradadır ve kurulu CLI listesini döner', () => {
    assert.deepEqual(PROVIDER_ORDER, ['agy', 'claude', 'codex', 'opencode'])
    const dir = makeFakeBinDir({ codex: '', agy: '' })
    try {
      const env = { PATH: dir }
      assert.deepEqual(detectProviders(env), ['agy', 'codex'])
      assert.equal(findExecutable('claude', env), null)
      assert.equal(findExecutable('agy', env), path.join(dir, 'agy'))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('reviewWithProviders', () => {
  test('agy varsa öncelikli olarak --model gemini-helium-low ve PROMPT_KONTROL_INTERNAL=1 ile çalışır', async () => {
    const capture = path.join(os.tmpdir(), `pk-cap-${Date.now()}.json`)
    const dir = makeFakeBinDir({
      agy: `
        const fs = require('node:fs')
        fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify({
          argv: process.argv.slice(2),
          internal: process.env.PROMPT_KONTROL_INTERNAL,
        }))
        process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))})
      `,
      claude: `process.stdout.write(${JSON.stringify(JSON.stringify(OPEN))})`,
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\nuser: merhaba\n</conversation>',
        prompt: 'testleri çalıştır',
        env: { PATH: dir },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'agy')
      assert.deepEqual(res.verdict, CLEAR)

      const logged = JSON.parse(fs.readFileSync(capture, 'utf8'))
      assert.equal(logged.internal, '1')
      assert.equal(logged.argv[0], '-p')
      assert.ok(logged.argv[1].includes('testleri çalıştır'))
      assert.equal(logged.argv[2], '--model')
      assert.equal(logged.argv[3], 'gemini-helium-low')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
      fs.rmSync(capture, { force: true })
    }
  })

  test('agy yoksa claude -> codex -> opencode sırasıyla yedeklenir', async () => {
    // 1) only claude (reads stdin)
    const dirClaude = makeFakeBinDir({
      claude: `
        let buf = ''
        process.stdin.setEncoding('utf8')
        process.stdin.on('data', c => buf += c)
        process.stdin.on('end', () => {
          if (!buf.includes('hatayı düzelt')) process.exit(2)
          if (!process.argv.includes('--no-session-persistence')) process.exit(3)
          process.stdout.write(${JSON.stringify(JSON.stringify(OPEN))})
        })
      `,
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'hatayı düzelt',
        env: { PATH: dirClaude },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'claude')
      assert.deepEqual(res.verdict, OPEN)
    } finally {
      fs.rmSync(dirClaude, { recursive: true, force: true })
    }

    // 2) only codex (reads stdin with '-')
    const dirCodex = makeFakeBinDir({
      codex: `
        let buf = ''
        process.stdin.setEncoding('utf8')
        process.stdin.on('data', c => buf += c)
        process.stdin.on('end', () => {
          if (!buf.includes('hatayı düzelt')) process.exit(2)
          if (process.argv[2] !== 'exec' || process.argv.at(-1) !== '-') process.exit(3)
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

    // 3) only opencode
    const dirOpencode = makeFakeBinDir({
      opencode: `
        if (process.argv[2] !== 'run') process.exit(2)
        if (!process.argv.at(-1).includes('hatayı düzelt')) process.exit(3)
        process.stdout.write(${JSON.stringify(JSON.stringify(OPEN))})
      `,
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'hatayı düzelt',
        env: { PATH: dirOpencode },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'opencode')
      assert.deepEqual(res.verdict, OPEN)
    } finally {
      fs.rmSync(dirOpencode, { recursive: true, force: true })
    }
  })

  test('agy hata veya bozuk JSON döndürürse claude yedeğine düşer', async () => {
    const dir = makeFakeBinDir({
      agy: `process.stdout.write('Üzgünüm, JSON üretemedim')`,
      claude: `
        process.stdin.resume()
        process.stdin.on('end', () => process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))}))
      `,
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'tamam yap',
        env: { PATH: dir },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'claude')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('hiçbir CLI kurulu değilse no_cli döner', async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-empty-bin-'))
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'selam',
        env: { PATH: emptyDir },
      })
      assert.deepEqual(res, { status: 'no_cli', tried: [] })
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true })
    }
  })

  test('zaman aşımında takılan CLI sonlandırılır ve failed döner', async () => {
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
      assert.deepEqual(res, { status: 'failed', tried: ['agy'] })
      assert.ok(elapsed < 2000, `Expected quick timeout, got ${elapsed}ms`)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('kabuk meta karakterleri kabuk çalıştırmadan olduğu gibi iletilir', async () => {
    const marker = path.join(os.tmpdir(), `pk-pwn-${Date.now()}`)
    const payload = `$(touch ${marker}) \`touch ${marker}\` "quotes" 'single'`
    const dir = makeFakeBinDir({
      agy: `
        const arg = process.argv[3]
        if (!arg.includes(${JSON.stringify(payload)})) process.exit(5)
        process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))})
      `,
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

  test('PROMPT_KONTROL_PROVIDER ve PROMPT_KONTROL_AGY_MODEL ortam değişkenleri çalışır', async () => {
    const dir = makeFakeBinDir({
      agy: `
        const modelIdx = process.argv.indexOf('--model')
        if (process.argv[modelIdx + 1] !== 'gemini-helium-medium') process.exit(9)
        process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))})
      `,
      opencode: `process.stdout.write(${JSON.stringify(JSON.stringify(OPEN))})`,
    })
    try {
      const res1 = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'test',
        env: { PATH: dir, PROMPT_KONTROL_AGY_MODEL: 'gemini-helium-medium' },
      })
      assert.equal(res1.status, 'ok')
      assert.equal(res1.provider, 'agy')

      const res2 = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'test',
        env: { PATH: dir, PROMPT_KONTROL_PROVIDER: 'opencode' },
      })
      assert.equal(res2.status, 'ok')
      assert.equal(res2.provider, 'opencode')
      assert.deepEqual(res2.verdict, OPEN)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('SIGTERM yakalayan takılı CLI SIGKILL ile gerçekten sonlandırılır', async () => {
    const pidFile = path.join(os.tmpdir(), `pk-sigkill-${Date.now()}.pid`)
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
        timeoutMs: 250,
        env: { PATH: dir },
      })
      assert.deepEqual(res, { status: 'failed', tried: ['agy'] })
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

  test('birincil CLI takılırsa kalan bütçe ile sıradaki CLI yedeğine geçilir', async () => {
    const dir = makeFakeBinDir({
      agy: `setTimeout(() => {}, 30000)`,
      claude: `
        process.stdin.resume()
        process.stdin.on('end', () => process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))}))
      `,
    })
    try {
      const res = await reviewWithProviders({
        context: '<conversation>\n</conversation>',
        prompt: 'devam et',
        timeoutMs: 1200,
        env: { PATH: dir },
      })
      assert.equal(res.status, 'ok')
      assert.equal(res.provider, 'claude')
      assert.deepEqual(res.verdict, CLEAR)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('uzun bağlam argv limitini aşmaz (agy için güvenli kırpma)', async () => {
    const dir = makeFakeBinDir({
      agy: `
        const arg = process.argv[3]
        if (arg.length > 26000) process.exit(7)
        process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))})
      `,
    })
    try {
      const hugeContext = `<conversation>\n${'a'.repeat(30000)}\n</conversation>`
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

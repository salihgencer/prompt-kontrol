import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'

import { getReport } from '../scripts/lib/db.mjs'
import { promptMacDialog, resolveAskTimeoutSec } from '../scripts/lib/dialog.mjs'
import { handlePreInvocation } from '../scripts/pre-invocation.mjs'

const OPEN_GUESSED = {
  open: ['Hangi hata?'],
  quality: 35,
  impact: 45,
  suggestion: 'Login ekranında [boş ekran hatasını] düzelt. [Testleri çalıştır.]',
}

function makeFakeBinDir(bins) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-dlg-bin-'))
  for (const [name, jsBody] of Object.entries(bins)) {
    const file = path.join(dir, name)
    fs.writeFileSync(file, `#!${process.execPath}\n${jsBody}\n`, { mode: 0o755 })
  }
  return dir
}

function makeSandbox() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-dlg-sandbox-'))
  const dataDir = path.join(base, 'state')
  const artifactDir = path.join(base, 'artifacts')
  const projectDir = path.join(base, 'project')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(artifactDir, { recursive: true })
  fs.mkdirSync(projectDir, { recursive: true })
  return { base, dataDir, artifactDir, projectDir }
}

describe('dialog.mjs (macOS 30s auto-apply dialog)', () => {
  test('resolveAskTimeoutSec varsayılan 30 sn döner, 0 devre dışı bırakır', () => {
    assert.equal(resolveAskTimeoutSec({}), 30)
    assert.equal(resolveAskTimeoutSec({ PROMPT_KONTROL_ASK_TIMEOUT_SEC: '45' }), 45)
    assert.equal(resolveAskTimeoutSec({ PROMPT_KONTROL_ASK_TIMEOUT_SEC: '0' }), 0)
    assert.equal(resolveAskTimeoutSec({ PROMPT_KONTROL_ASK_TIMEOUT_SEC: 'invalid' }), 30)
  })

  test('macOS dışı platformlarda veya timeout=0 iken unavailable döner', async () => {
    const resLinux = await promptMacDialog({
      verdict: OPEN_GUESSED,
      suggestion: OPEN_GUESSED.suggestion,
      platform: 'linux',
      env: {},
    })
    assert.equal(resLinux.status, 'unavailable')

    const resZero = await promptMacDialog({
      verdict: OPEN_GUESSED,
      suggestion: OPEN_GUESSED.suggestion,
      platform: 'darwin',
      env: { PROMPT_KONTROL_ASK_TIMEOUT_SEC: '0' },
    })
    assert.equal(resZero.status, 'unavailable')
  })

  test('osascript TIMEOUT, accept, original, cancel (-128) ve GUI hatasını doğru ayrıştırır', async () => {
    const capture = path.join(os.tmpdir(), `pk-osa-cap-${Date.now()}.json`)
    const makeEnvWithOsa = jsBody => {
      const dir = makeFakeBinDir({ osascript: jsBody })
      return {
        dir,
        env: { PATH: dir, PROMPT_KONTROL_OSASCRIPT: path.join(dir, 'osascript') },
      }
    }

    // 1) TIMEOUT + verify safe argv passing (no AppleScript interpolation)
    const t1 = makeEnvWithOsa(`
      const fs = require('node:fs')
      fs.writeFileSync(${JSON.stringify(capture)}, JSON.stringify(process.argv.slice(2)))
      process.stdout.write('TIMEOUT\\n')
    `)
    try {
      const res = await promptMacDialog({
        verdict: OPEN_GUESSED,
        suggestion: 'Metin "tırnaklı" \\ters bölü ve \'tek\'',
        platform: 'darwin',
        env: t1.env,
      })
      assert.equal(res.status, 'timeout')
      assert.equal(res.timeoutSec, 30)
      const argv = JSON.parse(fs.readFileSync(capture, 'utf8'))
      assert.equal(argv[0], '-e')
      // Message passed as separate arg (after '-e', script), NOT interpolated into script
      assert.equal(argv[1].includes('tırnaklı'), false)
      assert.ok(argv[2].includes('tırnaklı'))
    } finally {
      fs.rmSync(t1.dir, { recursive: true, force: true })
      fs.rmSync(capture, { force: true })
    }

    // 2) accept
    const t2 = makeEnvWithOsa(`process.stdout.write('Öneriyi uygula\\n')`)
    try {
      const res = await promptMacDialog({
        verdict: OPEN_GUESSED,
        suggestion: OPEN_GUESSED.suggestion,
        platform: 'darwin',
        env: t2.env,
      })
      assert.equal(res.status, 'accept')
    } finally {
      fs.rmSync(t2.dir, { recursive: true, force: true })
    }

    // 3) original
    const t3 = makeEnvWithOsa(`process.stdout.write('Benimkini uygula\\n')`)
    try {
      const res = await promptMacDialog({
        verdict: OPEN_GUESSED,
        suggestion: OPEN_GUESSED.suggestion,
        platform: 'darwin',
        env: t3.env,
      })
      assert.equal(res.status, 'original')
    } finally {
      fs.rmSync(t3.dir, { recursive: true, force: true })
    }

    // 4) cancel (-128)
    const t4 = makeEnvWithOsa(`
      process.stderr.write('execution error: User canceled. (-128)\\n')
      process.exit(1)
    `)
    try {
      const res = await promptMacDialog({
        verdict: OPEN_GUESSED,
        suggestion: OPEN_GUESSED.suggestion,
        platform: 'darwin',
        env: t4.env,
      })
      assert.equal(res.status, 'cancel')
    } finally {
      fs.rmSync(t4.dir, { recursive: true, force: true })
    }

    // 5) headless / non-GUI osascript error -> unavailable (fallback to ask_question)
    const t5 = makeEnvWithOsa(`
      process.stderr.write('execution error: No user interaction allowed. (-1713)\\n')
      process.exit(1)
    `)
    try {
      const res = await promptMacDialog({
        verdict: OPEN_GUESSED,
        suggestion: OPEN_GUESSED.suggestion,
        platform: 'darwin',
        env: t5.env,
      })
      assert.equal(res.status, 'unavailable')
    } finally {
      fs.rmSync(t5.dir, { recursive: true, force: true })
    }
  })
})

describe('PreInvocation + macOS 30s dialog integration', () => {
  test('30 sn zaman aşımında öneri otomatik uygulanır, ask_question çağrılmaz ve DB ye auto_accepted yazılır', async () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({
      claude: `
        process.stdin.resume()
        process.stdin.on('end', () => process.stdout.write(${JSON.stringify(JSON.stringify(OPEN_GUESSED))}))
      `,
      osascript: `process.stdout.write('TIMEOUT\\n')`,
    })
    const env = {
      PATH: binDir,
      PROMPT_KONTROL_STATE_DIR: sandbox.dataDir,
      PROMPT_KONTROL_PLATFORM: 'darwin',
      PROMPT_KONTROL_OSASCRIPT: path.join(binDir, 'osascript'),
      PROMPT_KONTROL_ASK_TIMEOUT_SEC: '30',
    }
    try {
      const res = await handlePreInvocation(
        {
          conversationId: 'conv-auto-1',
          cwd: sandbox.projectDir,
          artifactDirectoryPath: sandbox.artifactDir,
          lastUserInput: 'login hatasını düzelt',
          invocationNum: 0,
        },
        env,
      )
      assert.equal(res.terminationBehavior, undefined)
      assert.equal(res.injectSteps?.length, 2)
      assert.match(res.injectSteps[0].systemMessage.metadata.user_markdown, /30 sn doldu, öneri otomatik uygulanıyor/i)
      const hidden = res.injectSteps[1].systemMessage.systemMessage
      assert.ok(hidden.includes(OPEN_GUESSED.suggestion))
      assert.ok(hidden.includes('square brackets'))
      assert.ok(hidden.includes('Do NOT call `ask_question`'))

      const report = await getReport({ days: 7 }, env)
      assert.equal(report.recent[0].outcome, 'auto_accepted')
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('İptal seçilince tur terminationBehavior=terminate ile durur ve DB ye skipped yazılır', async () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({
      claude: `
        process.stdin.resume()
        process.stdin.on('end', () => process.stdout.write(${JSON.stringify(JSON.stringify(OPEN_GUESSED))}))
      `,
      osascript: `
        process.stderr.write('execution error: User canceled. (-128)\\n')
        process.exit(1)
      `,
    })
    const env = {
      PATH: binDir,
      PROMPT_KONTROL_STATE_DIR: sandbox.dataDir,
      PROMPT_KONTROL_PLATFORM: 'darwin',
      PROMPT_KONTROL_OSASCRIPT: path.join(binDir, 'osascript'),
    }
    try {
      const res = await handlePreInvocation(
        {
          conversationId: 'conv-cancel-1',
          cwd: sandbox.projectDir,
          artifactDirectoryPath: sandbox.artifactDir,
          lastUserInput: 'login hatasını düzelt',
          invocationNum: 0,
        },
        env,
      )
      assert.equal(res.terminationBehavior, 'terminate')
      assert.ok(res.injectSteps?.[0]?.errorMessage?.userMessage)

      const report = await getReport({ days: 7 }, env)
      assert.equal(report.recent[0].outcome, 'skipped')
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })
})

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { handlePreInvocation } from '../scripts/pre-invocation.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HOOK_SCRIPT = path.join(ROOT, 'scripts', 'pre-invocation.mjs')
const TOGGLE_SCRIPT = path.join(ROOT, 'scripts', 'toggle.mjs')

const CLEAR = { open: [], quality: 90, impact: 85, suggestion: '' }
const OPEN_GUESSED = {
  open: ['Hangi hata?'],
  quality: 30,
  impact: 40,
  suggestion: 'Login ekranındaki hatayı düzelt: [şifre doğruyken giriş olmuyor]. [Login testlerini çalıştır.]',
}

function makeFakeBinDir(bins) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-hook-bin-'))
  for (const [name, jsBody] of Object.entries(bins)) {
    const file = path.join(dir, name)
    fs.writeFileSync(file, `#!${process.execPath}\n${jsBody}\n`, { mode: 0o755 })
  }
  return dir
}

function makeSandbox() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-hook-sandbox-'))
  const dataDir = path.join(base, 'plugin-data')
  const artifactDir = path.join(base, 'artifacts')
  const projectDir = path.join(base, 'project')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(artifactDir, { recursive: true })
  fs.mkdirSync(projectDir, { recursive: true })
  return { base, dataDir, artifactDir, projectDir }
}

function basePayload(sandbox, overrides = {}) {
  return {
    conversationId: 'conv-1',
    workspacePaths: [sandbox.projectDir],
    transcriptPath: path.join(sandbox.artifactDir, 'transcript.jsonl'),
    artifactDirectoryPath: sandbox.artifactDir,
    modelName: 'gemini-helium',
    lastUserInput: 'login ekranındaki hatayı düzelt',
    hookEventName: 'PreInvocation',
    cwd: sandbox.projectDir,
    invocationNum: 0,
    initialNumSteps: 1,
    ...overrides,
  }
}

describe('handlePreInvocation', () => {
  test('PROMPT_KONTROL_INTERNAL=1 iken anında {} döner', async () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({ agy: `process.exit(99)` })
    try {
      const res = await handlePreInvocation(basePayload(sandbox), {
        PATH: binDir,
        PLUGIN_DATA: sandbox.dataDir,
        PROMPT_KONTROL_INTERNAL: '1',
      })
      assert.deepEqual(res, {})
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('invocationNum > 0 iken çalışmaz', async () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({ agy: `process.exit(99)` })
    try {
      const res = await handlePreInvocation(basePayload(sandbox, { invocationNum: 1 }), {
        PATH: binDir,
        PLUGIN_DATA: sandbox.dataDir,
      })
      assert.deepEqual(res, {})
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('slash komutları ve boş giriş kontrol edilmez', async () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({ agy: `process.exit(99)` })
    try {
      const env = { PATH: binDir, PLUGIN_DATA: sandbox.dataDir }
      assert.deepEqual(await handlePreInvocation(basePayload(sandbox, { lastUserInput: '/plan' }), env), {})
      assert.deepEqual(await handlePreInvocation(basePayload(sandbox, { lastUserInput: '   ' }), env), {})
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('sonda !! varsa CLI çağrılmaz, ajana işareti yok sayması bildirilir', async () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({ agy: `process.exit(99)` })
    try {
      const res = await handlePreInvocation(
        basePayload(sandbox, { lastUserInput: 'hatayı düzelt !!' }),
        { PATH: binDir, PLUGIN_DATA: sandbox.dataDir },
      )
      assert.equal(res.injectSteps?.length, 1)
      const msg = res.injectSteps[0].systemMessage.systemMessage
      assert.match(msg, /!!/)
      assert.match(msg, /hatayı düzelt/)
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('açık nokta yoksa sadece user_markdown puanı döner, modele metin gitmez', async () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({
      agy: `process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))})`,
    })
    try {
      const res = await handlePreInvocation(basePayload(sandbox), {
        PATH: binDir,
        PLUGIN_DATA: sandbox.dataDir,
      })
      assert.deepEqual(res, {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: '',
              metadata: { user_markdown: 'Kalite 90 · Etki 85' },
            },
          },
        ],
      })
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('açık karar ve tahmin varsa ask_question + GUESS_NOTE enjekte edilir; aynı metin tekrar sorulmaz', async () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({
      agy: `process.stdout.write(${JSON.stringify(JSON.stringify(OPEN_GUESSED))})`,
    })
    try {
      const env = { PATH: binDir, PLUGIN_DATA: sandbox.dataDir }
      const first = await handlePreInvocation(basePayload(sandbox), env)
      const msg = first.injectSteps?.[0]?.systemMessage?.systemMessage ?? ''
      assert.ok(msg.includes('Kalite 30 · Etki 40'))
      assert.ok(msg.includes('Hangi hata?'))
      assert.ok(msg.includes(OPEN_GUESSED.suggestion))
      assert.ok(msg.includes('ask_question'))
      assert.ok(msg.includes('square brackets'))

      const second = await handlePreInvocation(basePayload(sandbox), env)
      assert.deepEqual(second, {})
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('uzun promptta (>2000 karakter) öneri metni gösterilmez', async () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({
      agy: `process.stdout.write(${JSON.stringify(JSON.stringify(OPEN_GUESSED))})`,
    })
    try {
      const res = await handlePreInvocation(
        basePayload(sandbox, { lastUserInput: `bunu düzelt ${'x'.repeat(2100)}` }),
        { PATH: binDir, PLUGIN_DATA: sandbox.dataDir },
      )
      const msg = res.injectSteps?.[0]?.systemMessage?.systemMessage ?? ''
      assert.ok(msg.includes('Hangi hata?'))
      assert.equal(msg.includes(OPEN_GUESSED.suggestion), false)
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('hiçbir CLI yoksa prompt-kontrol-reviewer alt-ajan yedeğine yönlendirir', async () => {
    const sandbox = makeSandbox()
    const emptyBin = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-no-cli-'))
    try {
      const res = await handlePreInvocation(basePayload(sandbox), {
        PATH: emptyBin,
        PLUGIN_DATA: sandbox.dataDir,
      })
      const msg = res.injectSteps?.[0]?.systemMessage?.systemMessage ?? ''
      assert.ok(msg.includes('prompt-kontrol-reviewer'))
      assert.ok(msg.includes('ask_question'))
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(emptyBin, { recursive: true, force: true })
    }
  })

  test('kurulu CLI başarısız olursa fail-open uyarısı döner', async () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({ agy: `process.exit(1)` })
    try {
      const res = await handlePreInvocation(basePayload(sandbox), {
        PATH: binDir,
        PLUGIN_DATA: sandbox.dataDir,
      })
      assert.deepEqual(res, {
        injectSteps: [
          {
            systemMessage: {
              systemMessage: '',
              metadata: { user_markdown: 'Prompt kontrol edilemedi, olduğu gibi gitti' },
            },
          },
        ],
      })
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })
})

describe('CLI giriş noktaları (pre-invocation.mjs & toggle.mjs)', () => {
  test('toggle.mjs off/on/status ve pre-invocation.mjs stdin/stdout sözleşmesi çalışır', () => {
    const sandbox = makeSandbox()
    const binDir = makeFakeBinDir({
      agy: `process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))})`,
    })
    const env = { PATH: binDir, PLUGIN_DATA: sandbox.dataDir }
    try {
      const offOut = execFileSync(process.execPath, [TOGGLE_SCRIPT, 'off'], { env, encoding: 'utf8' })
      assert.match(offOut, /kapatıldı/i)

      const skippedRun = spawnSync(process.execPath, [HOOK_SCRIPT], {
        env,
        input: JSON.stringify(basePayload(sandbox)),
        encoding: 'utf8',
      })
      assert.equal(skippedRun.status, 0)
      assert.deepEqual(JSON.parse(skippedRun.stdout), {})

      const onOut = execFileSync(process.execPath, [TOGGLE_SCRIPT, 'on'], { env, encoding: 'utf8' })
      assert.match(onOut, /açıldı/i)

      const statusOut = execFileSync(process.execPath, [TOGGLE_SCRIPT, 'status'], { env, encoding: 'utf8' })
      assert.match(statusOut, /Açık/i)
      assert.match(statusOut, /agy/)

      const checkedRun = spawnSync(process.execPath, [HOOK_SCRIPT], {
        env,
        input: JSON.stringify(basePayload(sandbox)),
        encoding: 'utf8',
      })
      assert.equal(checkedRun.status, 0)
      const parsed = JSON.parse(checkedRun.stdout)
      assert.deepEqual(Object.keys(parsed), ['injectSteps'])
      assert.equal(
        parsed.injectSteps[0].systemMessage.metadata.user_markdown,
        'Kalite 90 · Etki 85',
      )
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })
})

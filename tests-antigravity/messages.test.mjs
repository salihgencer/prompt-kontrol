import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { getReport, listLearnings, recordReview } from '../scripts/lib/db.mjs'
import { MESSAGES, languageOf, systemLanguage } from '../scripts/lib/messages.mjs'
import { messages } from '../scripts/lib/state.mjs'
import { handlePreInvocation } from '../scripts/pre-invocation.mjs'
import { distillLearnings } from '../scripts/report.mjs'
import { handleStop } from '../scripts/stop.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TURKISH = /[çğışöüÇĞİŞÖÜ]|Kalite|Etki|Durum|Mod:|kapat|Kontrol:/

/** A state folder, an artifact folder and a `claude` that answers `verdict`, all in a temporary folder. */
async function inSandbox(run, { verdict } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-dil-'))
  try {
    const bin = path.join(dir, 'bin')
    fs.mkdirSync(bin)
    if (verdict) {
      const answer = JSON.stringify(verdict).replaceAll("'", "'\\''")
      fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\ncat >/dev/null\nprintf '%s' '${answer}'\n`, { mode: 0o755 })
    }
    const env = {
      PATH: `${bin}:/bin:/usr/bin`,
      HOME: dir,
      PROMPT_KONTROL_NO_SYSTEM_PATHS: '1',
      PROMPT_KONTROL_PROVIDER: 'claude',
      PROMPT_KONTROL_STATE_DIR: path.join(dir, 'state'),
      LANG: 'en_US.UTF-8',
    }
    return await run({ dir, env })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

const script = (env, name, ...args) =>
  execFileSync(process.execPath, ['--no-warnings', path.join(ROOT, 'scripts', name), ...args], { env, encoding: 'utf8' })

/** Every text of a language with its blanks filled in, by path. */
function filled(value, name = '') {
  if (typeof value === 'string') return [[name, value]]
  if (typeof value === 'function') {
    const counts = { total: 9, clear: 1, open: 2, bypass: 3, no_cli: 4, failed: 5 }
    return [[name, value(name === '.counts' ? counts : 7, 8, 9)]]
  }
  return Object.entries(value).flatMap(([key, one]) => filled(one, `${name}.${key}`))
}

describe('yazılar', () => {
  test('iki dilde de aynı yazılar var, İngilizcesi çevrilmiş', () => {
    const [tr, en] = [filled(MESSAGES.tr), filled(MESSAGES.en)]
    assert.deepEqual(en.map(([name]) => name).sort(), tr.map(([name]) => name).sort())
    const turkish = Object.fromEntries(tr)
    for (const [name, text] of en) {
      assert.ok(text.trim() !== '', name)
      assert.doesNotMatch(text, TURKISH, name)
      assert.notEqual(text, turkish[name], name)
    }
  })

  test('dil adı ve yerel ayar kodu okunur, sistem dili ortamdan gelir', () => {
    for (const name of ['tr', 'tr_TR.UTF-8', 'Türkçe']) assert.equal(languageOf(name), 'tr', name)
    for (const name of ['en_GB.UTF-8', 'de-DE']) assert.equal(languageOf(name), 'en', name)
    for (const name of [undefined, '', 'C', 'C.UTF-8', 'POSIX']) assert.equal(languageOf(name), null)
    assert.equal(systemLanguage({ LANG: 'tr_TR.UTF-8' }), 'tr')
    assert.equal(systemLanguage({ LC_ALL: 'en_US.UTF-8', LANG: 'tr_TR.UTF-8' }), 'en')
    assert.equal(systemLanguage({ LC_ALL: 'C', LANG: 'tr_TR.UTF-8' }), 'tr')
  })
})

describe('dil komutu', () => {
  test('seçim kalıcıdır, diğer ayarları bozmaz, oto sisteme döner, ortam değişkeni önceliklidir', () =>
    inSandbox(async ({ env }) => {
      script(env, 'toggle.mjs', 'auto', 'on')
      assert.match(script(env, 'toggle.mjs', 'dil'), /Language: English \(detected/)
      assert.match(script(env, 'toggle.mjs', 'dil', 'tr'), /^Dil: Türkçe\n$/)
      const status = script(env, 'toggle.mjs', 'durum')
      assert.match(status, /Durum: Açık/)
      assert.match(status, /Mod: Otomatik/)
      assert.match(script(env, 'toggle.mjs', 'LANGUAGE', 'ENGLISH'), /^Language: English\n$/)
      assert.match(script(env, 'toggle.mjs', 'dil', 'de'), /^Usage: language/)
      script(env, 'toggle.mjs', 'dil', 'tr')
      assert.match(script(env, 'toggle.mjs', 'language', 'auto'), /Language: English \(detected/)
      const forced = { ...env, PROMPT_KONTROL_LANG: 'tr' }
      assert.match(script(forced, 'toggle.mjs', 'dil', 'en'), /Dil değişmedi[\s\S]*Dil: Türkçe/)
    }))
})

describe('İngilizce', () => {
  const open = { language: 'en', open: ['Which bug?'], quality: 35, impact: 45, risky: false, suggestion: 'Fix the login bug: [empty screen].' }

  test('komutların cevabında Türkçe kalmaz', () =>
    inSandbox(async ({ env }) => {
      for (const args of [['status'], ['auto', 'maybe'], ['auto', 'on'], ['history', 'off'], ['history', 'on'], ['off'], ['on'], ['toggle'], ['help']]) {
        assert.doesNotMatch(script(env, 'toggle.mjs', ...args), TURKISH, args.join(' '))
      }
      await recordReview({ project: '', status: 'open', prompt: 'password: hunter22. Fix it', quality: 40, impact: 50, open: ['Which one?'], outcome: 'accepted' }, env)
      for (const args of [[], ['report', '7'], ['learn'], ['learn', 'list'], ['clear'], ['clear', 'x'], ['clear', '3'], ['help']]) {
        const out = script(env, 'report.mjs', ...args)
        assert.ok(out.trim() !== '', args.join(' '))
        assert.doesNotMatch(out, TURKISH, args.join(' '))
      }
      const report = script(env, 'report.mjs', 'report')
      assert.match(report, /Quality 40 · Impact 50/)
      assert.match(report, /- \(unknown\): 1 check · /)
      assert.match(report, /password: \[hidden\]\. Fix it/)
      assert.match(script(env, 'report.mjs', 'clear', 'all'), /1 check and 0 learned rules deleted/)
    }))

  // The answer is read from the button's text, and the language may change before it comes.
  for (const [name, label, outcome, later] of [
    ['öneri', 'applySuggestion', 'accepted'],
    ['özgün', 'applyMine', 'original'],
    ['vazgeç', 'rewriteMine', 'skipped'],
    ['soru sonrası dil değişirse', 'applySuggestion', 'accepted', 'tr'],
  ]) {
    test(`sorulan İngilizce soruya cevap geçmişe doğru yazılır: ${name}`, () =>
      inSandbox(
        async ({ dir, env }) => {
          const transcript = path.join(dir, 'transcript.jsonl')
          const payload = { conversationId: 'c1', artifactDirectoryPath: path.join(dir, 'artifacts'), cwd: dir, transcriptPath: transcript }
          const result = await handlePreInvocation({ ...payload, invocationNum: 0, lastUserInput: 'fix the login bug' }, env)
          const message = result.injectSteps[0].systemMessage.systemMessage
          assert.match(message, /Quality 35 · Impact 45 \(estimate\)/)
          assert.ok(message.includes(`- ${MESSAGES.en.applySuggestion}\n- ${MESSAGES.en.applyMine}`))
          assert.ok(message.includes(`If they pick "${MESSAGES.en.applySuggestion}"`))
          assert.doesNotMatch(message, TURKISH)

          const question = /Question text to show verbatim:\n([\s\S]*?)\n\nOptions:/.exec(message)[1]
          const steps = [
            { step_index: 0, type: 'USER_INPUT', content: '<USER_REQUEST>\nfix the login bug\n</USER_REQUEST>' },
            { step_index: 1, type: 'PLANNER_RESPONSE', content: '', tool_calls: [{ name: 'ask_question', args: { question } }] },
            { step_index: 2, type: 'GENERIC', content: `A1: (Recommended) ${MESSAGES.en[label]}` },
            { step_index: 3, type: 'PLANNER_RESPONSE', content: 'Done.' },
          ]
          fs.writeFileSync(transcript, steps.map(step => JSON.stringify(step)).join('\n'))
          await handleStop(payload, later ? { ...env, PROMPT_KONTROL_LANG: later } : env)
          assert.equal((await getReport({ days: 1 }, env)).recent[0].outcome, outcome)
        },
        { verdict: open },
      ))
  }

  test('puan, otomatik uygulama ve hata satırları İngilizcedir', async () => {
    const shown = result => result.injectSteps[0].systemMessage.metadata.user_markdown
    const ask = (env, text) => handlePreInvocation({ invocationNum: 0, lastUserInput: text }, { ...env, PROMPT_KONTROL_MODE: 'auto' })
    await inSandbox(async ({ env }) => assert.equal(shown(await ask(env, 'fix it')), 'Quality 90 · Impact 85'), {
      verdict: { ...open, open: [], quality: 90, impact: 85, suggestion: '' },
    })
    await inSandbox(
      async ({ env }) => {
        assert.match(shown(await ask(env, 'fix it')), /Quality 35 · Impact 45 · Suggestion applied \(`\[ \]` marks assumptions\)/)
        assert.match(shown(await ask(env, `fix it ${'x'.repeat(2100)}`)), /Long text, so the original prompt is used/)
      },
      { verdict: open },
    )
    await inSandbox(async ({ env }) => assert.equal(shown(await ask(env, 'fix it')), MESSAGES.en.checkFailed), { verdict: 'no' })
  })

  test('alt ajan yedeği puan satırını İngilizce ister', () =>
    inSandbox(async ({ env }) => {
      const result = await handlePreInvocation({ invocationNum: 0, lastUserInput: 'fix it' }, env)
      const message = result.injectSteps[0].systemMessage.systemMessage
      assert.match(message, /`Quality <quality> · Impact <impact>`/)
      assert.doesNotMatch(message.replace(/<conversation>[\s\S]*/, ''), TURKISH)
    }))
})

test('dil değişince aynı kalıp ikinci kez öğrenilmez', () =>
  inSandbox(async ({ env }) => {
    for (const prompt of ['one', 'two']) {
      await recordReview({ project: '/p', status: 'open', prompt, open: ['Which file?'], outcome: 'accepted' }, env)
    }
    await distillLearnings({ env: { ...env, PROMPT_KONTROL_LANG: 'tr' } })
    await distillLearnings({ env })
    assert.deepEqual((await listLearnings(undefined, env)).map(item => item.note), [MESSAGES.tr.commonGap('Which file?')])
  }))

test('rapor saati kişinin saat dilimi ve bölgesiyle yazar', () =>
  inSandbox(async ({ env }) => {
    const createdAt = new Date(Date.now() - 86_400_000)
    createdAt.setUTCHours(22, 30, 0, 0)
    await recordReview({ createdAt: createdAt.toISOString(), status: 'clear', prompt: 'x' }, env)
    const last = zone => script({ ...env, ...zone }, 'report.mjs', 'report').split('\n').at(-2)
    const day = new Date(createdAt.getTime() + 3 * 3_600_000).getUTCDate()
    const two = String(day).padStart(2, '0')
    assert.match(last({ TZ: 'Europe/Istanbul', LANG: 'tr_TR.UTF-8' }), new RegExp(`^- ${two} \\S+ 01:30 \\|`))
    assert.match(last({ TZ: 'Europe/Istanbul', LANG: 'en_US.UTF-8' }), new RegExp(`^- \\w+ ${two}, 01:30\\sAM \\|`))
    assert.match(last({ TZ: 'Europe/Istanbul', LANG: 'en_GB.UTF-8' }), new RegExp(`^- ${two} \\w+, 01:30 \\|`))
  }))

test('messages seçilmiş dili sistem dilinin önüne koyar', () =>
  inSandbox(async ({ env }) => {
    assert.equal(messages(env), MESSAGES.en)
    script(env, 'toggle.mjs', 'dil', 'tr')
    assert.equal(messages(env), MESSAGES.tr)
  }))

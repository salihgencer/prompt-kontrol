import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { getReport, upsertLearning } from '../scripts/lib/db.mjs'
import { setHistoryOff } from '../scripts/lib/state.mjs'
import { handlePreInvocation } from '../scripts/pre-invocation.mjs'
import { handleStop } from '../scripts/stop.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STOP_SCRIPT = path.join(ROOT, 'scripts', 'stop.mjs')

const CLEAR = { language: 'tr', open: [], quality: 88, impact: 91, risky: false, suggestion: '' }
const OPEN = {
  language: 'tr',
  open: ['Hangi hata?'],
  quality: 35,
  impact: 45,
  risky: false,
  suggestion: 'Login ekranında [boş ekran hatasını] düzelt.',
}

function makeFakeBinDir(bins) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-stop-bin-'))
  for (const [name, jsBody] of Object.entries(bins)) {
    const file = path.join(dir, name)
    fs.writeFileSync(file, `#!${process.execPath}\n${jsBody}\n`, { mode: 0o755 })
  }
  return dir
}

function makeSandbox() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-stop-sandbox-'))
  const dataDir = path.join(base, 'state')
  const artifactDir = path.join(base, 'artifacts')
  const projectDir = path.join(base, 'project')
  fs.mkdirSync(dataDir, { recursive: true })
  fs.mkdirSync(artifactDir, { recursive: true })
  fs.mkdirSync(projectDir, { recursive: true })
  return { base, dataDir, artifactDir, projectDir }
}

describe('PreInvocation DB logging & <history_hints> + Stop outcome capture', () => {
  test('PreInvocation geçmiş ipuçlarını denetçiye iletir, kaydı DB ye yazar ve Stop asistan cevabıyla günceller', async () => {
    const sandbox = makeSandbox()
    const captured = path.join(sandbox.base, 'prompt.txt')
    const transcript = path.join(sandbox.artifactDir, 'transcript.jsonl')
    const binDir = makeFakeBinDir({
      agy: `
        const fs = require('node:fs')
        fs.writeFileSync(${JSON.stringify(captured)}, process.argv[3] || '')
        process.stdout.write(${JSON.stringify(JSON.stringify(OPEN))})
      `,
    })
    const env = {
      PATH: binDir,
      PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: sandbox.dataDir,
      PROMPT_KONTROL_MODE: 'ask',
    }

    try {
      await upsertLearning(
        { scope: sandbox.projectDir, kind: 'preference', note: 'Her zaman npm test ile doğrula' },
        env,
      )

      const prePayload = {
        conversationId: 'conv-stop-1',
        workspacePaths: [sandbox.projectDir],
        transcriptPath: transcript,
        artifactDirectoryPath: sandbox.artifactDir,
        lastUserInput: 'login hatasını düzelt',
        cwd: sandbox.projectDir,
        invocationNum: 0,
      }
      await handlePreInvocation(prePayload, env)

      const sentToReviewer = fs.readFileSync(captured, 'utf8')
      assert.ok(sentToReviewer.includes('<history_hints>'))
      assert.ok(sentToReviewer.includes('Her zaman npm test ile doğrula'))

      // Simulate user accepting the suggestion and assistant finishing the turn
      fs.writeFileSync(
        transcript,
        [
          JSON.stringify({ role: 'user', text: 'login hatasını düzelt' }),
          JSON.stringify({ role: 'user', text: 'Öneriyi uygula' }),
          JSON.stringify({ role: 'assistant', text: 'Boş ekran hatası düzeltildi, npm test geçti.' }),
        ].join('\n'),
        'utf8',
      )

      const stopOut = await handleStop(
        {
          conversationId: 'conv-stop-1',
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
          terminationReason: 'NO_TOOL_CALL',
        },
        env,
      )
      assert.deepEqual(stopOut, {})

      const report = await getReport({ days: 7 }, env)
      assert.equal(report.total, 1)
      assert.equal(report.recent[0].status, 'open')
      assert.equal(report.recent[0].outcome, 'accepted')
      assert.equal(report.recent[0].userResponse, 'Öneriyi uygula')
      assert.equal(report.recent[0].assistantReply, 'Boş ekran hatası düzeltildi, npm test geçti.')

      // Second Stop call does not overwrite already finalized record
      fs.writeFileSync(
        transcript,
        JSON.stringify({ role: 'assistant', text: 'bambaşka sonraki metin' }),
        'utf8',
      )
      await handleStop(
        {
          conversationId: 'conv-stop-1',
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
          terminationReason: 'NO_TOOL_CALL',
        },
        env,
      )
      const afterSecondStop = await getReport({ days: 7 }, env)
      assert.equal(afterSecondStop.recent[0].assistantReply, 'Boş ekran hatası düzeltildi, npm test geçti.')
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('!! bypass kaydı DB ye bypass olarak yazılır', async () => {
    const sandbox = makeSandbox()
    const env = { PATH: sandbox.base, PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: sandbox.dataDir }
    try {
      await handlePreInvocation(
        {
          conversationId: 'conv-bypass',
          cwd: sandbox.projectDir,
          artifactDirectoryPath: sandbox.artifactDir,
          lastUserInput: 'hızlıca commit at !!',
          invocationNum: 0,
        },
        env,
      )
      const report = await getReport({ days: 7 }, env)
      assert.equal(report.total, 1)
      assert.equal(report.counts.bypass, 1)
      assert.equal(report.recent[0].prompt, 'hızlıca commit at')
      assert.equal(report.recent[0].outcome, 'bypass')
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
    }
  })

  test('stop.mjs symlink ile çağrıldığında ve PROMPT_KONTROL_INTERNAL=1 iken {} döner', async () => {
    const sandbox = makeSandbox()
    const symlinkPath = path.join(sandbox.base, 'stop-link.mjs')
    fs.symlinkSync(STOP_SCRIPT, symlinkPath)
    const binDir = makeFakeBinDir({
      agy: `process.stdout.write(${JSON.stringify(JSON.stringify(CLEAR))})`,
    })
    const transcript = path.join(sandbox.artifactDir, 'transcript.jsonl')
    const env = { PATH: binDir, PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: sandbox.dataDir }
    try {
      await handlePreInvocation(
        {
          conversationId: 'conv-sym',
          cwd: sandbox.projectDir,
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
          lastUserInput: 'README dosyasını güncelle',
          invocationNum: 0,
        },
        env,
      )
      fs.writeFileSync(
        transcript,
        [
          JSON.stringify({ role: 'user', text: 'README dosyasını güncelle' }),
          JSON.stringify({ role: 'assistant', text: 'README güncellendi.' }),
        ].join('\n'),
        'utf8',
      )

      const runInternal = spawnSync(process.execPath, ['--no-warnings', symlinkPath], {
        env: { ...env, PROMPT_KONTROL_INTERNAL: '1' },
        input: JSON.stringify({
          conversationId: 'conv-sym',
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
        }),
        encoding: 'utf8',
      })
      assert.equal(runInternal.status, 0)
      assert.deepEqual(JSON.parse(runInternal.stdout), {})

      const runNormal = spawnSync(process.execPath, ['--no-warnings', symlinkPath], {
        env,
        input: JSON.stringify({
          conversationId: 'conv-sym',
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
        }),
        encoding: 'utf8',
      })
      assert.equal(runNormal.status, 0)
      assert.deepEqual(JSON.parse(runNormal.stdout), {})

      const report = await getReport({ days: 7 }, env)
      assert.equal(report.recent[0].assistantReply, 'README güncellendi.')
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('Stop motor kaynaklı <system-reminder> kullanıcı satırını userResponse sanmaz ve slash komutu bayat lastReviewId yi temizler', async () => {
    const sandbox = makeSandbox()
    const transcript = path.join(sandbox.artifactDir, 'transcript.jsonl')
    const binDir = makeFakeBinDir({
      agy: `process.stdout.write(${JSON.stringify(JSON.stringify(OPEN))})`,
    })
    const env = {
      PATH: binDir,
      PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: sandbox.dataDir,
      PROMPT_KONTROL_MODE: 'ask',
    }
    try {
      await handlePreInvocation(
        {
          conversationId: 'conv-engine-row',
          cwd: sandbox.projectDir,
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
          lastUserInput: 'hatayı düzelt',
          invocationNum: 0,
        },
        env,
      )
      fs.writeFileSync(
        transcript,
        [
          JSON.stringify({ role: 'user', text: 'hatayı düzelt' }),
          JSON.stringify({ role: 'user', text: '<system-reminder>internal</system-reminder>' }),
          JSON.stringify({ role: 'assistant', text: 'Bitti.' }),
        ].join('\n'),
        'utf8',
      )
      await handleStop(
        {
          conversationId: 'conv-engine-row',
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
        },
        env,
      )
      const rep1 = await getReport({ days: 7 }, env)
      assert.equal(rep1.recent[0].userResponse, null)
      assert.equal(rep1.recent[0].outcome, 'completed')

      // Stale lastReviewId cleared when next turn is a slash command
      await handlePreInvocation(
        {
          conversationId: 'conv-stale',
          cwd: sandbox.projectDir,
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
          lastUserInput: 'eski yarım kalan istek',
          invocationNum: 0,
        },
        env,
      )
      await handlePreInvocation(
        {
          conversationId: 'conv-stale',
          cwd: sandbox.projectDir,
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
          lastUserInput: '/plan',
          invocationNum: 0,
        },
        env,
      )
      fs.writeFileSync(transcript, JSON.stringify({ role: 'assistant', text: 'Plan cevabı' }), 'utf8')
      await handleStop(
        {
          conversationId: 'conv-stale',
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
        },
        env,
      )
      const rep2 = await getReport({ days: 7 }, env)
      const staleRow = rep2.recent.find(r => r.prompt === 'eski yarım kalan istek')
      assert.equal(staleRow?.assistantReply, null)
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })

  test('onay sorusuna verilen cevap araç sonucundan okunur', async () => {
    const step = (type, extra) => JSON.stringify({ step_index: 1, source: 'MODEL', type, status: 'DONE', ...extra })
    const call = question => step('PLANNER_RESPONSE', { tool_calls: [{ name: 'ask_question', args: { questions: question } }] })
    const ours = call('Kalite 35 · Etki 45 (tahmin) Ne yapalım?')
    const answer = text => step('GENERIC', { content: `Created At: x\nCompleted At: y\nA1: ${text}` })
    for (const [name, steps, outcome, response] of [
      ['öneri', [ours, answer('(Recommended) Öneriyi uygula')], 'accepted', 'Öneriyi uygula'],
      ['özgün', [ours, step('GENERIC', { content: 'OK' }), answer('Benimkini olduğu gibi uygula')], 'original', 'Benimkini olduğu gibi uygula'],
      ['vazgeç', [ours, answer('Vazgeç, düzenleyip yeniden yazacağım')], 'skipped', 'Vazgeç, düzenleyip yeniden yazacağım'],
      ['serbest metin', [ours, answer('Öneriyi uygulama, önce testleri aç')], 'custom', 'Öneriyi uygulama, önce testleri aç'],
      ['başka soru', [call('Kalite ayarı ne olsun?'), answer('Yüksek')], 'completed', null],
      ['iptal', [ours, step('GENERIC', { content: 'Step was canceled' })], 'skipped', null],
      ['sorulmadı', [], 'completed', null],
    ]) {
      const sandbox = makeSandbox()
      const transcriptPath = path.join(sandbox.artifactDir, 'transcript.jsonl')
      const binDir = makeFakeBinDir({ agy: `process.stdout.write(${JSON.stringify(JSON.stringify(OPEN))})` })
      const env = { PATH: binDir, PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: sandbox.dataDir }
      const payload = { conversationId: 'c', cwd: sandbox.projectDir, transcriptPath, artifactDirectoryPath: sandbox.artifactDir }
      try {
        const asked = step('USER_INPUT', { content: '<USER_REQUEST>\nşunu düzelt\n</USER_REQUEST>' })
        fs.writeFileSync(transcriptPath, asked)
        await handlePreInvocation({ ...payload, invocationNum: 0, lastUserInput: 'şunu düzelt' }, env)
        fs.writeFileSync(transcriptPath, [asked, ...steps, step('PLANNER_RESPONSE', { content: 'Bitti.' })].join('\n'))
        await handleStop(payload, env)
        const [row] = (await getReport({ days: 1 }, env)).recent
        assert.equal(row.outcome, outcome, name)
        assert.equal(row.userResponse, response, name)
        assert.equal(row.assistantReply, 'Bitti.', name)
      } finally {
        fs.rmSync(sandbox.base, { recursive: true, force: true })
        fs.rmSync(binDir, { recursive: true, force: true })
      }
    }
  })

  test('cevaplanan sorudan sonra aynı kısa mesaj yeniden kontrol edilir, vazgeçilen edilmez', async () => {
    const step = (type, extra) => JSON.stringify({ step_index: 1, source: 'MODEL', type, status: 'DONE', ...extra })
    const call = step('PLANNER_RESPONSE', { tool_calls: [{ name: 'ask_question', args: { questions: 'Kalite 35 · Etki 45 (tahmin) Ne yapalım?' } }] })
    const said = text => step('USER_INPUT', { content: `<USER_REQUEST>\n${text}\n</USER_REQUEST>` })
    for (const [answer, isHistoryOn, isAskedAgain] of [
      ['Öneriyi uygula', true, true],
      ['Benimkini olduğu gibi uygula', true, true],
      ['Öneriyi uygula', false, true],
      ['Vazgeç, düzenleyip yeniden yazacağım', true, false],
      ['Vazgeç, düzenleyip yeniden yazacağım', false, false],
    ]) {
      const sandbox = makeSandbox()
      const transcriptPath = path.join(sandbox.artifactDir, 'transcript.jsonl')
      const binDir = makeFakeBinDir({ agy: `process.stdout.write(${JSON.stringify(JSON.stringify(OPEN))})` })
      const env = { PATH: binDir, PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: sandbox.dataDir }
      const payload = { conversationId: 'c', cwd: sandbox.projectDir, transcriptPath, artifactDirectoryPath: sandbox.artifactDir }
      const send = () => handlePreInvocation({ ...payload, invocationNum: 0, lastUserInput: 'devam' }, env)
      try {
        setHistoryOff(!isHistoryOn, env)
        fs.writeFileSync(transcriptPath, said('devam'))
        assert.ok((await send()).injectSteps)
        const turn = [said('devam'), call, step('GENERIC', { content: `A1: ${answer}` }), step('PLANNER_RESPONSE', { content: 'Bitti.' })]
        fs.writeFileSync(transcriptPath, turn.join('\n'))
        await handleStop(payload, env)
        assert.equal((await getReport({ days: 1 }, env)).recent.length, isHistoryOn ? 1 : 0)
        fs.writeFileSync(transcriptPath, [...turn, said('devam')].join('\n'))
        assert.equal((await send()).injectSteps !== undefined, isAskedAgain, `${answer}, kayıt ${isHistoryOn}`)
      } finally {
        fs.rmSync(sandbox.base, { recursive: true, force: true })
        fs.rmSync(binDir, { recursive: true, force: true })
      }
    }
  })

  test('auto modda outcome auto_accepted kaydedilir ve Stop asistan cevabını outcome u bozmadan ekler', async () => {
    const sandbox = makeSandbox()
    const transcript = path.join(sandbox.artifactDir, 'transcript.jsonl')
    const binDir = makeFakeBinDir({
      agy: `process.stdout.write(${JSON.stringify(JSON.stringify(OPEN))})`,
    })
    const env = { PATH: binDir, PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: sandbox.dataDir, PROMPT_KONTROL_MODE: 'auto' }
    try {
      await handlePreInvocation(
        {
          conversationId: 'conv-auto-stop',
          cwd: sandbox.projectDir,
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
          lastUserInput: 'login hatasını düzelt',
          invocationNum: 0,
        },
        env,
      )
      fs.writeFileSync(
        transcript,
        [
          JSON.stringify({ role: 'user', text: 'login hatasını düzelt' }),
          JSON.stringify({ role: 'assistant', text: 'Öneri doğrultusunda login düzeltildi.' }),
        ].join('\n'),
        'utf8',
      )
      await handleStop(
        {
          conversationId: 'conv-auto-stop',
          transcriptPath: transcript,
          artifactDirectoryPath: sandbox.artifactDir,
        },
        env,
      )
      const rep = await getReport({ days: 7 }, env)
      assert.equal(rep.total, 1)
      assert.equal(rep.recent[0].outcome, 'auto_accepted')
      assert.equal(rep.recent[0].assistantReply, 'Öneri doğrultusunda login düzeltildi.')
    } finally {
      fs.rmSync(sandbox.base, { recursive: true, force: true })
      fs.rmSync(binDir, { recursive: true, force: true })
    }
  })
})

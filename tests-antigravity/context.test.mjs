import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'

import {
  collectContext,
  packConversation,
  parseTranscript,
  readGitStatus,
  readProjectRules,
  shorten,
} from '../scripts/lib/context.mjs'

const user = text => ({ role: 'user', text })
const assistant = text => ({ role: 'assistant', text })

describe('shorten', () => {
  test('kısa metne dokunmaz, uzun metni ortadan kısaltıp sonunu korur', () => {
    assert.equal(shorten('merhaba', 20), 'merhaba')
    const out = shorten('baş' + 'x'.repeat(9000) + 'Hangisi?', 3000)
    assert.equal(out.length, 3000)
    assert.ok(out.startsWith('baş'))
    assert.ok(out.includes(' […] '))
    assert.ok(out.endsWith('Hangisi?'))
  })
})

/** Bir Antigravity transcript.jsonl adımı; alanlar gerçek dosyadan alındı. */
const step = (type, source, extra) =>
  JSON.stringify({ step_index: 1, source, type, status: 'DONE', created_at: '2026-12-30T11:02:54Z', ...extra })
const request = text =>
  `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nsaat\n</ADDITIONAL_METADATA>`

describe('Antigravity transcript biçimi', () => {
  const lines = [
    step('USER_INPUT', 'USER_EXPLICIT', { content: request('hook bağla') }),
    step('PLANNER_RESPONSE', 'MODEL', { thinking: 'gizli', tool_calls: [{}] }),
    step('GENERIC', 'MODEL', { content: 'araç çıktısı' }),
    step('SYSTEM_MESSAGE', 'SYSTEM', { content: 'sistem' }),
    step('PLANNER_RESPONSE', 'MODEL', { content: 'Uygunsa onay verin, bağlayayım.', thinking: 'gizli' }),
    step('USER_INPUT', 'USER_EXPLICIT', { content: request('uygun onay veriyorum') }),
  ].join('\n')

  test('yalnız kişinin ve asistanın sözleri okunur', () => {
    assert.deepEqual(parseTranscript(lines), [
      user('hook bağla'),
      assistant('Uygunsa onay verin, bağlayayım.'),
      user('uygun onay veriyorum'),
    ])
  })

  test('kısa bir onayda denetçi neyin onaylandığını görür; okunamayan sohbet yeni oturum sayılmaz', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-agy-transcript-'))
    const transcriptPath = path.join(dir, 'transcript.jsonl')
    try {
      fs.writeFileSync(transcriptPath, lines)
      const context = await collectContext({ transcriptPath, currentPrompt: 'uygun onay veriyorum' })
      assert.ok(context.includes('assistant: Uygunsa onay verin, bağlayayım.'))
      assert.equal(context.includes('uygun onay veriyorum'), false)

      fs.writeFileSync(transcriptPath, '{"bilinmeyen":"biçim"}')
      const unknown = await collectContext({ transcriptPath, currentPrompt: 'x' })
      assert.ok(unknown.includes('okunamadı'))
      assert.equal(unknown.includes('yeni oturum'), false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('packConversation', () => {
  test('iletiler sırayla yazılır, boş olanlar atılır', () => {
    assert.equal(
      packConversation(undefined, [user('a'), assistant(''), assistant('b')]),
      'user: a\nassistant: b',
    )
  })

  test('motorun eklediği kullanıcı satırları atılır', () => {
    const rows = [
      user('<system-reminder>x</system-reminder>'),
      user('Base directory for this skill: /x'),
      user('gerçek istek'),
    ]
    assert.equal(packConversation(undefined, rows), 'user: gerçek istek')
  })

  test('sınır aşılınca en yeni iletiler ve ilk istek kalır', () => {
    const rows = Array.from({ length: 40 }, (_, i) => assistant(`${i}:` + 'x'.repeat(1000)))
    const packed = packConversation('uygulamaya kontrol ekle', rows)

    assert.ok(packed.length <= 24000)
    assert.ok(packed.startsWith('user (ilk istek): uygulamaya kontrol ekle\n'))
    assert.ok(packed.includes('assistant: 39:'))
    assert.equal(packed.includes('assistant: 0:'), false)
  })

  test('ilk istek zaten görünüyorsa yinelenmez', () => {
    assert.equal(packConversation('a', [user('a'), assistant('b')]), 'user: a\nassistant: b')
  })
})

describe('parseTranscript', () => {
  test('farklı JSONL şemalarını okur, bozuk satırları ve araç adımlarını atlar', () => {
    const jsonl = [
      JSON.stringify({ role: 'user', text: 'ilk istek' }),
      'bozuk-json{{{',
      JSON.stringify({ role: 'assistant', content: 'cevap metni' }),
      JSON.stringify({ role: 'tool', content: 'araç çıktısı' }),
      JSON.stringify({
        role: 'user',
        content: [
          { type: 'text', text: 'parça 1' },
          { type: 'image', url: 'x' },
          { type: 'text', text: 'parça 2' },
        ],
      }),
      JSON.stringify({ userMessage: 'kullanıcı mesajı' }),
      JSON.stringify({ userMessage: '   ' }),
      JSON.stringify({ assistantMessage: 'asistan mesajı' }),
      JSON.stringify({ type: 'user', message: { role: 'user', content: 'iç içe mesaj' } }),
      JSON.stringify({ role: 'model', parts: [{ text: 'gemini yanıtı' }] }),
      '',
    ].join('\n')

    assert.deepEqual(parseTranscript(jsonl), [
      { role: 'user', text: 'ilk istek' },
      { role: 'assistant', text: 'cevap metni' },
      { role: 'user', text: 'parça 1\nparça 2' },
      { role: 'user', text: 'kullanıcı mesajı' },
      { role: 'assistant', text: 'asistan mesajı' },
      { role: 'user', text: 'iç içe mesaj' },
      { role: 'assistant', text: 'gemini yanıtı' },
    ])
  })
})

describe('readProjectRules', () => {
  test('GEMINI.md > AGENTS.md > CLAUDE.md önceliğiyle okur ve 4000 karaktere kırpar', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-rules-'))
    try {
      assert.equal(await readProjectRules(dir), '')

      fs.writeFileSync(path.join(dir, 'CLAUDE.md'), 'claude kuralı', 'utf8')
      assert.equal(await readProjectRules(dir), 'CLAUDE.md:\nclaude kuralı')

      fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'agents kuralı', 'utf8')
      assert.equal(await readProjectRules(dir), 'AGENTS.md:\nagents kuralı')

      fs.writeFileSync(path.join(dir, 'GEMINI.md'), 'G' + 'x'.repeat(5000) + 'SON', 'utf8')
      const out = await readProjectRules(dir)
      assert.ok(out.startsWith('GEMINI.md:\nG'))
      assert.ok(out.endsWith('SON'))
      assert.ok(out.length <= 'GEMINI.md:\n'.length + 4000)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('collectContext', () => {
  test('boş oturum ve eksik yollarda varsayılan metinleri döner', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-empty-'))
    try {
      const out = await collectContext({
        transcriptPath: path.join(dir, 'yok.jsonl'),
        cwd: dir,
      })
      assert.equal(
        out,
        '<conversation>\n(yeni oturum, henüz konuşma yok)\n</conversation>\n<project>\n(bilgi yok)\n</project>',
      )
      assert.equal(await readGitStatus(dir), '')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('transcript, proje kuralı ve git durumunu birlikte paketler; sondaki mevcut promptu yinelemez', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-ctx-'))
    const transcript = path.join(dir, 'transcript.jsonl')
    try {
      fs.writeFileSync(path.join(dir, 'AGENTS.md'), 'KURAL: TypeScript', 'utf8')
      fs.writeFileSync(
        transcript,
        [
          JSON.stringify({ role: 'user', text: 'ilk görev' }),
          JSON.stringify({ role: 'assistant', text: 'Tamamlandı.' }),
          JSON.stringify({ role: 'user', text: 'mevcut prompt' }),
        ].join('\n'),
        'utf8',
      )

      const out = await collectContext({
        transcriptPath: transcript,
        cwd: dir,
        currentPrompt: 'mevcut prompt',
      })
      assert.ok(out.includes('<conversation>\nuser: ilk görev\nassistant: Tamamlandı.\n</conversation>'))
      assert.equal(out.includes('mevcut prompt'), false)
      assert.ok(out.includes('<project>\nAGENTS.md:\nKURAL: TypeScript\n</project>'))
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

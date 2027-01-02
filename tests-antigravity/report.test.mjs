import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { buildHistoryHints, getStatsSummary, listLearnings, recordReview, upsertLearning } from '../scripts/lib/db.mjs'
import { MESSAGES } from '../scripts/lib/messages.mjs'
import { distillLearnings, formatReport } from '../scripts/report.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const REPORT_SCRIPT = path.join(ROOT, 'scripts', 'report.mjs')
const TOGGLE_SCRIPT = path.join(ROOT, 'scripts', 'toggle.mjs')

function makeEnv() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-rep-'))
  return { dir, env: { PATH: dir, PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: dir } }
}

describe('report.mjs (rapor, ogren, temizle)', () => {
  test('boş geçmişte açıklayıcı rapor metni üretir', () => {
    const text = formatReport({
      days: 30,
      project: null,
      total: 0,
      counts: { clear: 0, open: 0, bypass: 0, no_cli: 0, failed: 0 },
      outcomes: {},
      avgQuality: null,
      avgImpact: null,
      qualityDelta: null,
      impactDelta: null,
      topOpen: [],
      projects: [],
      recent: [],
    }, MESSAGES.tr)
    assert.match(text, /henüz kayıt yok/i)
  })

  test('rapor CLI puan ortalaması, trend, sık açık kalanlar ve son kayıtları basar', async () => {
    const { dir, env } = makeEnv()
    try {
      await recordReview(
        {
          project: '/work/demo',
          provider: 'agy',
          status: 'open',
          prompt: 'login hatasını düzelt',
          quality: 40,
          impact: 50,
          open: ['Hangi giriş yöntemi?'],
          outcome: 'accepted',
        },
        env,
      )
      await recordReview(
        {
          project: '/work/demo',
          provider: 'agy',
          status: 'clear',
          prompt: 'auth.ts içinde 401 durumunu test et',
          quality: 90,
          impact: 92,
          open: [],
          outcome: 'clear',
        },
        env,
      )

      const out = execFileSync(process.execPath, ['--no-warnings', REPORT_SCRIPT, 'rapor', '30'], {
        env,
        encoding: 'utf8',
      })
      assert.match(out, /Kontrol: 2/)
      assert.match(out, /Kalite 65/)
      assert.match(out, /Etki 71/)
      assert.match(out, /Hangi giriş yöntemi\?/)
      assert.match(out, /demo/)

      const toggleStatus = execFileSync(process.execPath, ['--no-warnings', TOGGLE_SCRIPT, 'status'], {
        env,
        encoding: 'utf8',
      })
      assert.match(toggleStatus, /Geçmiş: 2 kayıt/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('ogren tekrarlayan açık noktaları ve bypass kalıplarını learnings tablosuna damıtır ve temizle siler', async () => {
    const { dir, env } = makeEnv()
    try {
      for (let i = 0; i < 2; i++) {
        await recordReview(
          {
            project: '/work/demo',
            provider: 'agy',
            status: 'open',
            prompt: `hatayı düzelt ${i}`,
            quality: 40,
            impact: 50,
            open: ['Hangi dosya hedefleniyor?'],
            outcome: 'accepted',
          },
          env,
        )
        await recordReview(
          {
            project: '/work/demo',
            provider: 'bypass',
            status: 'bypass',
            prompt: 'build al',
            outcome: 'bypass',
          },
          env,
        )
      }

      const distilled = await distillLearnings({ project: '/work/demo', env })
      assert.ok(distilled.saved.length >= 2)
      const afterFirst = await listLearnings('/work/demo', env)
      const countAfterFirst = afterFirst.length

      // Aynı kayıtları yeniden taramak yeni bir tekrar değildir.
      await distillLearnings({ project: '/work/demo', env })
      const hitsOf = rows => rows.map(l => `${l.note}: ${l.hits}`).sort()
      assert.deepEqual(hitsOf(await listLearnings('/work/demo', env)), hitsOf(afterFirst))

      // One more occurrence raises hits to the number seen, and adds no row.
      await recordReview(
        {
          project: '/work/demo',
          provider: 'agy',
          status: 'open',
          prompt: 'hatayı düzelt 3',
          quality: 40,
          impact: 50,
          open: ['Hangi dosya hedefleniyor?'],
          outcome: 'accepted',
        },
        env,
      )
      await distillLearnings({ project: '/work/demo', env })
      const stored = await listLearnings('/work/demo', env)
      assert.equal(stored.length, countAfterFirst)
      const gap = stored.find(l => l.kind === 'common_gap' && l.note.includes('Hangi dosya hedefleniyor?'))
      assert.equal(gap?.hits, afterFirst.find(l => l.note === gap?.note)?.hits + 1)
      assert.equal(gap?.hits, 3)
      assert.ok(stored.some(l => l.kind === 'skip_pattern'))

      const clearLearnOut = execFileSync(
        process.execPath,
        ['--no-warnings', REPORT_SCRIPT, 'ogren', 'temizle', 'HEPSI'],
        { env, encoding: 'utf8' },
      )
      assert.match(clearLearnOut, /sıfırlandı|silindi/i)
      assert.equal((await listLearnings(undefined, env)).length, 0)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('ogren her kalıbı kendi projesine yazar, başka projenin metni denetçiye gitmez', async () => {
    const { dir, env } = makeEnv()
    try {
      for (const project of ['/work/a', '/work/a', '/work/b', '/work/b', '', '']) {
        const prompt = `${project || 'projesiz'} müşterisine fatura`
        await recordReview({ project, status: 'bypass', prompt, outcome: 'bypass' }, env)
        await recordReview({ project, status: 'open', prompt, open: [`${project || 'projesiz'} hangi dosya?`], outcome: 'accepted' }, env)
      }
      // Eski sürümün "global" yazdığı kalıp.
      await upsertLearning({ scope: 'global', kind: 'skip_pattern', note: 'eski global Acme' }, env)
      const { reviewed, saved } = await distillLearnings({ env })
      assert.equal(reviewed, 8)
      assert.deepEqual([...new Set(saved.map(item => item.scope))].sort(), ['/work/a', '/work/b'])

      const hints = await buildHistoryHints('/work/a', env)
      assert.ok(hints.includes('/work/a müşterisine') && hints.includes('/work/a hangi dosya?'))
      for (const other of ['/work/b', 'projesiz', 'Acme']) assert.equal(hints.includes(other), false, other)
      assert.equal(await buildHistoryHints('', env), '')
      assert.equal(await buildHistoryHints('/work/yeni', env), '')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('temizle <gün> silinen kayıtlardan öğrenilen metni de siler, kalanlarınkini tutar', async () => {
    const { dir, env } = makeEnv()
    try {
      const old = new Date(Date.now() - 40 * 86_400_000).toISOString()
      const jsonl = path.join(dir, 'history.jsonl')
      for (let i = 0; i < 2; i++) {
        await recordReview({ createdAt: old, project: '/work/a', status: 'bypass', prompt: 'ESKI_METIN gönder', outcome: 'bypass' }, env)
        await recordReview({ createdAt: old, project: '/work/a', status: 'open', prompt: 'x', open: ['ESKI_SORU?'], outcome: 'original' }, env)
        await recordReview({ project: '/work/a', status: 'bypass', prompt: 'YENI_METIN\n  <b>gönder</b>', outcome: 'bypass' }, env)
        await recordReview({ project: '/work/a', status: 'open', prompt: 'x', open: [`YENI_SORU ${'uzun '.repeat(60)}?`], outcome: 'accepted' }, env)
        // Aynı söz başka projede kalsa da bu projenin kalıbı silinir.
        await recordReview({ project: '/work/b', status: 'bypass', prompt: 'ESKI_METIN gönder', outcome: 'bypass' }, env)
      }
      await distillLearnings({ env })
      assert.equal((await listLearnings('/work/a', env)).length, 5)
      const kept = { created_at: new Date().toISOString(), prompt: 'YENI_SATIR' }
      fs.writeFileSync(jsonl, `${JSON.stringify({ created_at: old, prompt: 'ESKI_SATIR' })}\nbozuk\n${JSON.stringify(kept)}\n`)

      execFileSync(process.execPath, ['--no-warnings', REPORT_SCRIPT, 'temizle', '30'], { env, encoding: 'utf8' })
      const notes = (await listLearnings('/work/a', env)).map(item => item.note).join('\n')
      assert.equal(/ESKI/.test(notes), false, notes)
      assert.ok(notes.includes('YENI_METIN') && notes.includes('YENI_SORU'), notes)
      assert.equal((await listLearnings('/work/b', env)).length, 1)
      assert.equal(fs.readFileSync(jsonl, 'utf8'), `${JSON.stringify(kept)}\n`)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('veritabanı meşgulken silme "silindi" demez, kilit kalkınca siler', async () => {
    const { dir, env } = makeEnv()
    const { DatabaseSync } = await import('node:sqlite')
    const run = (language, ...args) =>
      new Promise(resolve =>
        execFile(
          process.execPath,
          ['--no-warnings', REPORT_SCRIPT, ...args],
          { env: { ...env, PROMPT_KONTROL_LANG: language }, encoding: 'utf8' },
          (error, stdout) => resolve({ language, code: error?.code ?? 0, stdout }),
        ),
      )
    try {
      await recordReview({ project: '/work/a', status: 'bypass', prompt: 'x', outcome: 'bypass' }, env)
      await upsertLearning({ scope: '/work/a', kind: 'preference', note: 'kısa yaz' }, env)
      const other = new DatabaseSync(path.join(dir, 'history.sqlite'))
      other.exec('BEGIN IMMEDIATE')
      try {
        const runs = [run('tr', 'temizle', 'hepsi'), run('tr', 'temizle', '30'), run('tr', 'ogren', 'temizle'), run('en', 'clear', 'all'), run('en', 'clear', '30')]
        for (const { language, code, stdout } of await Promise.all(runs)) {
          assert.equal(stdout.trim(), MESSAGES[language].clearFailed)
          assert.equal(code, 1)
        }
      } finally {
        other.exec('ROLLBACK')
        other.close()
      }
      assert.equal((await listLearnings(undefined, env)).length, 1)
      assert.deepEqual(await run('tr', 'temizle', 'hepsi'), { language: 'tr', code: 0, stdout: `${MESSAGES.tr.clearedAll(1, 1)}\n` })
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('formatReport no_cli sayısını gösterir', () => {
    const text = formatReport({
      days: 7,
      project: null,
      total: 2,
      counts: { clear: 0, open: 0, bypass: 0, no_cli: 2, failed: 0 },
      outcomes: {},
      avgQuality: null,
      avgImpact: null,
      qualityDelta: null,
      impactDelta: null,
      topOpen: [],
      projects: [],
      recent: [],
    }, MESSAGES.tr)
    assert.match(text, /Alt-ajan: 2/)
  })

  test('temizle parametresiz çalışınca yanlışlıkla silmez; temizle hepsi tüm kayıtları siler', async () => {
    const { dir, env } = makeEnv()
    try {
      await recordReview(
        { project: '/work/demo', provider: 'agy', status: 'clear', prompt: 'test', quality: 90, impact: 90 },
        env,
      )

      const safeWarn = execFileSync(process.execPath, ['--no-warnings', REPORT_SCRIPT, 'temizle'], {
        env,
        encoding: 'utf8',
      })
      assert.match(safeWarn, /temizle hepsi|temizle <gün>/i)
      assert.equal((await getStatsSummary(env)).total, 1)

      const wiped = execFileSync(process.execPath, ['--no-warnings', REPORT_SCRIPT, 'temizle', 'hepsi'], {
        env,
        encoding: 'utf8',
      })
      assert.match(wiped, /silindi/i)
      assert.equal((await getStatsSummary(env)).total, 0)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

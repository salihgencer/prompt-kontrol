import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { getStatsSummary, listLearnings, recordReview } from '../scripts/lib/db.mjs'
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

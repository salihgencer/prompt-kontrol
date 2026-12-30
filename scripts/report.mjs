#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  clearLearnings,
  clearReviews,
  getRecentReviewsForLearning,
  getReport,
  listLearnings,
  upsertLearning,
} from './lib/db.mjs'

function formatDelta(delta) {
  if (delta === null || delta === undefined) return ''
  if (delta > 0) return ` (+${delta})`
  if (delta < 0) return ` (${delta})`
  return ' (0)'
}

function shortProject(proj) {
  if (!proj || proj === '(bilinmiyor)') return '(bilinmiyor)'
  return path.basename(proj) || proj
}

function shortDate(iso) {
  if (!iso || iso.length < 16) return iso || ''
  return `${iso.slice(5, 10)} ${iso.slice(11, 16)}`
}

export function formatReport(data) {
  const scopeLabel = data.project ? ` · proje: ${shortProject(data.project)}` : ''
  const header = `Prompt Kontrol Raporu (son ${data.days} gün${scopeLabel})`

  if (data.total === 0) {
    return `${header}\nBu aralıkta henüz kayıt yok.`
  }

  const lines = [
    header,
    `Kontrol: ${data.total} · Net: ${data.counts.clear} · Açık karar: ${data.counts.open} · Bypass (!!): ${data.counts.bypass}` +
      (data.counts.no_cli > 0 ? ` · Alt-ajan: ${data.counts.no_cli}` : '') +
      (data.counts.failed > 0 ? ` · Başarısız: ${data.counts.failed}` : ''),
  ]

  if (data.avgQuality !== null || data.avgImpact !== null) {
    const q = data.avgQuality !== null ? `Kalite ${data.avgQuality}${formatDelta(data.qualityDelta)}` : 'Kalite -'
    const i = data.avgImpact !== null ? `Etki ${data.avgImpact}${formatDelta(data.impactDelta)}` : 'Etki -'
    lines.push(`Ortalama: ${q} · ${i}`)
  }

  const outcomePairs = Object.entries(data.outcomes || {})
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => `${key}: ${count}`)
  if (outcomePairs.length > 0) {
    lines.push(`Sonuç dağılımı: ${outcomePairs.join(' · ')}`)
  }

  if (data.topOpen.length > 0) {
    lines.push('', 'En sık açık kalanlar:')
    for (const item of data.topOpen) {
      lines.push(`- ${item.question} (${item.count})`)
    }
  }

  if (!data.project && data.projects.length > 0) {
    lines.push('', 'Proje özeti:')
    for (const proj of data.projects) {
      const scores =
        proj.avgQuality !== null && proj.avgImpact !== null
          ? ` · Kalite ${proj.avgQuality} · Etki ${proj.avgImpact}`
          : ''
      lines.push(`- ${shortProject(proj.project)}: ${proj.total} kontrol${scores}`)
    }
  }

  if (data.recent.length > 0) {
    lines.push('', 'Son kayıtlar:')
    for (const row of data.recent) {
      const scoreText =
        typeof row.quality === 'number' && typeof row.impact === 'number'
          ? `K:${row.quality} E:${row.impact}`
          : 'K:- E:-'
      const stateText = row.outcome && row.outcome !== row.status ? `${row.status} -> ${row.outcome}` : row.status
      const snippet = String(row.prompt || '').replace(/\s+/g, ' ').slice(0, 70)
      lines.push(`- ${shortDate(row.createdAt)} | ${scoreText} | ${stateText} | "${snippet}"`)
    }
  }

  return lines.join('\n')
}

export async function distillLearnings({ project, env = process.env } = {}) {
  const scope = project || 'global'
  const rows = await getRecentReviewsForLearning({ limit: 50, project }, env)
  const saved = []

  const gapCounts = new Map()
  const bypassCounts = new Map()
  const rejectedOpens = new Map()

  for (const row of rows) {
    if (row.status === 'bypass') {
      const cleaned = row.prompt.replace(/\s+/g, ' ').trim().slice(0, 60)
      if (cleaned) bypassCounts.set(cleaned, (bypassCounts.get(cleaned) ?? 0) + 1)
      continue
    }
    if (row.status === 'open') {
      for (const q of row.open) {
        const key = q.trim()
        if (!key) continue
        gapCounts.set(key, (gapCounts.get(key) ?? 0) + 1)
        if (row.outcome === 'original') {
          rejectedOpens.set(key, (rejectedOpens.get(key) ?? 0) + 1)
        }
      }
    }
  }

  for (const [question, count] of [...gapCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)) {
    if (count < 2) continue
    const note = `Sık açık kalan soru: ${question}`
    if (await upsertLearning({ scope, kind: 'common_gap', note, seen: count }, env)) {
      saved.push({ scope, kind: 'common_gap', note })
    }
  }

  for (const [question, count] of [...rejectedOpens.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)) {
    if (count < 2) continue
    const note = `Kullanıcı bu uyarıda kendi promptunu tercih etti: ${question}`
    if (await upsertLearning({ scope, kind: 'skip_pattern', note, seen: count }, env)) {
      saved.push({ scope, kind: 'skip_pattern', note })
    }
  }

  for (const [prompt, count] of [...bypassCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)) {
    if (count < 2) continue
    const note = `!! ile sık geçilen rutin komut: "${prompt}"`
    if (await upsertLearning({ scope, kind: 'skip_pattern', note, seen: count }, env)) {
      saved.push({ scope, kind: 'skip_pattern', note })
    }
  }

  return { reviewed: rows.length, saved }
}

async function runCli(argv, env = process.env) {
  const cmd = (argv[0] || 'rapor').trim().toLowerCase()
  const rest = argv.slice(1)

  if (cmd === 'rapor' || cmd === 'report') {
    let days = 30
    let project
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i]
      if (arg === '--proje' || arg === '--project') {
        const next = rest[i + 1]
        if (next && !next.startsWith('-')) {
          project = rest[++i]
        } else {
          project = process.cwd()
        }
      } else if (/^\d+$/.test(arg)) {
        days = Number(arg)
      }
    }
    const data = await getReport({ days, project }, env)
    console.log(formatReport(data))
    return
  }

  if (cmd === 'ogren' || cmd === 'öğren' || cmd === 'learn') {
    const sub = (rest[0] || '').trim().toLowerCase()
    if (sub === 'temizle' || sub === 'clear') {
      const rawScope = (rest[1] || '').trim()
      const lowerScope = rawScope.toLowerCase()
      const scope = rawScope && lowerScope !== 'hepsi' && lowerScope !== 'all' ? rawScope : undefined
      const removed = await clearLearnings(scope, env)
      console.log(`Öğrenilmiş kurallar sıfırlandı (${removed} kayıt silindi).`)
      return
    }
    if (sub === 'liste' || sub === 'list') {
      const items = await listLearnings(undefined, env)
      if (items.length === 0) {
        console.log('Henüz öğrenilmiş kural yok.')
        return
      }
      console.log('Öğrenilmiş kurallar:')
      for (const item of items) {
        console.log(`- [${item.scope === 'global' ? 'global' : shortProject(item.scope)} / ${item.kind}] (${item.hits}x) ${item.note}`)
      }
      return
    }

    let project
    if (sub === 'global' || sub === '') {
      project = undefined
    } else if (sub === 'proje' || sub === 'project') {
      project = rest[1] || process.cwd()
    } else if (sub === '--proje' || sub === '--project') {
      project = rest[1] || process.cwd()
    } else {
      project = rest[0]
    }
    const { reviewed, saved } = await distillLearnings({ project, env })
    if (saved.length === 0) {
      console.log(`Son ${reviewed} kayıt tarandı; henüz tekrarlayan yeni bir kalıp (en az 2x) bulunamadı.`)
      return
    }
    console.log(`${reviewed} kayıt analiz edildi, ${saved.length} kalıp öğrenildi:`)
    for (const item of saved) {
      console.log(`- [${item.kind}] ${item.note}`)
    }
    return
  }

  if (cmd === 'temizle' || cmd === 'clear') {
    const target = (rest[0] || '').trim().toLowerCase()
    if (!target) {
      console.log('Yanlışlıkla silmeyi önlemek için kapsam belirtin: `temizle <gün>` (ör. `temizle 30`) veya `temizle hepsi`.')
      return
    }
    if (target === 'hepsi' || target === 'all') {
      const reviewsRemoved = await clearReviews({}, env)
      const learningsRemoved = await clearLearnings(undefined, env)
      console.log(`Geçmiş temizlendi: ${reviewsRemoved} kontrol kaydı ve ${learningsRemoved} öğrenilmiş kural silindi.`)
      return
    }
    if (/^\d+$/.test(target) && Number(target) > 0) {
      const days = Number(target)
      const removed = await clearReviews({ olderThanDays: days }, env)
      console.log(`${days} günden eski ${removed} kontrol kaydı silindi.`)
      return
    }
    console.log('Geçersiz parametre. Kullanım: `temizle <gün>` veya `temizle hepsi`.')
    return
  }

  console.log('Kullanım: node --no-warnings scripts/report.mjs [rapor [gün] [--proje <yol>] | ogren [liste|temizle|proje|global] | temizle <gün|hepsi>]')
}

function isMainModule() {
  if (!process.argv[1]) return false
  const selfPath = fileURLToPath(import.meta.url)
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath)
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(selfPath)
  }
}

if (isMainModule()) {
  await runCli(process.argv.slice(2), process.env)
}

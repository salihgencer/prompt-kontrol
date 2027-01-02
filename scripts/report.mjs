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
  listProjects,
  pruneLearnings,
  sanitizeHintText,
  upsertLearning,
} from './lib/db.mjs'
import { MESSAGES, plainWord } from './lib/messages.mjs'
import { messages } from './lib/state.mjs'

function formatDelta(delta) {
  if (delta === null || delta === undefined) return ''
  if (delta > 0) return ` (+${delta})`
  if (delta < 0) return ` (${delta})`
  return ' (0)'
}

function shortProject(m, proj) {
  return proj ? path.basename(proj) || proj : m.unknownProject
}

/** The stored UTC time in the person's own time zone, as their region writes it. */
function shortDate(m, iso) {
  const date = new Date(iso ?? '')
  if (Number.isNaN(date.getTime())) return iso || ''
  // en-GB stays en-GB; a region of another language would bring its month names.
  const system = Intl.DateTimeFormat().resolvedOptions().locale
  const locale = system.slice(0, 2) === m.locale.slice(0, 2) ? system : m.locale
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

export function formatReport(data, m = messages()) {
  const header = m.reportTitle(data.days, data.project ? shortProject(m, data.project) : '')

  if (data.total === 0) return `${header}\n${m.reportEmpty}`

  const lines = [header, m.counts({ total: data.total, ...data.counts })]

  if (data.avgQuality !== null || data.avgImpact !== null) {
    const q = data.avgQuality !== null ? `${data.avgQuality}${formatDelta(data.qualityDelta)}` : '-'
    const i = data.avgImpact !== null ? `${data.avgImpact}${formatDelta(data.impactDelta)}` : '-'
    lines.push(m.average(m.score(q, i)))
  }

  const outcomePairs = Object.entries(data.outcomes || {})
    .filter(([, count]) => count > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([key, count]) => `${key}: ${count}`)
  if (outcomePairs.length > 0) {
    lines.push(m.outcomes(outcomePairs.join(' · ')))
  }

  if (data.topOpen.length > 0) {
    lines.push('', m.topOpen)
    for (const item of data.topOpen) {
      lines.push(`- ${item.question} (${item.count})`)
    }
  }

  if (!data.project && data.projects.length > 0) {
    lines.push('', m.projects)
    for (const proj of data.projects) {
      const scores =
        proj.avgQuality !== null && proj.avgImpact !== null
          ? m.score(proj.avgQuality, proj.avgImpact)
          : ''
      lines.push(m.projectLine(shortProject(m, proj.project), proj.total, scores))
    }
  }

  if (data.recent.length > 0) {
    lines.push('', m.recent)
    for (const row of data.recent) {
      const scoreText =
        typeof row.quality === 'number' && typeof row.impact === 'number'
          ? m.shortScore(row.quality, row.impact)
          : m.shortScore('-', '-')
      const stateText = row.outcome && row.outcome !== row.status ? `${row.status} -> ${row.outcome}` : row.status
      const snippet = String(row.prompt || '').replace(/\s+/g, ' ').slice(0, 70)
      lines.push(`- ${shortDate(m, row.createdAt)} | ${scoreText} | ${stateText} | "${snippet}"`)
    }
  }

  return lines.join('\n')
}

function bypassPattern(prompt) {
  return prompt.replace(/\s+/g, ' ').trim().slice(0, 60)
}

/** Every note `distillLearnings` could write from this record, in either language. */
function notesOf({ status, prompt, open }) {
  return Object.values(MESSAGES).flatMap(m =>
    status === 'bypass'
      ? [m.oftenBypassed(bypassPattern(prompt))]
      : open.flatMap(question => [m.commonGap(question.trim()), m.preferredOwn(question.trim())]),
  )
}

/** Prints what was deleted, or that it was not: the person must not believe that text is gone. */
function tellCleared(m, counts, text) {
  if (!counts.includes(null)) return console.log(text)
  console.log(m.clearFailed)
  process.exitCode = 1
}

/** Each project learns from its own records only; without `project`, every project does. */
export async function distillLearnings({ project, env = process.env } = {}) {
  if (!project) {
    const all = { reviewed: 0, saved: [] }
    for (const one of await listProjects(env)) {
      const { reviewed, saved } = await distillLearnings({ project: one, env })
      all.reviewed += reviewed
      all.saved.push(...saved)
    }
    return all
  }

  const scope = project
  const m = messages(env)
  const known = new Set((await listLearnings(scope, env)).map(item => item.note))
  /** A note learned in the other language stays that note, rather than being learned twice. */
  const noteFor = (name, text) =>
    Object.values(MESSAGES)
      .map(one => one[name](text))
      .find(note => known.has(sanitizeHintText(note))) ?? m[name](text)
  const rows = await getRecentReviewsForLearning({ limit: 50, project }, env)
  const saved = []

  const gapCounts = new Map()
  const bypassCounts = new Map()
  const rejectedOpens = new Map()

  for (const row of rows) {
    if (row.status === 'bypass') {
      const cleaned = bypassPattern(row.prompt)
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
    const note = noteFor('commonGap', question)
    if (await upsertLearning({ scope, kind: 'common_gap', note, seen: count }, env)) {
      saved.push({ scope, kind: 'common_gap', note })
    }
  }

  for (const [question, count] of [...rejectedOpens.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2)) {
    if (count < 2) continue
    const note = noteFor('preferredOwn', question)
    if (await upsertLearning({ scope, kind: 'skip_pattern', note, seen: count }, env)) {
      saved.push({ scope, kind: 'skip_pattern', note })
    }
  }

  for (const [prompt, count] of [...bypassCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)) {
    if (count < 2) continue
    const note = noteFor('oftenBypassed', prompt)
    if (await upsertLearning({ scope, kind: 'skip_pattern', note, seen: count }, env)) {
      saved.push({ scope, kind: 'skip_pattern', note })
    }
  }

  return { reviewed: rows.length, saved }
}

async function runCli(argv, env = process.env) {
  const m = messages(env)
  const cmd = plainWord(argv[0]) || 'rapor'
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
    console.log(formatReport(data, m))
    return
  }

  if (cmd === 'ogren' || cmd === 'öğren' || cmd === 'learn') {
    const sub = plainWord(rest[0])
    if (sub === 'temizle' || sub === 'clear') {
      const rawScope = (rest[1] || '').trim()
      const lowerScope = rawScope.toLowerCase()
      const scope = rawScope && lowerScope !== 'hepsi' && lowerScope !== 'all' ? rawScope : undefined
      const removed = await clearLearnings(scope, env)
      tellCleared(m, [removed], m.learningsCleared(removed))
      return
    }
    if (sub === 'liste' || sub === 'list') {
      const items = await listLearnings(undefined, env)
      if (items.length === 0) {
        console.log(m.noLearnings)
        return
      }
      console.log(m.learnings)
      for (const item of items) {
        console.log(`- [${item.scope === 'global' ? 'global' : shortProject(m, item.scope)} / ${item.kind}] (${item.hits}x) ${item.note}`)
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
      console.log(m.nothingLearned(reviewed))
      return
    }
    console.log(m.learned(reviewed, saved.length))
    for (const item of saved) {
      console.log(`- [${shortProject(m, item.scope)} / ${item.kind}] ${item.note}`)
    }
    return
  }

  if (cmd === 'temizle' || cmd === 'clear') {
    const target = plainWord(rest[0])
    if (!target) {
      console.log(m.clearNeedsScope)
      return
    }
    if (target === 'hepsi' || target === 'all') {
      const reviewsRemoved = await clearReviews({}, env)
      const learningsRemoved = await clearLearnings(undefined, env)
      tellCleared(m, [reviewsRemoved, learningsRemoved], m.clearedAll(reviewsRemoved, learningsRemoved))
      return
    }
    if (/^\d+$/.test(target) && Number(target) > 0) {
      const days = Number(target)
      const removed = await clearReviews({ olderThanDays: days }, env)
      const pruned = await pruneLearnings(notesOf, env)
      tellCleared(m, [removed, pruned], m.clearedOld(days, removed))
      return
    }
    console.log(m.clearInvalid)
    return
  }

  console.log(m.reportUsage)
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

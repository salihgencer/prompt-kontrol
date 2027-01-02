import fs from 'node:fs'
import path from 'node:path'

import { shorten } from './context.mjs'
import { maskSecrets } from './mask.mjs'
import { withoutMark } from './quote.mjs'
import { isHistoryOff, messages, resolveStateDir } from './state.mjs'

const MAX_STORED_PROMPT = 2_000
const MAX_STORED_SUGGESTION = 2_000
const MAX_STORED_REPLY = 1_000
const MAX_LEARNING_NOTE = 200
const MAX_HINTS_CHARS = 800

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL,
  conversation_id TEXT,
  project TEXT,
  provider TEXT,
  status TEXT NOT NULL,
  prompt TEXT NOT NULL,
  quality INTEGER,
  impact INTEGER,
  open_json TEXT NOT NULL DEFAULT '[]',
  suggestion TEXT NOT NULL DEFAULT '',
  has_guesses INTEGER NOT NULL DEFAULT 0,
  latency_ms INTEGER,
  outcome TEXT,
  user_response TEXT,
  assistant_reply TEXT
);
CREATE INDEX IF NOT EXISTS idx_reviews_created_at ON reviews(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_project_created ON reviews(project, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_conv ON reviews(conversation_id, id DESC);

CREATE TABLE IF NOT EXISTS learnings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  scope TEXT NOT NULL,
  kind TEXT NOT NULL,
  note TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  UNIQUE(scope, kind, note)
);
CREATE INDEX IF NOT EXISTS idx_learnings_scope_hits ON learnings(scope, hits DESC, updated_at DESC);
`

let sqliteModulePromise

async function loadSqlite() {
  if (sqliteModulePromise === undefined) {
    sqliteModulePromise = import('node:sqlite').catch(() => null)
  }
  return sqliteModulePromise
}

function ensureStateDir(env) {
  const dir = resolveStateDir(env)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (process.platform !== 'win32') {
    try {
      fs.chmodSync(dir, 0o700)
    } catch {
      // Ignore permission errors on unsupported filesystems.
    }
  }
  return dir
}

function dbFilePath(env) {
  return path.join(resolveStateDir(env), 'history.sqlite')
}

function jsonlFilePath(env) {
  return path.join(resolveStateDir(env), 'history.jsonl')
}

function chmodPrivate(filePath) {
  if (process.platform === 'win32') return
  try {
    if (fs.existsSync(filePath)) fs.chmodSync(filePath, 0o600)
  } catch {
    // Ignore permission errors on unsupported filesystems.
  }
}

/** `failedValue` is for callers that must tell "could not" from "nothing there". */
async function withDb(env, fn, fallbackValue, failedValue = fallbackValue) {
  const sqlite = await loadSqlite()
  if (!sqlite?.DatabaseSync) return fallbackValue

  let db
  try {
    ensureStateDir(env)
    const file = dbFilePath(env)
    db = new sqlite.DatabaseSync(file)
    db.exec('PRAGMA busy_timeout = 2000; PRAGMA journal_mode = WAL;')
    db.exec(SCHEMA_SQL)
    chmodPrivate(file)
    chmodPrivate(`${file}-wal`)
    chmodPrivate(`${file}-shm`)
    return fn(db)
  } catch {
    return failedValue
  } finally {
    try {
      db?.close()
    } catch {
      // Ignore close errors.
    }
  }
}

/** A deleted row stays readable in the file until its pages are rewritten. */
function purgeDeleted(db) {
  try {
    db.exec('VACUUM; PRAGMA wal_checkpoint(TRUNCATE);')
  } catch {
    // Another session holds the database: the rows are gone, their pages follow later.
  }
}

export function sanitizeHintText(text) {
  return withoutMark(String(text ?? ''))
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function storedNote(note) {
  return sanitizeHintText(note).slice(0, MAX_LEARNING_NOTE)
}

function parseOpen(json) {
  try {
    const parsed = JSON.parse(json || '[]')
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function clip(value, max, hidden) {
  if (typeof value !== 'string') return ''
  return shorten(maskSecrets(value.trim(), hidden), max)
}

function appendJsonlFallback(record, env) {
  try {
    ensureStateDir(env)
    const file = jsonlFilePath(env)
    fs.appendFileSync(file, JSON.stringify(record) + '\n', 'utf8')
    chmodPrivate(file)
  } catch {
    // Fail open.
  }
}

function emptyReport(days, project) {
  return {
    days,
    project: project ?? null,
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
  }
}

export async function recordReview(entry, env = process.env) {
  if (isHistoryOff(env)) return null

  const { hidden } = messages(env)
  const createdAt = typeof entry?.createdAt === 'string' ? entry.createdAt : new Date().toISOString()
  const openList = Array.isArray(entry?.open)
    ? entry.open.filter(one => typeof one === 'string' && one.trim() !== '').slice(0, 3).map(one => maskSecrets(one, hidden))
    : []
  const payload = {
    created_at: createdAt,
    conversation_id: typeof entry?.conversationId === 'string' ? entry.conversationId : null,
    project: typeof entry?.project === 'string' && entry.project.trim() ? entry.project.trim() : null,
    provider: typeof entry?.provider === 'string' ? entry.provider : null,
    status: typeof entry?.status === 'string' ? entry.status : 'unknown',
    prompt: clip(entry?.prompt ?? '', MAX_STORED_PROMPT, hidden),
    quality: typeof entry?.quality === 'number' && Number.isFinite(entry.quality) ? Math.round(entry.quality) : null,
    impact: typeof entry?.impact === 'number' && Number.isFinite(entry.impact) ? Math.round(entry.impact) : null,
    open_json: JSON.stringify(openList),
    suggestion: clip(entry?.suggestion ?? '', MAX_STORED_SUGGESTION, hidden),
    has_guesses: entry?.hasGuesses ? 1 : 0,
    latency_ms: typeof entry?.latencyMs === 'number' && Number.isFinite(entry.latencyMs) ? Math.max(0, Math.round(entry.latencyMs)) : null,
    outcome: typeof entry?.outcome === 'string' ? entry.outcome : null,
    user_response: entry?.userResponse ? clip(entry.userResponse, MAX_STORED_REPLY, hidden) : null,
    assistant_reply: entry?.assistantReply ? clip(entry.assistantReply, MAX_STORED_REPLY, hidden) : null,
  }

  const sqlite = await loadSqlite()
  if (!sqlite?.DatabaseSync) {
    appendJsonlFallback(payload, env)
    return null
  }

  return withDb(
    env,
    db => {
      const stmt = db.prepare(`
        INSERT INTO reviews (
          created_at, conversation_id, project, provider, status, prompt,
          quality, impact, open_json, suggestion, has_guesses, latency_ms,
          outcome, user_response, assistant_reply
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      const info = stmt.run(
        payload.created_at,
        payload.conversation_id,
        payload.project,
        payload.provider,
        payload.status,
        payload.prompt,
        payload.quality,
        payload.impact,
        payload.open_json,
        payload.suggestion,
        payload.has_guesses,
        payload.latency_ms,
        payload.outcome,
        payload.user_response,
        payload.assistant_reply,
      )
      return Number(info.lastInsertRowid)
    },
    null,
  )
}

export async function updateReviewOutcome(id, patch, env = process.env) {
  if (!Number.isInteger(id) || id <= 0) return false
  const { hidden } = messages(env)
  return withDb(
    env,
    db => {
      const current = db.prepare('SELECT id, outcome, user_response, assistant_reply FROM reviews WHERE id = ?').get(id)
      if (!current) return false

      const outcome = typeof patch?.outcome === 'string' ? patch.outcome : current.outcome
      const userResponse =
        typeof patch?.userResponse === 'string' && patch.userResponse.trim()
          ? clip(patch.userResponse, MAX_STORED_REPLY, hidden)
          : current.user_response
      const assistantReply =
        typeof patch?.assistantReply === 'string' && patch.assistantReply.trim()
          ? clip(patch.assistantReply, MAX_STORED_REPLY, hidden)
          : current.assistant_reply

      db.prepare('UPDATE reviews SET outcome = ?, user_response = ?, assistant_reply = ? WHERE id = ?').run(
        outcome,
        userResponse,
        assistantReply,
        id,
      )
      return true
    },
    false,
  )
}

/**
 * `seen`: how often a scan found the note, so scanning the same rows again
 * changes nothing. Without it, each call counts as one more time.
 */
export async function upsertLearning(
  { scope = 'global', kind = 'preference', note, seen },
  env = process.env,
) {
  const cleanNote = storedNote(note)
  if (!cleanNote) return false
  const cleanScope = typeof scope === 'string' && scope.trim() ? scope.trim() : 'global'
  const cleanKind = ['skip_pattern', 'common_gap', 'preference'].includes(kind) ? kind : 'preference'
  const now = new Date().toISOString()

  return withDb(
    env,
    db => {
      db.prepare(`
        INSERT INTO learnings (scope, kind, note, hits, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(scope, kind, note) DO UPDATE SET
          hits = ${seen === undefined ? 'hits + 1' : 'MAX(hits, excluded.hits)'},
          updated_at = excluded.updated_at
      `).run(cleanScope, cleanKind, cleanNote, seen ?? 1, now)
      return true
    },
    false,
  )
}

export async function listLearnings(scope, env = process.env) {
  return withDb(
    env,
    db => {
      const rows = scope
        ? db
            .prepare(
              'SELECT id, scope, kind, note, hits, updated_at FROM learnings WHERE scope = ? ORDER BY hits DESC, updated_at DESC LIMIT 20',
            )
            .all(scope)
        : db
            .prepare('SELECT id, scope, kind, note, hits, updated_at FROM learnings ORDER BY hits DESC, updated_at DESC LIMIT 50')
            .all()
      return rows.map(r => ({
        id: Number(r.id),
        scope: r.scope,
        kind: r.kind,
        note: r.note,
        hits: Number(r.hits),
        updatedAt: r.updated_at,
      }))
    },
    [],
  )
}

/** How many were deleted; null when the database could not be changed. */
export async function clearLearnings(scope, env = process.env) {
  return withDb(
    env,
    db => {
      const info = scope
        ? db.prepare('DELETE FROM learnings WHERE scope = ?').run(scope)
        : db.prepare('DELETE FROM learnings').run()
      purgeDeleted(db)
      return Number(info.changes ?? 0)
    },
    0,
    null,
  )
}

/** Every project with a record; a record without one teaches nothing, as it could be anyone's. */
export async function listProjects(env = process.env) {
  return withDb(
    env,
    db => db.prepare("SELECT DISTINCT project FROM reviews WHERE project <> '' ORDER BY project").all().map(row => row.project),
    [],
  )
}

/**
 * Deletes what was learned from records that are gone. `notesOf` gives every
 * note a remaining record could have taught. Null when the database could not
 * be changed.
 */
export async function pruneLearnings(notesOf, env = process.env) {
  return withDb(
    env,
    db => {
      const alive = new Set()
      for (const row of db.prepare("SELECT project, status, prompt, open_json FROM reviews WHERE status IN ('open', 'bypass')").iterate()) {
        for (const note of notesOf({ status: row.status, prompt: row.prompt, open: parseOpen(row.open_json) })) {
          const stored = storedNote(note)
          // `global`: versions before 0.9.4 kept every project's patterns there.
          alive.add(JSON.stringify([row.project, stored])).add(JSON.stringify(['global', stored]))
        }
      }
      const gone = db
        .prepare("SELECT id, scope, note FROM learnings WHERE kind IN ('common_gap', 'skip_pattern')")
        .all()
        .filter(row => !alive.has(JSON.stringify([row.scope, row.note])))
      const remove = db.prepare('DELETE FROM learnings WHERE id = ?')
      for (const row of gone) remove.run(row.id)
      if (gone.length > 0) purgeDeleted(db)
      return gone.length
    },
    0,
    null,
  )
}

/** The file used where `node:sqlite` is missing; a line that cannot be dated goes too. */
function clearJsonl(cutoff, env) {
  const file = jsonlFilePath(env)
  try {
    const kept = fs
      .readFileSync(file, 'utf8')
      .split('\n')
      .filter(line => {
        try {
          return JSON.parse(line).created_at >= cutoff
        } catch {
          return false
        }
      })
    fs.writeFileSync(file, kept.map(line => `${line}\n`).join(''), 'utf8')
  } catch {
    // No such file.
  }
}

/** How many were deleted; null when the database could not be changed. */
export async function clearReviews({ olderThanDays } = {}, env = process.env) {
  if (olderThanDays !== undefined) {
    if (typeof olderThanDays !== 'number' || !Number.isFinite(olderThanDays) || olderThanDays <= 0) {
      return 0
    }
  }
  const cutoff = olderThanDays && new Date(Date.now() - olderThanDays * 86_400_000).toISOString()
  if (cutoff) {
    clearJsonl(cutoff, env)
  } else {
    fs.rmSync(jsonlFilePath(env), { force: true })
    fs.rmSync(path.join(resolveStateDir(env), 'last-error.log'), { force: true })
  }

  return withDb(
    env,
    db => {
      if (cutoff) {
        const info = db.prepare('DELETE FROM reviews WHERE created_at < ?').run(cutoff)
        purgeDeleted(db)
        return Number(info.changes ?? 0)
      }
      const info = db.prepare('DELETE FROM reviews').run()
      purgeDeleted(db)
      return Number(info.changes ?? 0)
    },
    0,
    null,
  )
}

/** Only from this project's own records: the reviewer must not get another project's text. */
export async function buildHistoryHints(project, env = process.env) {
  if (!project) return ''

  return withDb(
    env,
    db => {
      const lines = []
      const learnings = db
        .prepare('SELECT kind, note FROM learnings WHERE scope = ? ORDER BY hits DESC, updated_at DESC LIMIT 5')
        .all(project)

      for (const item of learnings) {
        const clean = sanitizeHintText(item.note)
        if (clean) lines.push(`- [${item.kind}] ${clean}`)
      }

      const bypassRows = db
        .prepare("SELECT prompt FROM reviews WHERE status = 'bypass' AND project = ? ORDER BY created_at DESC LIMIT 3")
        .all(project)

      if (bypassRows.length > 0) {
        const samples = bypassRows
          .map(r => `"${sanitizeHintText(r.prompt).slice(0, 60)}"`)
          .filter(s => s !== '""')
        if (samples.length > 0) {
          lines.push(`- Recently bypassed with !! (avoid over-asking similar prompts): ${samples.join(', ')}`)
        }
      }

      if (lines.length === 0) return ''

      const openTag = '<history_hints>\n'
      const closeTag = '\n</history_hints>'
      const maxBody = MAX_HINTS_CHARS - openTag.length - closeTag.length
      const body = []
      let used = 0
      for (const line of lines) {
        const extra = body.length === 0 ? line.length : line.length + 1
        if (used + extra > maxBody) {
          const room = maxBody - used - (body.length === 0 ? 0 : 1)
          if (room > 20) body.push(line.slice(0, room - 1) + '…')
          break
        }
        body.push(line)
        used += extra
      }
      if (body.length === 0) return ''
      return `${openTag}${body.join('\n')}${closeTag}`
    },
    '',
  )
}

function roundAvg(sum, count) {
  return count > 0 ? Math.round(sum / count) : null
}

export async function getReport({ days = 30, project } = {}, env = process.env) {
  const safeDays = typeof days === 'number' && Number.isFinite(days) && days > 0 ? Math.round(days) : 30
  const fallback = emptyReport(safeDays, project)

  return withDb(
    env,
    db => {
      const now = Date.now()
      const since = new Date(now - safeDays * 86_400_000).toISOString()
      const prevSince = new Date(now - 2 * safeDays * 86_400_000).toISOString()

      const rows = project
        ? db
            .prepare('SELECT * FROM reviews WHERE created_at >= ? AND project = ? ORDER BY created_at DESC')
            .all(since, project)
        : db.prepare('SELECT * FROM reviews WHERE created_at >= ? ORDER BY created_at DESC').all(since)

      const prevRows = project
        ? db
            .prepare('SELECT quality, impact FROM reviews WHERE created_at >= ? AND created_at < ? AND project = ?')
            .all(prevSince, since, project)
        : db
            .prepare('SELECT quality, impact FROM reviews WHERE created_at >= ? AND created_at < ?')
            .all(prevSince, since)

      const counts = { clear: 0, open: 0, bypass: 0, no_cli: 0, failed: 0 }
      const outcomes = {}
      const openFreq = new Map()
      const projectMap = new Map()
      let qSum = 0
      let qCnt = 0
      let iSum = 0
      let iCnt = 0

      for (const r of rows) {
        if (r.status in counts) counts[r.status] += 1
        if (r.outcome) outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1
        if (typeof r.quality === 'number') {
          qSum += r.quality
          qCnt += 1
        }
        if (typeof r.impact === 'number') {
          iSum += r.impact
          iCnt += 1
        }

        try {
          const opens = JSON.parse(r.open_json || '[]')
          if (Array.isArray(opens)) {
            for (const q of opens) {
              if (typeof q === 'string' && q.trim()) {
                const key = q.trim()
                openFreq.set(key, (openFreq.get(key) ?? 0) + 1)
              }
            }
          }
        } catch {
          // Ignore malformed open_json.
        }

        const projKey = r.project || ''
        const acc = projectMap.get(projKey) ?? { project: projKey, total: 0, qSum: 0, qCnt: 0, iSum: 0, iCnt: 0 }
        acc.total += 1
        if (typeof r.quality === 'number') {
          acc.qSum += r.quality
          acc.qCnt += 1
        }
        if (typeof r.impact === 'number') {
          acc.iSum += r.impact
          acc.iCnt += 1
        }
        projectMap.set(projKey, acc)
      }

      let pqSum = 0
      let pqCnt = 0
      let piSum = 0
      let piCnt = 0
      for (const r of prevRows) {
        if (typeof r.quality === 'number') {
          pqSum += r.quality
          pqCnt += 1
        }
        if (typeof r.impact === 'number') {
          piSum += r.impact
          piCnt += 1
        }
      }

      const avgQuality = roundAvg(qSum, qCnt)
      const avgImpact = roundAvg(iSum, iCnt)
      const prevQuality = roundAvg(pqSum, pqCnt)
      const prevImpact = roundAvg(piSum, piCnt)

      const topOpen = [...openFreq.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([question, count]) => ({ question, count }))

      const projects = [...projectMap.values()]
        .sort((a, b) => b.total - a.total)
        .slice(0, 8)
        .map(p => ({
          project: p.project,
          total: p.total,
          avgQuality: roundAvg(p.qSum, p.qCnt),
          avgImpact: roundAvg(p.iSum, p.iCnt),
        }))

      const recent = rows.slice(0, 5).map(r => ({
        id: Number(r.id),
        createdAt: r.created_at,
        project: r.project,
        provider: r.provider,
        status: r.status,
        prompt: r.prompt,
        quality: r.quality,
        impact: r.impact,
        outcome: r.outcome,
        userResponse: r.user_response,
        assistantReply: r.assistant_reply,
      }))

      return {
        days: safeDays,
        project: project ?? null,
        total: rows.length,
        counts,
        outcomes,
        avgQuality,
        avgImpact,
        qualityDelta: avgQuality !== null && prevQuality !== null ? avgQuality - prevQuality : null,
        impactDelta: avgImpact !== null && prevImpact !== null ? avgImpact - prevImpact : null,
        topOpen,
        projects,
        recent,
      }
    },
    fallback,
  )
}

export async function getRecentReviewsForLearning({ limit = 40, project } = {}, env = process.env) {
  return withDb(
    env,
    db => {
      const safeLimit = Math.max(1, Math.min(100, Math.round(limit)))
      const rows = project
        ? db
            .prepare(
              "SELECT id, project, status, prompt, quality, impact, open_json, suggestion, outcome, user_response FROM reviews WHERE status IN ('open', 'bypass') AND project = ? ORDER BY created_at DESC LIMIT ?",
            )
            .all(project, safeLimit)
        : db
            .prepare(
              "SELECT id, project, status, prompt, quality, impact, open_json, suggestion, outcome, user_response FROM reviews WHERE status IN ('open', 'bypass') ORDER BY created_at DESC LIMIT ?",
            )
            .all(safeLimit)
      return rows.map(r => ({
        id: Number(r.id),
        project: r.project,
        status: r.status,
        prompt: r.prompt,
        quality: r.quality,
        impact: r.impact,
        open: parseOpen(r.open_json),
        suggestion: r.suggestion,
        outcome: r.outcome,
        userResponse: r.user_response,
      }))
    },
    [],
  )
}

export async function getStatsSummary(env = process.env) {
  const sqlite = await loadSqlite()
  if (!sqlite?.DatabaseSync) {
    return { total: 0, learnings: 0, backend: 'jsonl' }
  }
  return withDb(
    env,
    db => {
      const rev = db.prepare('SELECT COUNT(*) AS c FROM reviews').get()
      const lrn = db.prepare('SELECT COUNT(*) AS c FROM learnings').get()
      return {
        total: Number(rev?.c ?? 0),
        learnings: Number(lrn?.c ?? 0),
        backend: 'sqlite',
      }
    },
    { total: 0, learnings: 0, backend: 'sqlite' },
  )
}

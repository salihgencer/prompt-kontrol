import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'

const MAX_CONVERSATION = 24_000
const MAX_MESSAGE = 3_000
const MAX_RULES = 4_000
const MAX_GIT = 1_500
const RECENT = 60
const GIT_TIMEOUT_MS = 2_000

const RULE_FILES = ['GEMINI.md', 'AGENTS.md', 'CLAUDE.md']

/** Rows the engine or a skill wrote under the user's role, not the person. */
export function isTyped(row) {
  return !/^\s*(<|Base directory for this skill:)/.test(row.text)
}

/** Keeps both ends: a message's question usually stands at its end. */
export function shorten(text, max) {
  if (text.length <= max) return text
  const head = Math.floor(max / 3)

  return `${text.slice(0, head)} […] ${text.slice(head + 5 - max)}`
}

function extractText(value) {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) {
    return value
      .map(part => {
        if (typeof part === 'string') return part
        if (part && typeof part === 'object' && typeof part.text === 'string') {
          if (part.type === undefined || part.type === 'text' || part.type === 'output_text' || part.type === 'input_text') {
            return part.text
          }
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  if (value && typeof value === 'object') {
    if (typeof value.text === 'string') return value.text
    if (value.parts !== undefined) return extractText(value.parts)
    if (value.content !== undefined) return extractText(value.content)
  }
  return ''
}

function normalizeRole(rawRole) {
  if (rawRole === 'user' || rawRole === 'human') return 'user'
  if (rawRole === 'assistant' || rawRole === 'model') return 'assistant'
  return null
}

/**
 * A step of Antigravity's transcript.jsonl. Tool output (GENERIC), system
 * messages and planner steps that only call tools are not part of the talk.
 */
function parseAntigravityStep(entry) {
  if (typeof entry.content !== 'string') return null
  if (entry.type === 'PLANNER_RESPONSE') {
    return entry.content.trim() ? { role: 'assistant', text: entry.content } : null
  }
  if (entry.type !== 'USER_INPUT') return null

  // The person's words come wrapped, followed by metadata blocks of the app.
  const wrapped = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/.exec(entry.content)
  const text = (wrapped ? wrapped[1] : entry.content).trim()
  return text ? { role: 'user', text } : null
}

function parseTranscriptRow(entry) {
  if (!entry || typeof entry !== 'object') return null

  if (entry.step_index !== undefined) return parseAntigravityStep(entry)

  if (typeof entry.userMessage === 'string' && entry.userMessage.trim() !== '') {
    return { role: 'user', text: entry.userMessage }
  }
  if (typeof entry.assistantMessage === 'string' && entry.assistantMessage.trim() !== '') {
    return { role: 'assistant', text: entry.assistantMessage }
  }

  const directRole = normalizeRole(entry.role)
  if (directRole !== null) {
    const text = extractText(entry.text ?? entry.parts ?? entry.content)
    return text.trim() ? { role: directRole, text } : null
  }

  if (entry.message && typeof entry.message === 'object') {
    const nestedRole = normalizeRole(entry.message.role ?? entry.type)
    if (nestedRole !== null) {
      const text = extractText(entry.message.text ?? entry.message.parts ?? entry.message.content)
      return text.trim() ? { role: nestedRole, text } : null
    }
  }

  return null
}

export function parseTranscript(jsonl) {
  if (!jsonl) return []
  const rows = []
  for (const line of jsonl.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) continue
    try {
      const parsed = JSON.parse(trimmed)
      const row = parseTranscriptRow(parsed)
      if (row) rows.push(row)
    } catch {
      // Skip partial or malformed JSONL entries.
    }
  }
  return rows
}

function isSameRequest(row, firstRequest) {
  return firstRequest !== undefined && row === `user: ${shorten(firstRequest.trim(), MAX_MESSAGE)}`
}

export function packConversation(firstRequest, messages) {
  const rows = messages
    .filter(row => row.text.trim() !== '' && (row.role === 'assistant' || isTyped(row)))
    .map(row => `${row.role}: ${shorten(row.text.trim(), MAX_MESSAGE)}`)
  const opening =
    firstRequest === undefined ? '' : `user (ilk istek): ${shorten(firstRequest.trim(), MAX_MESSAGE)}\n`

  const kept = []
  let room = MAX_CONVERSATION - opening.length
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i]
    if (row.length + 1 > room) break
    room -= row.length + 1
    kept.unshift(row)
  }

  return kept.length === rows.length && rows.some(row => isSameRequest(row, firstRequest))
    ? kept.join('\n')
    : `${opening}${kept.join('\n')}`
}

async function readTranscript(transcriptPath, currentPrompt) {
  if (!transcriptPath) return { firstRequest: undefined, recent: [] }
  try {
    const raw = await fs.readFile(transcriptPath, 'utf8')
    const all = parseTranscript(raw)
    const isUnreadable = all.length === 0 && raw.trim() !== ''
    if (
      typeof currentPrompt === 'string' &&
      currentPrompt.trim() !== '' &&
      all.length > 0 &&
      all[all.length - 1].role === 'user' &&
      all[all.length - 1].text.trim() === currentPrompt.trim()
    ) {
      all.pop()
    }
    const opening = all.find(row => row.role === 'user' && row.text.trim() !== '' && isTyped(row))
    const firstRequest = opening ? shorten(opening.text.trim(), MAX_MESSAGE) : undefined
    return { firstRequest, recent: all.slice(-RECENT), isUnreadable }
  } catch {
    return { firstRequest: undefined, recent: [] }
  }
}

export async function readProjectRules(root) {
  if (!root) return ''
  for (const name of RULE_FILES) {
    try {
      const content = await fs.readFile(path.join(root, name), 'utf8')
      return `${name}:\n${shorten(content, MAX_RULES)}`
    } catch {
      // Absent: try the next name.
    }
  }
  return ''
}

export async function readGitStatus(root) {
  if (!root) return ''
  return new Promise(resolve => {
    execFile(
      'git',
      ['-C', root, 'status', '--short', '--branch'],
      { timeout: GIT_TIMEOUT_MS, maxBuffer: 256 * 1024 },
      (error, stdout) => {
        if (error) return resolve('')
        const trimmed = stdout.trim()
        resolve(trimmed ? `git status:\n${shorten(trimmed, MAX_GIT)}` : '')
      },
    )
  })
}

export async function collectContext({ transcriptPath, cwd, workspacePaths, currentPrompt } = {}) {
  const root = cwd || workspacePaths?.[0] || ''
  const [transcript, rules, git] = await Promise.all([
    readTranscript(transcriptPath, currentPrompt),
    readProjectRules(root),
    readGitStatus(root),
  ])
  const conversation = packConversation(transcript.firstRequest, transcript.recent)
  const project = [rules, git].filter(Boolean).join('\n\n')
  // A new session and a transcript in an unknown format must not look alike:
  // the reviewer would call a plain "yes, do it" unclear.
  const emptyNote = transcript.isUnreadable
    ? '(sohbet var ama okunamadı; önceki mesajlara dayanan istekleri açık karar sayma)'
    : '(yeni oturum, henüz konuşma yok)'

  return [
    `<conversation>\n${conversation || emptyNote}\n</conversation>`,
    `<project>\n${project || '(bilgi yok)'}\n</project>`,
  ].join('\n')
}

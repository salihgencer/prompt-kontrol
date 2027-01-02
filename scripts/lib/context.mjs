import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'

import { asMaterial } from './quote.mjs'

const MAX_CONVERSATION = 24_000
const MAX_MESSAGE = 3_000
const MAX_RULES = 16_000
const MAX_IMPORTS = 8
const MAX_GIT = 1_500
const RECENT = 60
const GIT_TIMEOUT_MS = 2_000

/** `.prompt-kontrol.md`: the few rules a project wants the reviewer never to miss. */
const RULE_FILES = ['.prompt-kontrol.md', 'GEMINI.md', 'AGENTS.md', 'CLAUDE.md', '.claude/CLAUDE.md']

/** Blocks the engine writes under the user's role, as seen in real transcripts. */
const ENGINE_TAG =
  '(system-reminder|task-notification|command-(?:name|message|args)|local-command-[a-z]+|bash-(?:input|stdout|stderr)|wake|relay|scheduled-task|project_claude_message|artifact-[a-z-]+)(?=[\\s>/])'
const ENGINE_BLOCK = new RegExp(`^\\s*<${ENGINE_TAG}[^>]*>[\\s\\S]*?</\\1>\\s*`)
const ENGINE_START = new RegExp(`^\\s*(?:<${ENGINE_TAG}|Base directory for this skill:)`)

/**
 * What the person wrote in a user row; '' when the engine or a skill wrote it
 * all. A reminder often stands before the person's own words in the same row.
 */
export function typedText(text) {
  let rest = text
  while (ENGINE_BLOCK.test(rest)) rest = rest.replace(ENGINE_BLOCK, '')

  return ENGINE_START.test(rest) ? '' : rest.trim()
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

function parseLines(jsonl) {
  return jsonl.split(/\r?\n/).flatMap(line => {
    try {
      const entry = JSON.parse(line)
      return entry && typeof entry === 'object' ? [entry] : []
    } catch {
      return [] // Partial or malformed line.
    }
  })
}

/** Antigravity's steps from the person's last message on, that message first. */
function stepsOfLastMessage(jsonl) {
  const steps = parseLines(jsonl)
  const start = steps.findLastIndex(step => step.type === 'USER_INPUT')
  return start === -1 ? [] : steps.slice(start)
}

/**
 * The person's last message when the agent has already worked on it, else null.
 * A finished background task starts a turn too, and hands the hook that same
 * message again.
 */
export function answeredMessage(jsonl) {
  const [message, ...later] = stepsOfLastMessage(jsonl)
  return later.some(step => step.type === 'PLANNER_RESPONSE')
    ? (parseAntigravityStep(message)?.text ?? '')
    : null
}

/** Whether the person's last message is `text` and carries an image or a document. Dictation (audio) comes as text. */
export function hasAttachment(jsonl, text) {
  const [message] = stepsOfLastMessage(jsonl)
  const isAttached = message?.media?.some(item => !String(item.mime_type).startsWith('audio/')) ?? false
  return isAttached && parseAntigravityStep(message)?.text === text
}

/** The first answer to the agent's `ask_question` that `isOurs` accepts, since the last message; '' when it was cancelled. */
export function answerToQuestion(jsonl, isOurs) {
  const steps = stepsOfLastMessage(jsonl)
  const asked = steps.findIndex(step =>
    step.tool_calls?.some(call => call.name === 'ask_question' && isOurs(JSON.stringify(call.args))),
  )
  if (asked === -1) return null
  for (const step of steps.slice(asked + 1)) {
    const answer = step.type === 'GENERIC' && /^A1: *(.+)$/m.exec(String(step.content))
    if (answer) return answer[1].replace(/^\(Recommended\) */, '').trim()
    if (step.type === 'GENERIC' && step.content === 'Step was canceled') return ''
  }
  return null
}

export function parseTranscript(jsonl) {
  return jsonl ? parseLines(jsonl).map(parseTranscriptRow).filter(Boolean) : []
}

function isSameRequest(row, firstRequest) {
  return firstRequest !== undefined && row === `user: ${shorten(firstRequest.trim(), MAX_MESSAGE)}`
}

export function packConversation(firstRequest, messages) {
  const rows = messages
    .map(row => ({ role: row.role, text: row.role === 'user' ? typedText(row.text) : row.text.trim() }))
    .filter(row => row.text !== '')
    .map(row => `${row.role}: ${shorten(row.text, MAX_MESSAGE)}`)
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
    const opening = all.find(row => row.role === 'user' && typedText(row.text) !== '')
    const firstRequest = opening ? shorten(typedText(opening.text), MAX_MESSAGE) : undefined
    return { firstRequest, recent: all.slice(-RECENT), isUnreadable }
  } catch {
    return { firstRequest: undefined, recent: [] }
  }
}

/** The files a rules file names on a line of its own (`@docs/rules.md`), inside the project only. */
function importsOf(name, text) {
  const dir = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : ''

  return [...text.matchAll(/^[ \t]*(?:[-*] )?@(?![/~])([^\s\\:]+\.md)[ \t]*$/gm)]
    .map(match => match[1])
    .filter(file => !file.split('/').includes('..'))
    .map(file => dir + file.replace(/^\.\//, ''))
    .slice(0, MAX_IMPORTS)
}

/** Short files stay whole; what is left is shared by the long ones, which say that they were cut. */
function packRules(files) {
  const sizes = new Map()
  let room = MAX_RULES
  const bySize = [...files].sort((a, b) => a.text.length - b.text.length)
  bySize.forEach(({ name, text }, index) => {
    const size = Math.min(text.length, Math.floor(room / (bySize.length - index)))
    sizes.set(name, size)
    room -= size
  })

  return files
    .map(({ name, text }) => {
      const size = sizes.get(name)
      return text.length <= size
        ? `${name}:\n${text}`
        : `${name} (uzun, ortası çıkarıldı):\n${shorten(text, size)}`
    })
    .join('\n\n')
}

/** Such as `CLAUDE.local.md`: one person's own notes, not the project's rules. */
const PERSONAL = /\.local\.md$/i

/** Where the file really is. Throws when it is missing, personal or, through a link, outside the project. */
async function placeOf(root, name) {
  const [base, file] = await Promise.all([fs.realpath(root), fs.realpath(path.join(root, name))])
  const inside = path.relative(base, file)
  const isOutside = inside === '..' || inside.startsWith(`..${path.sep}`) || path.isAbsolute(inside)
  if (isOutside || PERSONAL.test(name) || PERSONAL.test(file)) throw new Error(`not a project rule: ${name}`)

  return file
}

export async function readProjectRules(root) {
  if (!root) return ''
  const found = []
  const add = async name => {
    if (found.some(file => file.name === name)) return
    let text = ''
    try {
      text = (await fs.readFile(await placeOf(root, name), 'utf8')).trim()
    } catch {
      return // Absent or not to be read: try the next name.
    }
    // CLAUDE.md is often a link to AGENTS.md.
    if (text === '' || found.some(file => file.text === text)) return
    found.push({ name, text })
    // One level deep, also for a root file that another one named first.
    if (RULE_FILES.includes(name)) for (const file of importsOf(name, text)) await add(file)
  }
  for (const name of RULE_FILES) await add(name)

  return packRules(found)
}

export async function readGitStatus(root) {
  if (!root) return ''
  return new Promise(resolve => {
    execFile(
      'git',
      // Without the lock on the index that another git command may need now.
      ['--no-optional-locks', '-C', root, 'status', '--short', '--branch'],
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
    `<conversation>\n${asMaterial(conversation) || emptyNote}\n</conversation>`,
    `<project>\n${asMaterial(project) || '(bilgi yok)'}\n</project>`,
  ].join('\n')
}

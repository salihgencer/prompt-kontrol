import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { asMaterial } from './quote'

export type Row = { role: 'user' | 'assistant'; text: string }

const MAX_CONVERSATION = 24_000
const MAX_MESSAGE = 3_000
const MAX_RULES = 16_000
const MAX_IMPORTS = 8
const RECENT = 60

/** `.prompt-kontrol.md`: the few rules a project wants the reviewer never to miss. */
const RULE_FILES = ['.prompt-kontrol.md', 'CLAUDE.md', '.claude/CLAUDE.md', 'AGENTS.md']

type RuleFile = { name: string; text: string }

const first = atom({ plugin: 'prompt-kontrol', key: 'first' } as const, null)

/** Blocks the engine writes under the user's role, as seen in real transcripts. */
const ENGINE_TAG =
  '(system-reminder|task-notification|command-(?:name|message|args)|local-command-[a-z]+|bash-(?:input|stdout|stderr)|wake|relay|scheduled-task|project_claude_message|artifact-[a-z-]+)(?=[\\s>/])'
const ENGINE_BLOCK = new RegExp(`^\\s*<${ENGINE_TAG}[^>]*>[\\s\\S]*?</\\1>\\s*`)
const ENGINE_START = new RegExp(`^\\s*(?:<${ENGINE_TAG}|Base directory for this skill:)`)

/**
 * What the person wrote in a user row; '' when the engine or a skill wrote it
 * all. A reminder often stands before the person's own words in the same row.
 */
export function typedText(text: string): string {
  let rest = text
  while (ENGINE_BLOCK.test(rest)) rest = rest.replace(ENGINE_BLOCK, '')

  return ENGINE_START.test(rest) ? '' : rest.trim()
}

/** Keeps both ends: a message's question usually stands at its end. */
export function shorten(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.floor(max / 3)

  return `${text.slice(0, head)} […] ${text.slice(head + 5 - max)}`
}

export function packConversation(firstRequest: string | undefined, messages: readonly Row[]): string {
  const rows = messages
    .map(row => ({ role: row.role, text: row.role === 'user' ? typedText(row.text) : row.text.trim() }))
    .filter(row => row.text !== '')
    .map(row => `${row.role}: ${shorten(row.text, MAX_MESSAGE)}`)
  const opening =
    firstRequest === undefined ? '' : `user (ilk istek): ${shorten(firstRequest.trim(), MAX_MESSAGE)}\n`

  const kept: string[] = []
  let room = MAX_CONVERSATION - opening.length
  for (const row of rows.toReversed()) {
    if (row.length + 1 > room) break
    room -= row.length + 1
    kept.unshift(row)
  }

  return kept.length === rows.length && rows.some(row => isSameRequest(row, firstRequest))
    ? kept.join('\n')
    : `${opening}${kept.join('\n')}`
}

function isSameRequest(row: string, firstRequest: string | undefined): boolean {
  return firstRequest !== undefined && row === `user: ${shorten(firstRequest.trim(), MAX_MESSAGE)}`
}

/** The session's opening request, read from the whole conversation once. */
async function readFirst($: EngineInterface): Promise<string | undefined> {
  const sessionId = await $.session.id()
  const known = await read($, first)
  if (known?.sessionId === sessionId) return known.text

  const all = await $.session.messages()
  const opening = all.find(row => row.role === 'user' && typedText(row.text) !== '')
  if (opening === undefined) return undefined
  const text = shorten(typedText(opening.text), MAX_MESSAGE)
  await update($, first, () => ({ sessionId, text }))

  return text
}

/** The files a rules file names on a line of its own (`@docs/rules.md`), inside the project only. */
function importsOf(name: string, text: string): string[] {
  const dir = name.includes('/') ? name.slice(0, name.lastIndexOf('/') + 1) : ''

  return [...text.matchAll(/^[ \t]*(?:[-*] )?@(?![/~])([^\s\\:]+\.md)[ \t]*$/gm)]
    .map(match => match[1]!)
    .filter(file => !file.split('/').includes('..'))
    .map(file => dir + file.replace(/^\.\//, ''))
    .slice(0, MAX_IMPORTS)
}

/** Short files stay whole; what is left is shared by the long ones, which say that they were cut. */
function packRules(files: readonly RuleFile[]): string {
  const sizes = new Map<string, number>()
  let room = MAX_RULES
  const bySize = [...files].sort((a, b) => a.text.length - b.text.length)
  bySize.forEach(({ name, text }, index) => {
    const size = Math.min(text.length, Math.floor(room / (bySize.length - index)))
    sizes.set(name, size)
    room -= size
  })

  return files
    .map(({ name, text }) => {
      const size = sizes.get(name)!
      return text.length <= size
        ? `${name}:\n${text}`
        : `${name} (uzun, ortası çıkarıldı):\n${shorten(text, size)}`
    })
    .join('\n\n')
}

/** Such as `CLAUDE.local.md`: one person's own notes, not the project's rules. */
const PERSONAL = /\.local\.md$/i

/** Where the file really is. Throws when it is missing, personal or, through a link, outside the project. */
async function placeOf($: EngineInterface, root: string, name: string): Promise<string> {
  const [base, file] = await Promise.all(
    [root, `${root}/${name}`].map(async path => (await $.fs.stat(path, { resolve: true })).realPath),
  )
  const isInside = base !== undefined && file !== undefined && /^[\\/]/.test(file.slice(base.length)) && file.startsWith(base)
  if (!isInside || PERSONAL.test(name) || PERSONAL.test(file)) throw new Error(`not a project rule: ${name}`)

  return file
}

async function readRules($: EngineInterface, root: string): Promise<string> {
  const found: RuleFile[] = []
  const add = async (name: string) => {
    if (found.some(file => file.name === name)) return
    let text = ''
    try {
      text = (await $.fs.read(await placeOf($, root, name))).trim()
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

async function readGit($: EngineInterface, root: string): Promise<string> {
  try {
    const { exitCode, stdout } = await $.process.run(
      // Without the lock on the index that another git command may need now.
      ['git', '--no-optional-locks', '-C', root, 'status', '--short', '--branch'],
      { timeoutMs: 2_000 },
    )

    return exitCode === 0 ? `git status:\n${shorten(stdout.trim(), 1_500)}` : ''
  } catch {
    return ''
  }
}

async function readRecent($: EngineInterface): Promise<Row[]> {
  const recent = await $.session.messages({ last: RECENT })

  return 'deny' in recent ? [] : recent.map(({ role, text }) => ({ role, text }))
}

export async function collectContext($: EngineInterface): Promise<string> {
  const root = await $.session.root()
  const [rows, opening, rules, git] = await Promise.all([
    readRecent($),
    readFirst($),
    readRules($, root),
    readGit($, root),
  ])
  const conversation = packConversation(opening, rows)
  const project = [rules, git].filter(Boolean).join('\n\n')

  return [
    `<conversation>\n${asMaterial(conversation) || '(yeni oturum, henüz konuşma yok)'}\n</conversation>`,
    `<project>\n${asMaterial(project) || '(bilgi yok)'}\n</project>`,
  ].join('\n')
}

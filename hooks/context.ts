import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

export type Row = { role: 'user' | 'assistant'; text: string }

const MAX_CONVERSATION = 24_000
const MAX_MESSAGE = 3_000
const MAX_RULES = 4_000
const RECENT = 60

const first = atom({ plugin: 'prompt-kontrol', key: 'first' } as const, null)

/** Rows the engine or a skill wrote under the user's role, not the person. */
function isTyped(row: Row): boolean {
  return !/^\s*(<|Base directory for this skill:)/.test(row.text)
}

/** Keeps both ends: a message's question usually stands at its end. */
export function shorten(text: string, max: number): string {
  if (text.length <= max) return text
  const head = Math.floor(max / 3)

  return `${text.slice(0, head)} […] ${text.slice(head + 5 - max)}`
}

export function packConversation(firstRequest: string | undefined, messages: readonly Row[]): string {
  const rows = messages
    .filter(row => row.text.trim() !== '' && (row.role === 'assistant' || isTyped(row)))
    .map(row => `${row.role}: ${shorten(row.text.trim(), MAX_MESSAGE)}`)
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
  const opening = all.find(row => row.role === 'user' && row.text.trim() !== '' && isTyped(row))
  if (opening === undefined) return undefined
  const text = shorten(opening.text.trim(), MAX_MESSAGE)
  await update($, first, () => ({ sessionId, text }))

  return text
}

async function readRules($: EngineInterface, root: string): Promise<string> {
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    try {
      return `${name}:\n${shorten(await $.fs.read(`${root}/${name}`), MAX_RULES)}`
    } catch {
      // Absent: try the next name.
    }
  }

  return ''
}

async function readGit($: EngineInterface, root: string): Promise<string> {
  try {
    const { exitCode, stdout } = await $.process.run(
      ['git', '-C', root, 'status', '--short', '--branch'],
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
    `<conversation>\n${conversation || '(yeni oturum, henüz konuşma yok)'}\n</conversation>`,
    `<project>\n${project || '(bilgi yok)'}\n</project>`,
  ].join('\n')
}

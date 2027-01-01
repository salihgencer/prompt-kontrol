import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, Timer } from 'claude-code'

import type { TimedQuestion } from '../types'
import { MESSAGES, commandWords, messages } from './messages'

const PANE = 'prompt-kontrol'
const SECOND_MS = 1_000

const MIN_SECONDS = 5
const MAX_SECONDS = 600

const question = atom({ plugin: 'prompt-kontrol', key: 'question' } as const, null, { shape: 'question-2' })

export type TimedAnswer = { kind: 'picked'; label: string } | { kind: 'dismissed' } | { kind: 'time-up' }

type Live = {
  stop: () => void
  pick: (label: string) => void
  /** The pane drawn last is too small to show the whole suggestion. */
  isCut: boolean
  /** Another dialog has had the keys: no key could stop the count then. */
  wasCovered: boolean
}

/** The question in the pane; one at a time. */
let live: Live | null = null
let lastId = 0

/** 0 when the suggestion waits for the person however long it takes. */
export async function waitSeconds($: EngineInterface): Promise<number> {
  const stored = await $.store.get('wait-seconds')
  return typeof stored === 'number' && stored >= MIN_SECONDS && stored <= MAX_SECONDS ? stored : 0
}

/** Answers `/prompt-kontrol <args>`, args not empty. */
export async function runWaitCommand($: EngineInterface, args: string): Promise<string> {
  const m = await messages($)
  const usage = m.usage(MIN_SECONDS, MAX_SECONDS)
  const match = /^(?:süre|sure|timer)(?:\s+(\S+?)(?:\s*(?:sn|saniye|s|sec|seconds))?)?$/.exec(commandWords(args))
  if (match === null) return usage

  const value = match[1]
  if (value === 'kapat' || value === 'off') await $.store.set('wait-seconds', 0)
  else if (value !== undefined) {
    const seconds = /^\d+$/.test(value) ? Number(value) : 0
    if (seconds < MIN_SECONDS || seconds > MAX_SECONDS) return usage
    await $.store.set('wait-seconds', seconds)
  }

  const seconds = await waitSeconds($)
  return seconds === 0 ? m.waitOff : m.waitOn(seconds)
}

/** Rows `text` takes at `columns`, broken between words as the pane breaks it. */
function rowsOf(text: string, columns: number): number {
  let rows = 0
  for (const line of text.split('\n')) {
    let used = 0
    rows += 1
    for (const word of line.split(' ')) {
      if (used > 0 && used + 1 + word.length > columns) {
        rows += 1
        used = 0
      }
      used += (used > 0 ? 1 : 0) + word.length
      rows += Math.floor((used - 1) / columns)
      used = used > columns ? used % columns : used
    }
  }

  return rows
}

/** Rows down to the end of the suggestion: count, buttons, hint, gap and heading first. */
function rowsToSuggestion(shown: Omit<TimedQuestion, 'left'>, columns: number): number {
  const m = MESSAGES[shown.language]
  const buttons = [...shown.options.map(label => `1: ${label}`), m.stopCount, m.cancel].join('  ')
  return rowsOf(m.counting(MAX_SECONDS), columns) + rowsOf(buttons, columns) + 3 + rowsOf(shown.suggestion, columns)
}

function rowsFor(shown: Omit<TimedQuestion, 'left'>): number {
  return rowsToSuggestion(shown, 76) + 2 + shown.open.reduce((sum, one) => sum + rowsOf(`- ${one}`, 76), 0)
}

/**
 * Asks in a pane that answers `time-up` after `seconds`; a key, a click on
 * the stop button or text in the prompt box stops the count for good. Null when no pane
 * can be shown, or one is already asking: ask without a limit then.
 */
export async function askTimed(
  $: EngineInterface,
  shown: Omit<TimedQuestion, 'left'>,
  seconds: number,
): Promise<TimedAnswer | null> {
  if (live !== null) {
    live.stop()
    return null
  }

  const id = ++lastId
  let left = seconds
  let isCounting = true
  let timer: Timer | undefined
  let picked: string | undefined
  const stop = () => {
    if (!isCounting) return
    isCounting = false
    timer?.cancel()
    void update($, question, now => (now === null ? null : { ...now, left: null }))
  }
  const mine: Live = {
    isCut: false,
    wasCovered: false,
    stop,
    pick: label => {
      stop()
      picked = label
      void $.ui.close({ id: PANE, value: { id, label } })
    },
  }
  live = mine

  try {
    const box = (await $.prompt.read()).text
    await update($, question, () => ({ ...shown, left }))
    const pane = { id: PANE, title: 'Prompt', focus: true, closeOnEscape: true, holdToasts: true, rows: rowsFor(shown) } as const
    // Without `wait` first: only that says whether anything draws the pane.
    if (!(await $.ui.open(pane)).isPlaced) return null

    // Typing already: that person is here, and has not read this yet.
    if (box !== '') stop()
    // Counted in ticks, so the time the computer sleeps does not pass.
    if (isCounting) timer = $.clock.every(SECOND_MS, async () => {
      // Read first: a dialog may cover the pane meanwhile, and must still stop the count.
      const { text } = await $.prompt.read()
      // Whoever types in the box is here and has not agreed yet.
      if (mine.isCut || mine.wasCovered || text !== box) stop()
      if (!isCounting) return
      left -= 1
      if (left > 0) await update($, question, now => (now === null || !isCounting ? now : { ...now, left }))
      else {
        isCounting = false
        timer?.cancel()
        await $.ui.close({ id: PANE, value: { id, isTimeUp: true } })
      }
    })

    if (picked !== undefined) return { kind: 'picked', label: picked }
    const closed = await $.ui.open({ ...pane, wait: true })
    if (picked !== undefined) return { kind: 'picked', label: picked }
    const value = closed.isPlaced ? (closed.value as { id?: number; isTimeUp?: boolean } | undefined) : undefined

    // Esc, an unload and anything unknown send nothing.
    return value?.id === id && value.isTimeUp === true ? { kind: 'time-up' } : { kind: 'dismissed' }
  } finally {
    isCounting = false
    timer?.cancel()
    live = null
    await $.ui.close({ id: PANE }).catch(() => undefined)
    await update($, question, () => null)
  }
}

export function registerTimed(on: On): void {
  on('ui.key', { component: 'Pane', requestId: PANE }, ($, e, next) => {
    live?.stop()

    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const now = await read($, question)
    if (now === null) return <Box />
    const m = MESSAGES[now.language]
    const isCut = rowsToSuggestion(now, e.props.bodyColumns) > e.props.scroll.bodyRows
    if (live !== null) {
      live.isCut = isCut
      live.wasCovered ||= e.props.isPromptCovered === true
    }

    // The suggestion comes before the rest: a low pane shows its first rows only,
    // and nothing may be sent that the person could not have read.
    return (
      <Box flexDirection="column">
        <Text color={now.left === null ? undefined : 'warning'}>
          {now.left === null ? m.countStopped : m.counting(now.left)}
        </Text>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          {now.options.map((label, i) => (
            <Button key={label} hotkey={String(i + 1)} plain onPress={() => live?.pick(label)}>
              {label}
            </Button>
          ))}
          {now.left !== null && (
            <Button key={m.stopCount} plain dimColor onPress={() => live?.stop()}>
              {m.stopCount}
            </Button>
          )}
          <Text dimColor>{m.cancel}</Text>
        </Box>
        {e.surface === 'terminal' && !e.props.isFocused && (
          <Text dimColor>{m.focusHint}</Text>
        )}
        <Box flexDirection="column" marginTop={1}>
          <Text bold>{m.suggestion(now.hasGuess)}</Text>
          <Text>{now.suggestion}</Text>
        </Box>
        <Box flexDirection="column" marginTop={1}>
          <Text bold>{m.stillOpen} · {now.score}</Text>
          {now.open.map(one => (
            <Text key={one}>- {one}</Text>
          ))}
        </Box>
      </Box>
    )
  })
}

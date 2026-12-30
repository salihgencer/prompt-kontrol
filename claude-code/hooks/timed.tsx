import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, Timer } from 'claude-code'

import type { TimedQuestion } from '../types'

const PANE = 'prompt-kontrol'
const SECOND_MS = 1_000
const STOP = 'Sayacı durdur'
/** Claude Code's own dialog has a free text field, the pane does not. */
export const ADD_DETAIL = 'Ayrıntı ekle'

const MIN_SECONDS = 5
const MAX_SECONDS = 600
const USAGE = `Kullanım: /prompt-kontrol (aç/kapat) · /prompt-kontrol süre 30 (${MIN_SECONDS}-${MAX_SECONDS} saniye) · /prompt-kontrol süre kapat`

const question = atom({ plugin: 'prompt-kontrol', key: 'question' } as const, null, { shape: 'question-1' })

export type TimedAnswer = { kind: 'picked'; label: string } | { kind: 'dismissed' } | { kind: 'time-up' }

type Live = { id: number; stop: () => void; pick: (label: string) => void }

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
  const match = /^(?:süre|sure)(?:\s+(\S+)(?:\s*(?:sn|saniye))?)?$/.exec(args.trim().toLocaleLowerCase('tr'))
  if (match === null) return USAGE

  const value = match[1]
  if (value === 'kapat') await $.store.set('wait-seconds', 0)
  else if (value !== undefined) {
    const seconds = /^\d+$/.test(value) ? Number(value) : 0
    if (seconds < MIN_SECONDS || seconds > MAX_SECONDS) return USAGE
    await $.store.set('wait-seconds', seconds)
  }

  const seconds = await waitSeconds($)
  return seconds === 0
    ? 'Süre kapalı: öneri sen cevap verene kadar bekler.'
    : `${seconds} saniye cevap vermezsen öneri gönderilecek. Riskli işlerde yine beklenir.`
}

function rowsFor(shown: Omit<TimedQuestion, 'left'>): number {
  const lines = [...shown.open, ...shown.suggestion.split('\n')]
  return 8 + lines.reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 76)), 0)
}

/**
 * Asks in a pane that answers `time-up` after `seconds`; a key, a click on
 * `STOP` or text in the prompt box stops the count for good. Null when no pane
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
  live = {
    id,
    stop,
    pick: label => {
      stop()
      picked = label
      void $.ui.close({ id: PANE, value: { id, label } })
    },
  }

  try {
    const box = (await $.prompt.read()).text
    await update($, question, () => ({ ...shown, left }))
    const pane = { id: PANE, title: 'Prompt', focus: true, closeOnEscape: true, holdToasts: true, rows: rowsFor(shown) } as const
    // Without `wait` first: only that says whether anything draws the pane.
    if (!(await $.ui.open(pane)).isPlaced) return null

    // Counted in ticks, so the time the computer sleeps does not pass.
    timer = $.clock.every(SECOND_MS, async () => {
      // Whoever types in the box is here and has not agreed yet.
      if ((await $.prompt.read()).text !== box) stop()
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

    // The suggestion comes before the rest: a low pane shows its first rows only,
    // and nothing may be sent that the person could not have read.
    return (
      <Box flexDirection="column">
        <Text color={now.left === null ? undefined : 'warning'}>
          {now.left === null
            ? 'Sayaç durdu, cevabını bekliyor.'
            : `Öneri ${now.left} sn sonra gönderilecek. Bir tuşa basarsan sayaç durur.`}
        </Text>
        <Box flexDirection="row" flexWrap="wrap" columnGap={2}>
          {now.options.map((label, i) => (
            <Button key={label} hotkey={String(i + 1)} plain onPress={() => live?.pick(label)}>
              {label}
            </Button>
          ))}
          {now.left !== null && (
            <Button key={STOP} plain dimColor onPress={() => live?.stop()}>
              {STOP}
            </Button>
          )}
          <Text dimColor>Esc: vazgeç</Text>
        </Box>
        {e.surface === 'terminal' && !e.props.isFocused && (
          <Text dimColor>Rakamla seçmek için panele tıkla ya da ctrl+x tab.</Text>
        )}
        <Box flexDirection="column" marginTop={1}>
          <Text bold>{now.hasGuess ? 'Öneri ([ ] içindekiler tahmin)' : 'Öneri'}</Text>
          <Text>{now.suggestion}</Text>
        </Box>
        <Box flexDirection="column" marginTop={1}>
          <Text bold>Açık kalan · {now.score}</Text>
          {now.open.map(one => (
            <Text key={one}>- {one}</Text>
          ))}
        </Box>
      </Box>
    )
  })
}

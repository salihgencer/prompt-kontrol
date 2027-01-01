import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { MESSAGES, languageOf } from '../hooks/messages'

const VAGUE = 'fix the bug on the login screen'
const SUGGESTION = 'Fix the bug on the login screen: [login fails although the password is right].'
const open = { language: 'en', open: ['Which bug?'], quality: 30, impact: 40, risky: false, suggestion: SUGGESTION }

type Setup = {
  /** What the plugin's own store holds. */
  store?: Record<string, unknown>
  /** Claude Code's `language` setting. */
  setting?: unknown
  env?: Record<string, string>
  /** What macOS answers about its languages; absent on other systems. */
  apple?: string
  answer?: string
}

function engine(on: On, setup: Setup = {}) {
  const clock = mock.clock(on)
  mock.store(on, setup.store ?? {})
  const seen = {
    clock,
    sent: [] as string[],
    asked: [] as { question: string; labels: string[] }[],
    toasts: [] as string[],
    logs: [] as string[],
    registered: [] as { description?: string; argumentHint?: string }[],
  }
  on('settings.read', () => ({ value: setup.setting === undefined ? {} : { language: setup.setting } }) as never)
  on('env.get', (_, e) => ({ value: setup.env?.[e.name] }) as never)
  on('prompt.submit', (_, e) => {
    seen.sent.push(e.text)
    return { text: e.text, origin: e.origin }
  })
  on('session.id', () => ({ value: 's1' }))
  on('session.root', () => ({ value: '/proje' }))
  on('session.messages', () => ({ value: [] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.read', () => {
    throw new Error('ENOENT')
  })
  on('process.run', (_, e) => {
    const isApple = e.argv[0] === '/usr/bin/defaults'
    if (isApple && setup.apple === undefined) throw new Error('ENOENT')
    const stdout = isApple ? setup.apple! : ''
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('model.complete', () => {
    const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    return { value: { isAnswered: true, text: JSON.stringify(open), usage } } as never
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const asked = e.questions[0]!
    seen.asked.push({ question: asked.question, labels: asked.options.map(one => one.label) })
    if (setup.answer === undefined) return { deny: 'dismissed' }
    return { result: { questions: e.questions, answers: { [asked.question]: setup.answer } } } as never
  })
  let end: ((value: unknown) => void) | undefined
  on('ui.open', async (_, e) => {
    if (e.wait !== true) return { value: { isPlaced: true } }
    const value = await new Promise(resolve => (end = resolve))
    return { value: { isPlaced: true, origin: { kind: 'plugin' }, value } } as never
  })
  on('ui.close', (_, e) => {
    end?.(e.value)
    return { value: undefined } as never
  })
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('prompt.fill', (_, e) => ({ isFilled: true, text: e.text, cursor: 0 }))
  on('ui.log', (_, e) => {
    seen.logs.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', (_, e) => {
    seen.toasts.push(e.text ?? '')
    return { value: undefined }
  })
  on('ui.status', () => ({ value: undefined }))

  return seen
}

const typed = (text: string) => ({ text, wait: false, origin: { kind: 'composer' as const } })
const command = (args: string) =>
  ({ command: 'prompt-kontrol', args, origin: { kind: 'composer' }, presentation: 'text' }) as never

describe('yazılar', () => {
  /** Every text with its blanks filled in, by name. */
  const filled = (language: 'tr' | 'en') =>
    Object.entries(MESSAGES[language]).map(([name, one]) => {
      const text = typeof one === 'string' ? one : (one as (...args: never[]) => string)(7 as never, 9 as never)
      return [name, text] as const
    })

  test('iki dilde de aynı yazılar var, hiçbiri boş veya çevrilmemiş değil', () => {
    const [tr, en] = [filled('tr'), filled('en')]
    expect(en.map(([name]) => name).sort()).toEqual(tr.map(([name]) => name).sort())
    expect(en.filter(([, text]) => text.trim() === '' || /[çğışöüÇĞİŞÖÜ]/.test(text))).toEqual([])
    const turkish = Object.fromEntries(tr)
    expect(en.filter(([name, text]) => turkish[name] === text)).toEqual([])
  })

  test('aynı penceredeki düğmeler birbirinden ayırt edilir', () => {
    for (const m of Object.values(MESSAGES)) {
      const labels = [m.sendSuggestion, m.editSuggestion, m.sendMine, m.editMine, m.addDetail, m.stopCount]
      expect(new Set(labels).size).toBe(labels.length)
    }
  })
})

test('languageOf yerel ayar kodunu ve dil adını okur', () => {
  for (const name of ['tr', 'tr_TR.UTF-8', 'tr-TR', 'Türkçe', 'turkish']) expect(languageOf(name)).toBe('tr')
  for (const name of ['en_US.UTF-8', 'english', 'de-DE', 'German']) expect(languageOf(name)).toBe('en')
  for (const name of [undefined, null, 5, '', 'C', 'C.UTF-8', 'POSIX']) expect(languageOf(name)).toBe(null)
})

describe('dil seçimi', () => {
  for (const [name, setup, isTurkish] of [
    ['kendi seçimi her şeyin önündedir', { store: { language: 'tr' }, setting: 'english', env: { LANG: 'en_US.UTF-8' } }, true],
    ['Claude Code dil ayarı sistemden önce gelir', { setting: 'Türkçe', env: { LANG: 'en_US.UTF-8' } }, true],
    ['başka bir dil ayarında İngilizce olur', { setting: 'german', env: { LANG: 'tr_TR.UTF-8' } }, false],
    ['ayar yoksa sistem dili', { env: { LANG: 'tr_TR.UTF-8' } }, true],
    ['LC_ALL, LANG değerinden önce gelir', { env: { LC_ALL: 'en_US.UTF-8', LANG: 'tr_TR.UTF-8' } }, false],
    ['LANG yoksa macOS dili', { apple: '(\n    "tr-TR",\n    "en-US"\n)\n' }, true],
    ['LANG yoksa macOS dili (İngilizce)', { apple: '(\n    en,\n    "tr-TR"\n)\n' }, false],
    ['LANG, macOS dilinden önce gelir', { env: { LANG: 'en_US.UTF-8' }, apple: '(\n    "tr-TR"\n)\n' }, false],
    ['C yerel ayarı atlanır', { env: { LC_ALL: 'C', LANG: 'tr_TR.UTF-8' } }, true],
  ] as const) {
    test(name, async ($, on) => {
      engine(on, setup as Setup)
      const text = (await $.command.run(command('süre'))).text
      expect(text).toBe(isTurkish ? MESSAGES.tr.waitOff : MESSAGES.en.waitOff)
    })
  }

  test('dil komutu değiştirir, gösterir ve otomatiğe döner', async ($, on) => {
    engine(on, { env: { LANG: 'tr_TR.UTF-8' } })
    const run = async (args: string) => (await $.command.run(command(args))).text
    expect(await run('dil')).toBe(MESSAGES.tr.languageAuto)
    expect(await run('dil en')).toBe(MESSAGES.en.languageSet)
    expect(await run('LANGUAGE')).toBe(MESSAGES.en.languageSet)
    expect(await run('language tr')).toBe(MESSAGES.tr.languageSet)
    expect(await run('dil ingilizce')).toBe(MESSAGES.en.languageSet)
    expect(await run('language auto')).toBe(MESSAGES.tr.languageAuto)
    expect((await run('dil de'))?.startsWith('Kullanım')).toBe(true)
  })
})

describe('İngilizce', () => {
  const store = { language: 'en' }

  test('komutlar İngilizce yazılır ve İngilizce cevap verir', async ($, on) => {
    engine(on, { store })
    const run = async (args: string) => (await $.command.run(command(args))).text
    expect(await run('timer 30')).toBe(MESSAGES.en.waitOn(30))
    expect(await run('TIMER 45 sec')).toBe(MESSAGES.en.waitOn(45))
    expect(await run('timer off')).toBe(MESSAGES.en.waitOff)
    expect(await run('translate on')).toBe(MESSAGES.en.translateOn)
    expect((await run('timer 4'))?.startsWith('Usage: ')).toBe(true)
    expect(await run('')).toBe(MESSAGES.en.turnedOff)
  })

  test('soru ve düğmeler İngilizcedir, seçilen öneri gider', async ($, on) => {
    const seen = engine(on, { store, answer: 'Send the suggestion' })
    await $.prompt.submit(typed(VAGUE))
    expect(seen.asked[0]?.question).toBe(
      `Quality 30 · Impact 40 (estimate)\n\nStill open:\n- Which bug?\n\nSuggestion ([ ] marks guesses):\n${SUGGESTION}\n\nWhat should we do?`,
    )
    expect(seen.asked[0]?.labels).toEqual(['Edit the suggestion', 'Send the suggestion', 'Send mine'])
    expect(seen.sent).toEqual([SUGGESTION])
  })

  test('kendi metnini gönderme ve Esc İngilizcede de çalışır', async ($, on) => {
    const seen = engine(on, { store, answer: 'Send mine' })
    await $.prompt.submit(typed(VAGUE))
    expect(seen.sent).toEqual([VAGUE])
  })

  test('Esc: gönderilmez', async ($, on) => {
    const seen = engine(on, { store })
    expect((await $.prompt.submit(typed(VAGUE))).drop).toBe(MESSAGES.en.droppedForMine)
    expect(seen.sent).toEqual([])
  })

  test('geri sayan panelde Türkçe yazı kalmaz, düğmesi çalışır', async ($, on) => {
    const seen = engine(on, { store })
    await $.command.run(command('timer 10'))
    const pending = $.prompt.submit(typed(VAGUE))
    for (let i = 0; i < 5; i++) await seen.clock.advance(0)
    const ui = await $.ui.mount({
      plugin: 'prompt-kontrol',
      component: 'Pane',
      requestId: 'prompt-kontrol',
      props: {
        title: 'Prompt',
        isFocused: false,
        bodyColumns: 80,
        placement: 'inline',
        scroll: { offset: 0, bodyRows: 20 },
        view: {},
      },
      surface: 'terminal',
    } as never)
    for (const text of [/will be sent in 10 s/, /Esc: cancel/, /click the panel/, /Suggestion \(/, /Still open · Quality 30/]) {
      expect((await ui.find({ type: 'Text', text })) !== undefined).toBe(true)
    }
    expect((await ui.find({ type: 'Text', text: /[çğışöüÇĞİŞÖÜ]/ })) === undefined).toBe(true)
    await ui.press({ key: 'Send the suggestion' })
    await pending
    expect(seen.sent).toEqual([SUGGESTION])
    await ui.unmount()
  })
})

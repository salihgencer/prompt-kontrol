import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

const VAGUE = 'login ekranındaki hatayı hemen düzelt'
const GUESSED = 'Login ekranındaki hatayı düzelt: [şifre doğruyken giriş olmuyor].'
const safe = { language: 'tr', open: ['Hangi hata?'], quality: 30, impact: 40, risky: false, suggestion: GUESSED }

type Setup = {
  verdict?: unknown
  isUnplaced?: boolean
  /** Another mod turns the pane down, so that opening it throws. */
  isRefused?: boolean
  answer?: string
}

function engine(on: On, setup: Setup = {}) {
  const clock = mock.clock(on)
  mock.store(on, { language: 'tr' })
  const seen = {
    clock,
    sent: [] as string[],
    notes: [] as (readonly string[])[],
    /** Questions put in Claude Code's own dialog, which has no time limit. */
    dialogs: 0,
    logs: [] as string[],
    box: '',
    /** Runs while the box is being read, before the answer comes. */
    onRead: undefined as (() => Promise<void>) | undefined,
    isOpen: false,
    /** Ends the wait on the pane, as the engine does on any close. */
    end: undefined as ((closed: { kind: string; value?: unknown }) => void) | undefined,
  }
  const close = (kind: string, value?: unknown) => {
    seen.isOpen = false
    const end = seen.end
    seen.end = undefined
    end?.({ kind, value })
  }

  on('prompt.submit', (_, e) => {
    seen.sent.push(e.text)
    seen.notes.push(e.context ?? [])
    return { text: e.text, origin: e.origin }
  })
  on('session.id', () => ({ value: 's1' }))
  on('session.root', () => ({ value: '/proje' }))
  on('session.messages', () => ({ value: [] }))
  on('fs.read', () => {
    throw new Error('ENOENT')
  })
  on('process.run', () => ({
    value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('model.complete', () => {
    const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    return { value: { isAnswered: true, text: JSON.stringify(setup.verdict ?? safe), usage } } as never
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    seen.dialogs += 1
    if (setup.answer === undefined) return { deny: 'dismissed' }
    return { result: { questions: e.questions, answers: { [e.questions[0]!.question]: setup.answer } } } as never
  })
  on('ui.open', async (_, e) => {
    if (setup.isRefused) return { deny: 'reddedildi' } as never
    if (setup.isUnplaced) return { value: { isPlaced: false, reason: 'no-surface' } }
    seen.isOpen = true
    if (e.wait !== true) return { value: { isPlaced: true } }
    const closed = await new Promise<{ kind: string; value?: unknown }>(resolve => (seen.end = resolve))
    return { value: { isPlaced: true, origin: { kind: closed.kind }, value: closed.value } } as never
  })
  on('ui.close', (_, e) => {
    close('plugin', e.value)
    return { value: undefined } as never
  })
  on('prompt.read', async () => {
    await seen.onRead?.()
    return { value: { text: seen.box, cursor: 0 } }
  })
  on('prompt.fill', (_, e) => {
    seen.box = e.text
    return { isFilled: true, text: seen.box, cursor: 0 }
  })
  on('ui.log', (_, e) => {
    seen.logs.push(e.text)
    return { value: undefined }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))

  return { ...seen, seen, close }
}

const typed = (text: string) => ({ text, wait: false, origin: { kind: 'composer' as const } })
const command = (args: string) =>
  ({ command: 'prompt-kontrol', args, origin: { kind: 'composer' }, presentation: 'text' }) as never
const PANE = {
  plugin: 'prompt-kontrol',
  component: 'Pane',
  requestId: 'prompt-kontrol',
  props: {
    title: 'Prompt',
    isFocused: true,
    bodyColumns: 80,
    placement: 'inline',
    scroll: { offset: 0, bodyRows: 20 },
    view: {},
  },
} as const

/** Lets the work already due finish, with no second going by. */
const settle = async (clock: { advance: (ms: number) => Promise<void> }) => {
  for (let i = 0; i < 5; i++) await clock.advance(0)
}

describe('süre komutu', () => {
  test('başta kapalıdır; ayarlanır, gösterilir, kapatılır', async ($, on) => {
    engine(on)
    const run = async (args: string) => (await $.command.run(command(args))).text
    expect(await run('süre')).toBe('Süre kapalı: öneri sen cevap verene kadar bekler.')
    expect(await run('süre 30')).toBe('30 saniye cevap vermezsen öneri gönderilecek. Riskli işlerde yine beklenir.')
    expect(await run('SÜRE')).toBe('30 saniye cevap vermezsen öneri gönderilecek. Riskli işlerde yine beklenir.')
    for (const args of ['sure 45 sn', 'süre 45sn', 'timer 45s', 'süre 45saniye']) {
      expect(await run(args)).toBe('45 saniye cevap vermezsen öneri gönderilecek. Riskli işlerde yine beklenir.')
    }
    expect(await run('süre kapat')).toBe('Süre kapalı: öneri sen cevap verene kadar bekler.')
  })

  test('geçersiz değer ve bilinmeyen sözcük hiçbir ayarı değiştirmez', async ($, on) => {
    const { seen } = engine(on, { verdict: { ...safe, open: [] } })
    await $.command.run(command('süre 30'))
    for (const args of ['süre 4', 'süre 601', 'süre -5', 'süre 1.5', 'süre çok', 'sürebilir', 'kapa']) {
      expect((await $.command.run(command(args))).text?.includes('/prompt-kontrol süre 30')).toBe(true)
    }
    expect((await $.command.run(command('süre'))).text?.startsWith('30 saniye')).toBe(true)
    await $.prompt.submit(typed(VAGUE))
    expect(seen.sent).toEqual([VAGUE])
  })
})

describe('süreli soru', () => {
  test('süre ayarlı değilse bugünkü pencere sorar', async ($, on) => {
    const { seen } = engine(on, { answer: 'Benimkini gönder' })
    await $.prompt.submit(typed(VAGUE))
    expect(seen.dialogs).toBe(1)
    expect(seen.isOpen).toBe(false)
  })

  test('süre dolunca öneri gider, dolmadan gitmez', async ($, on) => {
    const { seen, clock } = engine(on)
    await $.command.run(command('süre 10'))
    const pending = $.prompt.submit(typed(VAGUE))
    await settle(clock)
    expect(seen.isOpen).toBe(true)
    await clock.advance(9_000)
    expect(seen.sent).toEqual([])
    await clock.advance(1_000)
    await pending
    expect(seen.sent).toEqual([GUESSED])
    expect(seen.isOpen).toBe(false)
    expect(seen.dialogs).toBe(0)
    // Claude bunun onaylanmadığını, kişi de ne gittiğini bilir.
    expect(seen.notes[0]?.[0]?.includes('did not answer')).toBe(true)
    expect(seen.notes[0]?.[0]?.includes('left it in')).toBe(false)
    // Öneri bir ayrıntıyı atlamış olabilir: Claude kişinin kendi sözünü de görür.
    expect(seen.notes[0]?.[0]?.includes(VAGUE)).toBe(true)
    expect(seen.logs[0]?.includes(VAGUE)).toBe(true)
  })

  for (const [name, verdict] of [
    ['riskli iş', { ...safe, risky: true }],
    ['risk bilgisi gelmeyen iş', { ...safe, risky: undefined }],
    ['önerisi olmayan iş', { ...safe, suggestion: '' }],
    ['Türkçe ve İngilizce dışındaki mesaj', { ...safe, language: 'de' }],
    ['dili bilinmeyen mesaj', { ...safe, language: undefined }],
  ] as const) {
    test(`${name} süreye bağlanmaz`, async ($, on) => {
      const { seen, clock } = engine(on, { verdict })
      await $.command.run(command('süre 5'))
      await $.prompt.submit(typed(VAGUE))
      await clock.advance(60_000)
      expect(seen.dialogs).toBe(1)
      expect(seen.isOpen).toBe(false)
      expect(seen.sent).toEqual([])
    })
  }

  for (const text of ['sunucuyu yeniden başlat', 'Ödeme sayfasındaki hatayı düzelt', 'eski kayıtları SİL', 'deploy it', 'ana dala birleştir', 'konteynerleri durdur', 'fiyatları güncelle', 'wipe the users table', 'email all customers', 'cancel the subscription']) {
    test(`denetçi risksiz dese de süreye bağlanmaz: ${text}`, async ($, on) => {
      const { seen, clock } = engine(on)
      await $.command.run(command('süre 5'))
      await $.prompt.submit(typed(text))
      await clock.advance(60_000)
      expect(seen.dialogs).toBe(1)
      expect(seen.sent).toEqual([])
    })
  }

  test('istek zararsız görünse de riskli öneri süreye bağlanmaz', async ($, on) => {
    const suggestion = 'Yes, go with option 2: drop the legacy users table and push to main.'
    const { seen, clock } = engine(on, { verdict: { ...safe, language: 'en', suggestion } })
    await $.command.run(command('süre 5'))
    await $.prompt.submit(typed('yes, go ahead with option 2'))
    await clock.advance(60_000)
    expect(seen.dialogs).toBe(1)
    expect(seen.sent).toEqual([])
  })

  test('önerinin sonu panele sığmıyorsa sayaç durur', async ($, on) => {
    const { seen, clock, close } = engine(on, { verdict: { ...safe, suggestion: 'uzun öneri '.repeat(60).trim() } })
    await $.command.run(command('süre 10'))
    const pending = $.prompt.submit(typed(VAGUE))
    await settle(clock)
    const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, scroll: { offset: 0, bodyRows: 8 } }, surface: 'terminal' })
    await clock.advance(60_000)
    expect(seen.sent).toEqual([])
    expect(seen.isOpen).toBe(true)
    await ui.unmount()
    close('person')
    await pending
  })

  test('panel açılmadan satıra yazılmaya başlandıysa sayaç hiç işlemez', async ($, on) => {
    const { seen, clock, close } = engine(on)
    await $.command.run(command('süre 10'))
    seen.box = 'yeni bir şey'
    const pending = $.prompt.submit(typed(VAGUE))
    await settle(clock)
    await clock.advance(60_000)
    expect(seen.sent).toEqual([])
    expect(seen.isOpen).toBe(true)
    close('person')
    await pending
  })

  test('panel açılamıyorsa bugünkü pencere süresiz sorar', async ($, on) => {
    const { seen, clock } = engine(on, { isUnplaced: true, answer: 'Benimkini gönder' })
    await $.command.run(command('süre 5'))
    await $.prompt.submit(typed(VAGUE))
    await clock.advance(60_000)
    expect(seen.dialogs).toBe(1)
    expect(seen.sent).toEqual([VAGUE])
  })

  test('panel reddedilirse istek sorulmadan gitmez, bugünkü pencere sorar', async ($, on) => {
    const { seen, clock } = engine(on, { isRefused: true })
    await $.command.run(command('süre 5'))
    await $.prompt.submit(typed(VAGUE))
    await clock.advance(60_000)
    expect(seen.dialogs).toBe(1)
    expect(seen.sent).toEqual([])
  })

  test('üstüne başka bir pencere açılırsa sayaç durur, pencere kapansa da yeniden işlemez', async ($, on) => {
    const { seen, clock, close } = engine(on)
    await $.command.run(command('süre 10'))
    const pending = $.prompt.submit(typed(VAGUE))
    await settle(clock)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await clock.advance(2_000)
    await ui.unmount()
    const covered = await $.ui.mount({
      ...PANE,
      props: { ...PANE.props, isFocused: false, isPromptCovered: true },
      surface: 'terminal',
    })
    await covered.unmount()
    const back = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await clock.advance(60_000)
    expect(seen.sent).toEqual([])
    expect(seen.isOpen).toBe(true)
    await back.unmount()
    close('person')
    await pending
  })

  test('pencere son saniyede, satır okunurken açılırsa da öneri gitmez', async ($, on) => {
    const { seen, clock, close } = engine(on)
    await $.command.run(command('süre 5'))
    const pending = $.prompt.submit(typed(VAGUE))
    await settle(clock)
    await clock.advance(4_000)
    seen.onRead = async () => {
      seen.onRead = undefined
      const props = { ...PANE.props, isFocused: false, isPromptCovered: true as const }
      await (await $.ui.mount({ ...PANE, props, surface: 'terminal' })).unmount()
    }
    // Tek adım: sonraki adım araya girip sayacı kendisi durdurmasın.
    await clock.advance(1_000)
    await settle(clock)
    expect(seen.sent).toEqual([])
    expect(seen.isOpen).toBe(true)
    close('person')
    await pending
  })

  for (const [name, key, sent] of [
    ['öneriyi gönder', 'Öneriyi gönder', [GUESSED]],
    ['benimkini gönder', 'Benimkini gönder', [VAGUE]],
  ] as const) {
    test(`${name}: hemen gider, sayaç bir daha göndermez`, async ($, on) => {
      const { seen, clock } = engine(on)
      await $.command.run(command('süre 10'))
      const pending = $.prompt.submit(typed(VAGUE))
      await settle(clock)
      const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
      await ui.press({ key })
      await pending
      await clock.advance(60_000)
      expect(seen.sent).toEqual([...sent])
      expect(seen.logs).toEqual([])
      await ui.unmount()
    })
  }

  test('ayrıntı ekle: bugünkü pencereye geçer, süre işlemez', async ($, on) => {
    const { seen, clock } = engine(on, { answer: 'Apple girişi boş' })
    await $.command.run(command('süre 10'))
    const pending = $.prompt.submit(typed(VAGUE))
    await settle(clock)
    const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
    await ui.press({ key: 'Ayrıntı ekle' })
    await pending
    expect(seen.dialogs).toBe(1)
    expect(seen.sent).toEqual([`${VAGUE}\n\nApple girişi boş`])
    await ui.unmount()
  })

  for (const kind of ['person', 'unload'] as const) {
    test(`panel seçim yapılmadan kapanırsa gönderilmez (${kind})`, async ($, on) => {
      const { seen, clock, close } = engine(on)
      await $.command.run(command('süre 10'))
      const pending = $.prompt.submit(typed(VAGUE))
      await settle(clock)
      close(kind)
      expect(typeof (await pending).drop).toBe('string')
      await clock.advance(60_000)
      expect(seen.sent).toEqual([])
      expect(seen.box).toBe(VAGUE)
    })
  }

  // Tuşla durdurma burada denenemez: test aracı `ui.key` göndermiyor. Terminalde elle denenir.
  test('sayacı durdur düğmesi ve satıra yazmak da durdurur', async ($, on) => {
    const { seen, clock, close } = engine(on)
    await $.command.run(command('süre 10'))
    for (const stop of ['button', 'box'] as const) {
      const pending = $.prompt.submit(typed(`${VAGUE} ${stop}`))
      await settle(clock)
      if (stop === 'button') {
        const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
        await ui.press({ key: 'Sayacı durdur' })
        await ui.unmount()
      } else seen.box = 'yeni bir şey yazıyorum'
      await clock.advance(60_000)
      expect(seen.sent).toEqual([])
      expect(seen.isOpen).toBe(true)
      close('person')
      await pending
      await clock.advance(5_000)
      seen.box = ''
    }
  })

  test('önceki sorunun sayacı sonrakini göndermez', async ($, on) => {
    const { seen, clock, close } = engine(on)
    await $.command.run(command('süre 10'))
    const first = $.prompt.submit(typed(VAGUE))
    await settle(clock)
    await clock.advance(8_000)
    close('person')
    await first
    await clock.advance(1_000)
    seen.box = ''

    const second = $.prompt.submit(typed('bambaşka bir istek'))
    await settle(clock)
    await clock.advance(9_000)
    expect(seen.sent).toEqual([])
    await clock.advance(1_000)
    await second
    expect(seen.sent).toEqual([GUESSED])
  })

  test('soru açıkken ikinci bir prompt gelirse ilk sayaç durur', async ($, on) => {
    const { seen, clock, close } = engine(on, { answer: 'Benimkini gönder' })
    await $.command.run(command('süre 10'))
    const first = $.prompt.submit(typed(VAGUE))
    await settle(clock)
    await $.prompt.submit(typed('ikinci istek'))
    expect(seen.sent).toEqual(['ikinci istek'])
    await clock.advance(60_000)
    expect(seen.sent).toEqual(['ikinci istek'])
    close('person')
    await first
  })

  test('klavye panelde değilken nasıl geçileceği yazar', async ($, on) => {
    const { clock, close } = engine(on)
    await $.command.run(command('süre 10'))
    const pending = $.prompt.submit(typed(VAGUE))
    await settle(clock)
    for (const isFocused of [true, false]) {
      const ui = await $.ui.mount({ ...PANE, props: { ...PANE.props, isFocused }, surface: 'terminal' })
      expect((await ui.find({ type: 'Text', text: /ctrl\+x tab/ })) !== undefined).toBe(!isFocused)
      await ui.unmount()
    }
    close('person')
    await pending
  })

  test('panel her yüzeyde puanı, açık noktayı, öneriyi ve kalan süreyi gösterir', async ($, on) => {
    const { clock, close } = engine(on)
    await $.command.run(command('süre 10'))
    const pending = $.prompt.submit(typed(VAGUE))
    await settle(clock)
    await clock.advance(3_000)
    for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
      const ui = await $.ui.mount({ ...PANE, surface })
      for (const text of [/Kalite 30 · Etki 40/, /Hangi hata\?/, /şifre doğruyken/, /7 sn sonra gönderilecek/]) {
        expect((await ui.find({ type: 'Text', text })) !== undefined).toBe(true)
      }
      await ui.unmount()
    }
    close('person')
    await pending
  })
})

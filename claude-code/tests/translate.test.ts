import { describe, expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'

import { fixedParts, isFaithful } from '../hooks/translate'

const MINE = 'login ekranındaki hatayı düzelt'
const ENGLISH = 'fix the bug on the login screen'
const SUGGESTION = 'Login ekranındaki hatayı düzelt: [şifre doğruyken giriş olmuyor].'
const SUGGESTION_EN = 'Fix the bug on the login screen: [login fails although the password is right].'
const clear = { language: 'tr', open: [], quality: 90, impact: 85, risky: false, suggestion: '' }
const open = { ...clear, open: ['Hangi hata?'], suggestion: SUGGESTION }

type Setup = {
  verdict?: unknown
  answer?: string
  /** The translator's answer by what it was given; 'hang' never answers. */
  english?: Record<string, string> | 'hang'
}

function engine(on: On, setup: Setup = {}) {
  const clock = mock.clock(on)
  mock.store(on, { language: 'tr' })
  const seen = {
    clock,
    sent: [] as string[],
    notes: [] as (readonly string[])[],
    translated: [] as string[],
    logs: [] as string[],
    toasts: [] as string[],
    box: '',
  }
  const english = setup.english ?? { [MINE]: ENGLISH, [SUGGESTION]: SUGGESTION_EN }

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
  on('model.complete', async (_, e, next) => {
    const usage = { input_tokens: 1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    const answer = (value: unknown) =>
      ({ value: { isAnswered: true, text: JSON.stringify(value), usage } }) as never
    if (!String(e.system).startsWith('You translate')) return answer(setup.verdict ?? clear)

    const text = e.prompt.replace(/^<prompt>\n|\n<\/prompt>$/g, '')
    seen.translated.push(text)
    if (english === 'hang') {
      await clock.sleep(60_000)
      if (next.signal.aborted) return { value: { isAnswered: false, reason: 'aborted' } } as never
      return answer({ english: ENGLISH })
    }
    return answer({ english: english[text] ?? text })
  })
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    if (setup.answer === undefined) return { deny: 'dismissed' }
    return { result: { questions: e.questions, answers: { [e.questions[0]!.question]: setup.answer } } } as never
  })
  // The wait on the timed pane ends when the pane is closed, as in the engine.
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
  on('prompt.read', () => ({ value: { text: seen.box, cursor: 0 } }))
  on('prompt.fill', (_, e) => {
    seen.box = e.text
    return { isFilled: true, text: seen.box, cursor: 0 }
  })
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

describe('çeviri komutu', () => {
  test('başta kapalıdır; açılır, gösterilir, kapatılır', async ($, on) => {
    engine(on)
    const run = async (args: string) => (await $.command.run(command(args))).text
    expect((await run('çeviri'))?.startsWith('Çeviri kapalı')).toBe(true)
    expect((await run('çeviri aç'))?.startsWith('Çeviri açık: ')).toBe(true)
    expect((await run('ÇEVİRİ'))?.startsWith('Çeviri açık: ')).toBe(true)
    expect((await run('translate off'))?.startsWith('Çeviri kapalı')).toBe(true)
    expect((await run('translate on'))?.startsWith('Çeviri açık: ')).toBe(true)
    expect((await run('çeviri belki'))?.startsWith('Kullanım')).toBe(true)
    await run('')
    expect((await run('çeviri'))?.includes('prompt kontrolü kapalı')).toBe(true)
  })
})

describe('çeviri', () => {
  test('açılmadıysa mesaj yazıldığı gibi gider', async ($, on) => {
    const seen = engine(on)
    await $.prompt.submit(typed(MINE))
    expect(seen.sent).toEqual([MINE])
    expect(seen.translated).toEqual([])
  })

  test('net mesajın İngilizcesi gider, aslını hem Claude hem kişi görür', async ($, on) => {
    const seen = engine(on)
    await $.command.run(command('çeviri aç'))
    await $.prompt.submit(typed(MINE))
    expect(seen.sent).toEqual([ENGLISH])
    expect(seen.notes[0]?.length).toBe(1)
    expect(seen.notes[0]?.[0]?.endsWith(MINE)).toBe(true)
    expect(seen.notes[0]?.[0]?.includes('reply in its language')).toBe(true)
    expect(seen.logs).toEqual([`Claude'a İngilizcesi gitti. Aslı: ${MINE}`])
  })

  test('seçilen önerinin İngilizcesi gider, tahmin notu kaybolmaz', async ($, on) => {
    const seen = engine(on, { verdict: open, answer: 'Öneriyi gönder' })
    await $.command.run(command('çeviri aç'))
    await $.prompt.submit(typed(MINE))
    expect(seen.sent).toEqual([SUGGESTION_EN])
    expect(seen.notes[0]?.length).toBe(2)
    expect(seen.notes[0]?.[0]?.includes('square brackets')).toBe(true)
    expect(seen.notes[0]?.[1]?.endsWith(SUGGESTION)).toBe(true)
  })

  test('benimkini gönder ve ayrıntı ekleme de çevrilir', async ($, on) => {
    const detail = `${MINE}\n\nApple girişi`
    const seen = engine(on, { verdict: open, answer: 'Apple girişi', english: { [detail]: `${ENGLISH}\n\nApple login` } })
    await $.command.run(command('çeviri aç'))
    await $.prompt.submit(typed(MINE))
    expect(seen.sent).toEqual([`${ENGLISH}\n\nApple login`])
  })

  test('satıra alınıp düzenlenen öneri ve Esc sonrası yeniden gönderilen metin çevrilir', async ($, on) => {
    const seen = engine(on, { verdict: open, answer: 'Öneriyi satıra al' })
    await $.command.run(command('çeviri aç'))
    await $.prompt.submit(typed(MINE))
    await seen.clock.advance(5_000)
    await $.prompt.submit(typed(SUGGESTION))
    expect(seen.sent).toEqual([SUGGESTION_EN])
  })

  test('süre dolunca giden öneri de çevrilir, onaylanmadığı notu kalır', async ($, on) => {
    const seen = engine(on, { verdict: open })
    await $.command.run(command('çeviri aç'))
    await $.command.run(command('süre 5'))
    const pending = $.prompt.submit(typed(MINE))
    for (let i = 0; i < 5; i++) await seen.clock.advance(0)
    await seen.clock.advance(5_000)
    await pending
    expect(seen.sent).toEqual([SUGGESTION_EN])
    expect(seen.notes[0]?.[0]?.includes('did not answer')).toBe(true)
    expect(seen.notes[0]?.[1]?.endsWith(SUGGESTION)).toBe(true)
    // Öneriyi kimse onaylamadı: çeviri notu onu kişinin gördüğü metin diye sunmaz, kişinin sözü de gider.
    expect(seen.notes[0]?.some(one => one.includes('what the user saw'))).toBe(false)
    expect(seen.notes[0]?.[0]?.includes(MINE)).toBe(true)
  })

  test('Esc ile dönen metin yeniden gönderilince çevrilir', async ($, on) => {
    const seen = engine(on, { verdict: open })
    await $.command.run(command('çeviri aç'))
    await $.prompt.submit(typed(MINE))
    await seen.clock.advance(5_000)
    expect(seen.sent).toEqual([])
    await $.prompt.submit(typed(MINE))
    expect(seen.sent).toEqual([ENGLISH])
  })

  test('!!, görsel, uzun metin ve kapalı kontrol çevrilmez', async ($, on) => {
    const seen = engine(on)
    await $.command.run(command('çeviri aç'))
    const long = `düzelt ${'x'.repeat(3000)}`
    await $.prompt.submit(typed(`${MINE} !!`))
    await $.prompt.submit({ ...typed(MINE), attachments: [{ type: 'image' }] } as never)
    await $.prompt.submit(typed(long))
    await $.command.run(command(''))
    await $.prompt.submit(typed(MINE))
    expect(seen.sent).toEqual([MINE, MINE, long, MINE])
    expect(seen.translated).toEqual([])
  })

  test('zaten İngilizce olan mesaj olduğu gibi, notsuz gider', async ($, on) => {
    const seen = engine(on)
    await $.command.run(command('çeviri aç'))
    await $.prompt.submit(typed('fix the login bug'))
    expect(seen.sent).toEqual(['fix the login bug'])
    expect(seen.notes).toEqual([[]])
    expect(seen.logs).toEqual([])
  })

  test('çeviri bir ayrıntıyı kaybederse yazılan gider ve haber verilir', async ($, on) => {
    const text = 'fiyatı 1.500 TL yap'
    const seen = engine(on, { english: { [text]: 'set the price to 1,500 TL' } })
    await $.command.run(command('çeviri aç'))
    await $.prompt.submit(typed(text))
    expect(seen.sent).toEqual([text])
    expect(seen.notes).toEqual([[]])
    expect(seen.toasts.includes('Çevrilemedi, yazıldığı gibi gitti')).toBe(true)
  })

  test('çeviri 10 saniyede yetişmezse yazılan gider', async ($, on) => {
    const seen = engine(on, { english: 'hang' })
    await $.command.run(command('çeviri aç'))
    const pending = $.prompt.submit(typed(MINE))
    await seen.clock.advance(9_000)
    expect(seen.sent).toEqual([])
    await seen.clock.advance(1_500)
    await pending
    expect(seen.sent).toEqual([MINE])
  })
})

test('fixedParts kod, yol, ad, sayı ve tırnak içini bulur; ek ve kesme işareti karışmaz', () => {
  expect(fixedParts("src/app.ts'deki `useState` ve müşteriListesi").sort()).toEqual(
    ['src/app.ts', '`useState`', 'useState', 'müşteriListesi'].sort(),
  )
  expect(fixedParts(`App'in "Kaydet" butonuna ve 'Sil'e bas`)).toEqual(['Kaydet', 'Sil'])
  expect(fixedParts('%20 indirim, 1.500 TL, saat 14:30')).toEqual(['20', '1.500', '14:30'])
  expect(fixedParts('bunu düzelt. Sonra bak')).toEqual([])
  expect(fixedParts("git push --force-with-lease, rm -rf ve .env'i sil")).toEqual(['--force-with-lease', '-rf', '.env'])
  expect(fixedParts('e-posta ekranı - sonra ... devam -- bitti ...peki')).toEqual([])
})

test('isFaithful eksik parçayı, kaybolan tahmini ve cevap yazmayı yakalar', () => {
  expect(isFaithful('README.md dosyasını güncelle', 'update the README.md file')).toBe(true)
  expect(isFaithful('README.md dosyasını güncelle', 'update the readme')).toBe(false)
  expect(isFaithful('düzelt: [şifre yanlış]', 'fix: the password is wrong')).toBe(false)
  expect(isFaithful('git push --force kullanma', 'do not use git push')).toBe(false)
  expect(isFaithful('git push --force kullanma', 'do not use git push --force')).toBe(true)
  expect(isFaithful('.env dosyasını oku', 'read the environment file')).toBe(false)
  expect(isFaithful('.env dosyasını oku', 'read the .env file')).toBe(true)
  expect(isFaithful('portu 80 yap', 'set the port to 8080')).toBe(false)
  expect(isFaithful('portu 80 yap', 'set the port to 1.80')).toBe(false)
  expect(isFaithful('fiyat 1.500 olsun', 'make the price 21.500')).toBe(false)
  expect(isFaithful('portu 80 yap', 'set the port to 80.')).toBe(true)
  expect(isFaithful('port 8080, yedeği 80 olsun', 'port 8080, with 80 as the fallback')).toBe(true)
  expect(isFaithful('süreyi [20] yap', 'set the timer to 20')).toBe(false)
  expect(isFaithful('bana bir şiir yaz', 'Roses are red. '.repeat(20))).toBe(false)
  expect(isFaithful('bu üç ekranı da aynı şekilde düzenle ve testlerini yaz lütfen', 'fix it')).toBe(false)
})

import type { EngineInterface } from 'claude-code'

export type Language = 'tr' | 'en'

const TR = {
  checking: 'Prompt kontrol ediliyor…',
  checkFailed: 'Prompt kontrol edilemedi, olduğu gibi gitti',
  skippedMark: 'Sondaki !! nedeniyle kontrol edilmedi',
  skippedAttachment: 'Ek olduğu için kontrol edilmedi',
  score: (quality: number, impact: number) => `Kalite ${quality} · Etki ${impact}`,
  estimate: '(tahmin)',
  stillOpen: 'Açık kalan',
  suggestion: (hasGuess: boolean): string => (hasGuess ? 'Öneri ([ ] içindekiler tahmin)' : 'Öneri'),
  whatNow: 'Ne yapalım?',

  sendSuggestion: 'Öneriyi gönder',
  editSuggestion: 'Öneriyi satıra al',
  sendMine: 'Benimkini gönder',
  editMine: 'Düzenleyeyim',
  addDetail: 'Ayrıntı ekle',

  droppedForSuggestion: 'Gönderilmedi, öneri satıra geliyor.',
  droppedForMine: 'Gönderilmedi, metnin satıra dönüyor.',
  suggestionNotPlaced: (text: string) => `Öneri satıra konamadı, buradan kopyalayabilirsin:\n${text}`,
  mineNotPlaced: (text: string) => `Metnin satıra konamadı, buradan kopyalayabilirsin:\n${text}`,

  timeUp: (seconds: number, text: string) =>
    `${seconds} saniye cevap gelmediği için öneri gönderildi. Senin yazdığın: ${text}`,
  counting: (left: number) => `Öneri ${left} sn sonra gönderilecek. Bir tuşa basarsan sayaç durur.`,
  countStopped: 'Sayaç durdu, cevabını bekliyor.',
  stopCount: 'Sayacı durdur',
  cancel: 'Esc: vazgeç',
  focusHint: 'Rakamla seçmek için panele tıkla ya da ctrl+x tab.',

  translating: 'İngilizceye çevriliyor…',
  translateFailed: 'Çevrilemedi, yazıldığı gibi gitti',
  translated: (original: string) => `Claude'a İngilizcesi gitti. Aslı: ${original}`,

  commandDescription: 'Göndermeden önceki prompt kontrolünü açar veya kapatır',
  commandHint: '[aç|kapat|durum|süre 30|çeviri aç|dil en]',
  usage: (min: number, max: number) =>
    `Kullanım: /prompt-kontrol aç (kapat, durum) · /prompt-kontrol süre 30 (${min}-${max} saniye) · /prompt-kontrol süre kapat · /prompt-kontrol çeviri aç (veya kapat) · /prompt-kontrol dil en (tr, oto)`,
  status: (isOff: boolean): string => `Durum: ${isOff ? 'Kapalı' : 'Açık'}`,
  turnedOn: 'Prompt kontrolü açıldı.',
  turnedOff: 'Prompt kontrolü kapatıldı.',
  waitOff: 'Süre kapalı: öneri sen cevap verene kadar bekler.',
  waitOn: (seconds: number) =>
    `${seconds} saniye cevap vermezsen öneri gönderilecek. Riskli işlerde yine beklenir.`,
  translateOff: 'Çeviri kapalı: mesajların yazdığın dilde gider.',
  translateOn: "Çeviri açık: mesajların Claude'a İngilizce gider, aslı sohbette görünür.",
  translateIdle: 'Çeviri açık ama prompt kontrolü kapalı olduğu için çalışmıyor. Açmak için: /prompt-kontrol',
  languageSet: 'Dil: Türkçe. İngilizce için: /prompt-kontrol dil en',
  languageAuto: 'Dil: Türkçe (sistemden algılandı). Değiştirmek için: /prompt-kontrol dil en',
}

export type Messages = typeof TR

const EN: Messages = {
  checking: 'Checking the prompt…',
  checkFailed: 'The prompt could not be checked and was sent as it is',
  skippedMark: 'Not checked, because it ends in !!',
  skippedAttachment: 'Not checked, because it has an attachment',
  score: (quality, impact) => `Quality ${quality} · Impact ${impact}`,
  estimate: '(estimate)',
  stillOpen: 'Still open',
  suggestion: hasGuess => (hasGuess ? 'Suggestion ([ ] marks guesses)' : 'Suggestion'),
  whatNow: 'What should we do?',

  sendSuggestion: 'Send the suggestion',
  editSuggestion: 'Edit the suggestion',
  sendMine: 'Send mine',
  editMine: 'Let me edit mine',
  addDetail: 'Add a detail',

  droppedForSuggestion: 'Not sent, the suggestion is on its way to the prompt box.',
  droppedForMine: 'Not sent, your text is going back to the prompt box.',
  suggestionNotPlaced: text => `The suggestion could not be put in the prompt box. Copy it from here:\n${text}`,
  mineNotPlaced: text => `Your text could not be put back in the prompt box. Copy it from here:\n${text}`,

  timeUp: (seconds, text) =>
    `The suggestion was sent because there was no answer for ${seconds} seconds. What you wrote: ${text}`,
  counting: left => `The suggestion will be sent in ${left} s. Press any key to stop the countdown.`,
  countStopped: 'The countdown has stopped and waits for your answer.',
  stopCount: 'Stop the countdown',
  cancel: 'Esc: cancel',
  focusHint: 'To pick by number, click the panel or press ctrl+x tab.',

  translating: 'Translating into English…',
  translateFailed: 'Could not be translated, sent as written',
  translated: original => `Claude got this in English. The original: ${original}`,

  commandDescription: 'Turns the check before a prompt is sent on or off',
  commandHint: '[on|off|status|timer 30|translate on|language tr]',
  usage: (min, max) =>
    `Usage: /prompt-kontrol on (off, status) · /prompt-kontrol timer 30 (${min}-${max} seconds) · /prompt-kontrol timer off · /prompt-kontrol translate on (or off) · /prompt-kontrol language tr (en, auto)`,
  status: isOff => `Status: ${isOff ? 'Off' : 'On'}`,
  turnedOn: 'The prompt check is on.',
  turnedOff: 'The prompt check is off.',
  waitOff: 'The timer is off: the suggestion waits until you answer.',
  waitOn: seconds =>
    `If you do not answer for ${seconds} seconds, the suggestion is sent. Risky work still waits for you.`,
  translateOff: 'Translation is off: your prompts are sent in the language you write.',
  translateOn: 'Translation is on: Claude gets your prompts in English, and the chat shows the original.',
  translateIdle: 'Translation is on, but it does nothing while the prompt check is off. To turn that on: /prompt-kontrol',
  languageSet: 'Language: English. For Turkish: /prompt-kontrol language tr',
  languageAuto: 'Language: English (detected from your system). To change it: /prompt-kontrol language tr',
}

export const MESSAGES: Record<Language, Messages> = { tr: TR, en: EN }

const STORE_KEY = 'language'

/** What a locale (`tr_TR.UTF-8`) or a language name (`Türkçe`) asks for; null when it says nothing. */
export function languageOf(name: unknown): Language | null {
  if (typeof name !== 'string' || /^(?:c|posix)?(?:\.|$)/i.test(name.trim())) return null
  return /^(?:tr(?![a-z])|t[uü]rk)/i.test(name.trim()) ? 'tr' : 'en'
}

/** The Mac's own language, for an app opened from its icon: no LANG reaches it. Fails elsewhere. */
async function appleLanguage($: EngineInterface): Promise<string | undefined> {
  const { exitCode, stdout } = await $.process.run(['/usr/bin/defaults', 'read', '-g', 'AppleLanguages'], {
    timeoutMs: 1_000,
  })
  return exitCode === 0 ? /[a-z]{2,}[\w-]*/i.exec(stdout)?.[0] : undefined
}

async function detected($: EngineInterface): Promise<Language> {
  const ask = async (read: () => unknown) => {
    try {
      return languageOf(await read())
    } catch {
      return null
    }
  }

  return (
    (await ask(() => $.settings.read({ key: 'language' }))) ??
    (await ask(() => $.env.get('LC_ALL'))) ??
    (await ask(() => $.env.get('LC_MESSAGES'))) ??
    (await ask(() => $.env.get('LANG'))) ??
    (await ask(() => appleLanguage($))) ??
    (await ask(() => Intl.DateTimeFormat().resolvedOptions().locale)) ??
    'en'
  )
}

/** The person's own choice, else Claude Code's language, else the system's. */
export async function language($: EngineInterface): Promise<Language> {
  const chosen = await $.store.get(STORE_KEY)
  return chosen === 'tr' || chosen === 'en' ? chosen : detected($)
}

export async function messages($: EngineInterface): Promise<Messages> {
  return MESSAGES[await language($)]
}

/** What was typed after the command, so that TIMER and ÇEVİRİ read as their lower case. */
export function commandWords(args: string): string {
  return args.trim().toLocaleLowerCase('tr').replaceAll('ı', 'i')
}

/** Answers `/prompt-kontrol dil …`; null when the words are not about the language. */
export async function runLanguageCommand($: EngineInterface, args: string): Promise<string | null> {
  const match = /^(?:dil|language|lang)(?:\s+(?:(tr|türkçe|turkish)|(en|ingilizce|english)|oto|otomatik|auto))?$/.exec(
    commandWords(args),
  )
  if (match === null) return null
  const wanted = match[1] !== undefined ? 'tr' : match[2] !== undefined ? 'en' : null
  if (/\s/.test(match[0])) await $.store.set(STORE_KEY, wanted)

  const m = await messages($)
  return (await $.store.get(STORE_KEY)) ? m.languageSet : m.languageAuto
}

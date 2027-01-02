import { fromReviewer } from './quote'

export type Verdict = {
  /** ISO 639-1 code of the prompt's language, '' when the reviewer gave none. */
  language: string
  open: string[]
  quality: number
  impact: number
  /** Whether acting on a guess could do harm; the timed question never applies then. */
  risky: boolean
  suggestion: string
}

const LONG_PROMPT = 2000
const MAX_OPEN = 3

/** A trailing `!!` sends the prompt unchecked; the mark itself is not sent. */
export function stripBypass(text: string): { text: string; bypass: boolean } {
  const match = /^([\s\S]*\S)\s*!!\s*$/.exec(text)
  const body = match?.[1]?.trimEnd()

  return body && !/^!+$/.test(body) ? { text: body, bypass: true } : { text, bypass: false }
}

/** Every `[guess]` in the text; not links, `a[0]`, checkboxes or `[Image #1]`. */
export function guesses(text: string): string[] {
  return text.match(/(?<![\w\])])\[(?!(?:Image|Pasted text)\b|[ xX]\])[^\][\n]+\](?!\()/g) ?? []
}

/** A suggestion for such a prompt would lose what was pasted into it. */
export function isLong(text: string): boolean {
  return text.length > LONG_PROMPT || text.includes('<pasted_content')
}

/** Turkish stems by what they may harm, as below; the lookaheads keep out other words, English ones included. */
const HARM_TR = new RegExp(
  `(?<!\\p{L})(?:${[
    'sil(?!ik|ind|ue|ent|ence|ver|ly|k)|temizle|(?<!ayağa )kaldır|boşalt|sıfır(?:la|dan başlat)|iptal|imha|yok et|çöpe|uçur|kökünden|arşivle|(?:üzerine|üstüne)(?: [^.!?\\n]{0,25})? yaz(?!ı|d)|buda(?:r(?!\\p{L})|yal|yıver)',
    'geri (?:al|yükle|döndür|çek|sar)|(?:sürüm|commit|yede[kğ])[^.!?\\n]{0,15} dön(?!üş)|taşı(?!yor(?! ?mu)|[rp](?!\\p{L}))|içeri al|birleştir|(?:main|master|dal|origin|repo)[\\p{L}\'’]* it(?:e|il|in|eli|iver)?(?!\\p{L})',
    'kapat(?!ıyor(?! ?mu|u[zm]))|kapa(?:yal|yıver|(?!\\p{L}))|durdur|sonlandır|emekliye|yeniden başlat|öldür|devre dışı bırak|askıya|kilitle(?!n)|bakım mod',
    'yayın|canlı|sunucu|servise|veri ?taban|sertifika|yoll(?:a(?!r)|uyor)|sürüm[^.!?\\n]{0,10} çıkar|(?:store|testflight|mağaza)[\'’]?y?[ae](?!\\p{L})|güvenlik duvar|yük dengele',
    '(?:kolon|sütun|tablo|inde?ks|oturum|bağlantı|node|makine|ölçek|autoscal)[^.!?\\n]{0,25} düşür|(?:node|makine|üye|ekip|ekib|grup|grub|havuz)[^.!?\\n]{0,25} çıkar(?!ken)',
    'yetki(?!n)|izin(?:ler)?[\\p{L}]* ver|erişim[\\p{L}]* (?:\\p{L}+ ){0,2}(?:kes|ver|aç|al|kısıtla)|banla|fesh|(?:kullanıcı|hesa[pb]|müşteri|üye|ip)[^.!?\\n]{0,25} engelle',
    'herkes(?:e|in)(?!\\p{L})|(?:tüm|bütün) (?:kullanıcı|oyuncu|müşteri|üye|abone|hesap|kayıt|sipariş)|public[\'’]?e(?!\\p{L})|(?:fire(?:base|store)|güvenlik) kural',
    'öde(?!v)|tahsil|iade|satın al|sipariş (?:ver|oluştur|onayla)|fatura|abone|üyeli[kğ]|havale|eft(?!\\p{L})|bakiye|taksit|dağıt(?!ı[mk])|kupon|kampanya',
    'fiyat|ücret|tutar(?!lı|sız)|zam(?!an)|indirim|komisyon|kdv|vergi|faiz|maaş|prim(?!ary|it)|bütçe|borç',
    'e-?posta|gönder(?!["\'’)\\]]* ?(?:buton|düğme))|duyur|bildirim|haber ver|ilan et|davet|mesaj at|(?:müşteri|kullanıcı|üye|abone|hasta|çalışan|ekib)(?:ler|lar)?[yn]?[ea](?!\\p{L})[^.!?\\n]{0,30} (?:yaz(?!ıl)|ilet|söyle|bildir)',
  ].join('|')})`,
  'u',
)

/** English stems by what they may harm: data, a live system, money, access, people. */
const HARM_EN = new RegExp(
  `(?<!\\p{L})(?:${[
    'rm -|flush|delet|remov|drop(?!down)|truncat|purg|prun(?:e|ing)|evict|yank|zero(?:ing)? out|wip(?:e|ing)|eras(?:e|ing)|overwrit|destroy|discard|trash|archiv|uninstall',
    'get(?:ting)? rid of|throw(?:ing)? away|clean-?ups?|clean(?:ing)? (?:up|out|the|all|old|every|my|our)',
    'clear(?:ing)? (?:out|up|the|all|old|every|my|our|this|these|those)|empty(?:ing)? (?:out|the|all|our|my)',
    'reset|restor(?:e|ing)|revert|undo|roll(?:ing)?[ -]?(?:back|out)|rebas|squash|forc(?:e|ing)(?!\\p{L})|migrat|backfill|sync(?:ing)? (?:\\p{L}+ ){0,4}(?:to|into|with)|mov(?:e|ing)',
    '(?:re|un)?deploy|(?:pre-?)?prod(?!uct(?!ion))|(?:un|re)?publish|push|merge|releas|(?:ship|launch)(?:ping|ing)? (?:it|this|that|the|to)|(?:submit|upload)\\p{L}* (?:\\p{L}+ ){0,4}to(?!\\p{L})|app ?store|play ?store|testflight',
    'live(?!\\p{L})|server|data ?base|\\p{L}+s table(?!\\p{L})|db(?!\\p{L})|sql(?!\\p{L})|dns|domain|certificat|load balancer|autoscal|firewall|terraform|kubectl',
    'stop|kill|terminat|restart|reboot|shut(?:ting)? ?(?:it )?down|turn(?:ing)? (?:\\p{L}+ ){0,3}off|switch(?:ing)? (?:\\p{L}+ ){0,3}off|tak(?:e|ing) (?:\\p{L}+ ){0,5}(?:down|off|offline|away)(?!\\p{L})|tear(?:ing)? (?:\\p{L}+ ){0,3}down|call(?:ing)? (?:\\p{L}+ ){0,3}off',
    'disabl(?:e|ing)(?!d)|deactivat|suspend|cancel|revok|rotat|grant|permission|credential|secret|ban(?:ning)?(?!\\p{L})|kick(?:ing)?(?!\\p{L})|downgrad|scal(?:e|ing) (?:\\p{L}+ ){0,3}(?:up|down)',
    'block(?:ing)? (?:\\p{L}+ ){0,2}(?:users?|customers?|accounts?|ips?)(?!\\p{L})|lock(?:ing)? (?:\\p{L}+ ){0,2}out',
    '(?:re|pre)?pay(?!load)|paid|payout|(?:sur)?charg|bill(?:s|ed|ing)?(?!\\p{L})|invoic|refund|credit(?!\\p{L})|purchas|buy(?:ing)?(?!\\p{L})|transfer|withdraw|checkout',
    '(?:plac|creat|submit|mak|fulfil)\\p{L}* (?:\\p{L}+ ){0,2}orders?(?!\\p{L})|(?:un)?subscri(?:b|p)',
    '(?:re)?pric(?:e|ing)|costs?(?!\\p{L})|fees?(?!\\p{L})|discount|coupon|tax(?:es)?(?!\\p{L})|vat(?!\\p{L})|commission|salar|wage|payroll|bonus|budget|debt|amount|(?:interest|exchange|hourly|daily|monthly) rate|[€£₺]|\\$\\d|(?:usd|eur|gbp) ?\\d|\\d ?(?:euro|dollar|usd|eur|gbp|lira|tl(?!\\p{L}))|% off|on sale',
    '(?:re)?send|e-?mail|mail|sms|notif|announc|broadcast|newsletter|campaign|promo(?!t)|remind|dispatch|tweet|invit|post(?:ing)? (?:\\p{L}+ ){0,3}(?:to|on)(?!\\p{L})|shar(?:e|ing)(?!d)',
    '(?:forward|reply)(?:ing)? (?:to|all|the|this|that|it)(?!\\p{L})|(?:messag(?:e|ing)|text(?:ing)?|contact(?:ing)?) (?:the|this|that|it|all|every|each|our|my|them|him|her)(?!\\p{L})',
    '(?:messag(?:e|ing)|text(?:ing)?|contact(?:ing)?|call(?:ing)?) (?:\\p{L}+\\P{L}+){0,3}(?:users|customers|clients|patients|subscribers|members|employees|staff|everyone)',
  ].join('|')})`,
  'u',
)

/**
 * Whether the words alone name something that may do harm: deleting, a live
 * system, money, mail. The reviewer's `risky` misses a few, and nothing that
 * runs with nobody watching may rest on it alone.
 */
export function mayHarm(text: string): boolean {
  // Turkish lowercases I to ı, which hides DISABLE; the other way hides SİL.
  return [text.toLocaleLowerCase('tr'), text.toLowerCase()].some(one => HARM_TR.test(one) || HARM_EN.test(one))
}

/** Words that any two prompts may share. */
const COMMON = new Set(
  'a an and are as at be by for from in is it its of on or so that the this to with bir bu da de için ile mi şu ve'.split(' '),
)

function wordsOf(text: string): string[] {
  // Turkish lower case turns the `I` of "Import" into `ı`.
  const plain = text.toLocaleLowerCase('tr').replaceAll('ı', 'i')

  return [...new Set(plain.match(/[\p{L}\p{N}]+/gu) ?? [])].filter(word => !COMMON.has(word))
}

/**
 * Whether `text` is still the suggestion, edited, and not another prompt typed
 * in its place: half the words of the shorter one are shared, with the [guesses],
 * which are there to be replaced, or without them. Harm the suggestion did not
 * name is new work, however much of the rest was kept.
 */
export function isEditOf(suggestion: string, text: string): boolean {
  const now = wordsOf(text)
  const isLike = (part: string) => {
    const before = wordsOf(part)
    const shared = before.filter(word => now.includes(word)).length
    return shared >= 2 && shared * 2 >= Math.min(before.length, now.length)
  }

  return (
    (isLike(suggestion) || isLike(suggestion.replace(/\[[^\]]*\]/g, ' '))) &&
    (mayHarm(suggestion) || !mayHarm(text))
  )
}

/** Whether `mayHarm` knows the language: in any other, nothing goes unattended. */
export function isTimeable(language: string): boolean {
  return /^(?:tr|en)(?:-[a-z]+)?$/i.test(language)
}

/**
 * Whether the suggestion may be used with nobody having seen it. "Yes, option 2"
 * names no harm itself: the suggestion and the open points say what it stands for.
 */
export function mayGoUnattended(prompt: string, verdict: Verdict): boolean {
  return (
    !verdict.risky &&
    isTimeable(verdict.language) &&
    ![prompt, verdict.suggestion, ...verdict.open].some(mayHarm)
  )
}

function score(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(100, Math.max(0, Math.round(value)))
    : null
}

export function parseVerdict(text: string): Verdict | null {
  const json = /\{[\s\S]*\}/.exec(text)?.[0]
  if (json === undefined) return null

  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(json) as Record<string, unknown>
  } catch {
    return null
  }

  const quality = score(raw.quality)
  const impact = score(raw.impact)
  if (!Array.isArray(raw.open) || quality === null || impact === null) return null

  return {
    language: typeof raw.language === 'string' ? raw.language.trim() : '',
    open: raw.open
      .filter((one): one is string => typeof one === 'string' && one.trim() !== '')
      .slice(0, MAX_OPEN)
      .map(fromReviewer),
    quality,
    impact,
    risky: raw.risky !== false,
    suggestion: typeof raw.suggestion === 'string' ? fromReviewer(raw.suggestion.trim()) : '',
  }
}

export type Verdict = {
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
  return text.match(/(?<![\w\])])\[(?!(?:Image|Pasted text)\b)[^\][\n]{3,}\](?!\()/g) ?? []
}

/** A suggestion for such a prompt would lose what was pasted into it. */
export function isLong(text: string): boolean {
  return text.length > LONG_PROMPT || text.includes('<pasted_content')
}

const HARM =
  /(?<!\p{L})(?:sil(?!ik|ind|ue)|temizle|kaldır|boşalt|sıfırla|iptal|kapat|durdur|birleştir|geri (?:al|yükle)|yeniden başlat|taşı|öde(?!v)|tahsil|iade|satın al|sipariş (?:ver|oluştur)|e-?posta|mail|sms|gönder|duyuru|bildirim|yayın|canlı|sunucu|servise|veri ?taban|fiyat|ücret|tutar|zam(?!an)|indirim|komisyon|kdv|maaş|prim(?!ary)|bütçe|borç|sertifika|dns|deploy|prod(?!uct)|push|merge|release|migrat|delete|remove|drop|truncate|purge|reset|restart|stop|send|publish|pay|refund|price)/u

/**
 * Whether the words alone name something that may do harm: deleting, a live
 * system, money, mail. The reviewer's `risky` misses a few, and nothing that
 * runs with nobody watching may rest on it alone.
 */
export function mayHarm(text: string): boolean {
  return HARM.test(text.toLocaleLowerCase('tr')) || HARM.test(text.toLowerCase())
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
    open: raw.open
      .filter((one): one is string => typeof one === 'string' && one.trim() !== '')
      .slice(0, MAX_OPEN),
    quality,
    impact,
    risky: raw.risky !== false,
    suggestion: typeof raw.suggestion === 'string' ? raw.suggestion.trim() : '',
  }
}

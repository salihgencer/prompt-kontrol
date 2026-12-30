const HIDDEN = '[gizlendi]'

const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g
const KNOWN_TOKEN =
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{15,}|sk-[\w-]{16,}|xox[abeoprs]-[\w-]{10,}|AKIA[A-Z0-9]{16}|AIza[\w-]{30,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*)/g
const BEARER = /\b(Bearer\s+)[\w.~+/=-]{8,}/gi
const URL_PASSWORD = /([a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@]*:)[^\s@/]+@/gi
/** `DB_PASSWORD=…`, `"api_key": "…"`, `şifresi: …`: only a value after `:` or `=`, not the word in a sentence. */
const NAMED_VALUE =
  /(?<![\p{L}\p{N}])((?:[\w-]{0,40}(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)|(?:parola|şifre|sifre)\p{L}*)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|(?!Bearer\s)[^\s,;]+)/giu

/** Hides passwords and keys of a recognizable shape; one written as plain prose stays. */
export function maskSecrets(text) {
  return text
    .replace(PRIVATE_KEY, HIDDEN)
    .replace(KNOWN_TOKEN, HIDDEN)
    .replace(BEARER, `$1${HIDDEN}`)
    .replace(URL_PASSWORD, `$1${HIDDEN}@`)
    .replace(NAMED_VALUE, `$1${HIDDEN}`)
}

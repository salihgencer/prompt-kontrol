const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g
const KNOWN_TOKEN =
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|glpat-[\w-]{15,}|sk-[\w-]{16,}|xox[abeoprs]-[\w-]{10,}|AKIA[A-Z0-9]{16}|AIza[\w-]{30,}|[sr]k_(?:live|test)_[A-Za-z0-9]{10,}|whsec_[\w+/=-]{16,}|npm_[A-Za-z0-9]{30,}|pypi-[\w-]{16,}|hf_[A-Za-z0-9]{20,}|SG\.[\w-]{16,}\.[\w-]{16,}|eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]*)/g
const BEARER = /\b(Bearer\s+)[\w.~+/=-]{8,}/gi
/** Only as a header: "basic authentication" is an ordinary sentence. */
const AUTH_HEADER = /(\bauthorization["']?\s*[:=]\s*["']?(?:Basic|Digest|Token|ApiKey)\s+)[^\s"',]{6,}/gi
const URL_PASSWORD = /([a-z][a-z0-9+.-]{0,20}:\/\/[^\s:/@]*:)[^\s@/]+@/gi
/** `şifre: mavi kedi 42. …`: with no quotes only the end of the sentence says where a password with spaces ends. */
const SPOKEN_PASSWORD =
  /(?<![\p{L}\p{N}])((?:password|passphrase|(?:parola|şifre|sifre)\p{L}*)\s*:[ \t]+)(?!["'\s])[^\n]+?(?=[.;]?\s*(?:\n|$)|[.;]\s)/giu
/** `DB_PASSWORD=…`, `"api_key": "…"`, `şifresi: …`: only a value after `:` or `=`, not the word in a sentence. */
const NAMED_VALUE =
  /(?<![\p{L}\p{N}])((?:[\w-]{0,40}(?:password|passwd|passphrase|pwd|secret|token|api[_-]?key|access[_-]?key)|[\w-]{0,40}[_-]pass|pass(?=["']?\s*=)|(?:parola|şifre|sifre)\p{L}*)["']?\s*[:=]\s*)(?:"[^"\n]*"|'[^'\n]*'|(?!Bearer\s)[^\s,;]+)/giu

/** Hides passwords and keys of a recognizable shape; one written as plain prose stays. */
export function maskSecrets(text, hidden = '[gizlendi]') {
  return text
    .replace(PRIVATE_KEY, hidden)
    .replace(KNOWN_TOKEN, hidden)
    .replace(BEARER, `$1${hidden}`)
    .replace(URL_PASSWORD, `$1${hidden}@`)
    .replace(AUTH_HEADER, `$1${hidden}`)
    .replace(SPOKEN_PASSWORD, `$1${hidden}`)
    .replace(NAMED_VALUE, (all, name) => (all.startsWith(hidden, name.length) ? all : `${name}${hidden}`))
}

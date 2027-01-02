import { execFileSync } from 'node:child_process'

const TR = {
  locale: 'tr-TR',
  score: (quality, impact) => `Kalite ${quality} · Etki ${impact}`,
  estimate: '(tahmin)',
  stillOpen: 'Açık kalan',
  suggestion: hasGuess => (hasGuess ? 'Öneri ([ ] içindekiler tahmin)' : 'Öneri'),
  whatNow: 'Ne yapalım?',
  applySuggestion: 'Öneriyi uygula',
  applyMine: 'Benimkini olduğu gibi uygula',
  rewriteMine: 'Vazgeç, düzenleyip yeniden yazacağım',
  checkFailed: 'Prompt kontrol edilemedi, olduğu gibi gitti',
  unknownProvider: name => `Kontrol edilmedi: PROMPT_KONTROL_PROVIDER "${name}" tanınmıyor (claude, agy veya codex olmalı)`,
  skippedMark: 'Sondaki !! nedeniyle kontrol edilmedi',
  skippedAttachment: 'Ek olduğu için kontrol edilmedi',
  applied: 'Öneri uygulandı',
  assumptions: '(`[ ]` varsayım)',
  tooLong: 'Uzun metin olduğu için özgün prompt uygulanıyor',
  noSuggestion: 'Öneri gelmedi, özgün prompt uygulanıyor',
  storedApplied: '(otomatik uygulandı)',
  hidden: '[gizlendi]',

  modes: {
    ask: 'Onay sorarak (öneri sen onaylamadan uygulanmaz)',
    auto: 'Otomatik uygulama (öneri sormadan uygulanır)',
  },
  status: isOff => `Durum: ${isOff ? 'Kapalı' : 'Açık'}`,
  mode: label => `Mod: ${label}`,
  history: isOff => `Kayıt: ${isOff ? 'Kapalı' : 'Açık (tanınan parola ve anahtarlar gizlenir)'}`,
  providers: (found, order) => `Bulunan CLI sırası: ${found} (öncelik: ${order})`,
  noProvider:
    'Kurulu yerel CLI bulunamadı; salt-okunur `prompt-kontrol-reviewer` (flash) alt-ajan yedeği kullanılacak. Otomatik modda da önce sana sorulur.',
  stats: (total, learnings, backend) => `Geçmiş: ${total} kayıt · ${learnings} öğrenilmiş kural (${backend})`,
  lastError: text => `Son hata: ${text}`,
  usage:
    'Kullanım: /prompt-kontrol aç (kapat, durum) · oto [aç|kapat] · kayit [aç|kapat] · dil [tr|en|oto] · rapor [gün] · ogren [liste|temizle] · temizle <gün|hepsi>',
  turnedOn: 'Prompt kontrolü açıldı.',
  turnedOff: 'Prompt kontrolü kapatıldı.',
  modeForced: mode => `Mod değişmedi: PROMPT_KONTROL_MODE=${mode} ortam değişkeni önceliklidir.`,
  modeNotSaved: 'Mod kaydedilemedi: durum dizinine yazılamıyor.',
  modeUsage: 'Kullanım: oto [aç|kapat]',
  historyUsage: 'Kullanım: kayit [aç|kapat]',
  languageSet: 'Dil: Türkçe',
  languageAuto: 'Dil: Türkçe (sistemden algılandı)',
  languageForced: 'Dil değişmedi: PROMPT_KONTROL_LANG ortam değişkeni önceliklidir.',
  languageUsage: 'Kullanım: dil [tr|en|oto]',

  reportTitle: (days, project) => `Prompt Kontrol Raporu (son ${days} gün${project ? ` · proje: ${project}` : ''})`,
  reportEmpty: 'Bu aralıkta henüz kayıt yok.',
  counts: c =>
    `Kontrol: ${c.total} · Net: ${c.clear} · Açık karar: ${c.open} · Bypass (!!): ${c.bypass}` +
    (c.no_cli > 0 ? ` · Alt-ajan: ${c.no_cli}` : '') +
    (c.failed > 0 ? ` · Başarısız: ${c.failed}` : ''),
  average: score => `Ortalama: ${score}`,
  outcomes: list => `Sonuç dağılımı: ${list}`,
  topOpen: 'En sık açık kalanlar:',
  projects: 'Proje özeti:',
  projectLine: (name, total, score) => `- ${name}: ${total} kontrol${score ? ` · ${score}` : ''}`,
  recent: 'Son kayıtlar:',
  shortScore: (quality, impact) => `K:${quality} E:${impact}`,
  unknownProject: '(bilinmiyor)',

  commonGap: question => `Sık açık kalan soru: ${question}`,
  preferredOwn: question => `Kullanıcı bu uyarıda kendi promptunu tercih etti: ${question}`,
  oftenBypassed: prompt => `!! ile sık geçilen rutin komut: "${prompt}"`,
  learningsCleared: count => `Öğrenilmiş kurallar sıfırlandı (${count} kayıt silindi).`,
  noLearnings: 'Henüz öğrenilmiş kural yok.',
  learnings: 'Öğrenilmiş kurallar:',
  nothingLearned: count => `Son ${count} kayıt tarandı; henüz tekrarlayan yeni bir kalıp (en az 2x) bulunamadı.`,
  learned: (reviewed, saved) => `${reviewed} kayıt analiz edildi, ${saved} kalıp öğrenildi:`,
  clearNeedsScope:
    'Yanlışlıkla silmeyi önlemek için kapsam belirtin: `temizle <gün>` (ör. `temizle 30`) veya `temizle hepsi`.',
  clearedAll: (reviews, learnings) =>
    `Geçmiş temizlendi: ${reviews} kontrol kaydı ve ${learnings} öğrenilmiş kural silindi.`,
  clearedOld: (days, count) => `${days} günden eski ${count} kontrol kaydı silindi.`,
  clearFailed: 'Silme tamamlanamadı, kayıtlar hâlâ duruyor olabilir. Veritabanını başka bir oturum kullanıyor olabilir; birkaç saniye sonra yeniden dene.',
  clearInvalid: 'Geçersiz parametre. Kullanım: `temizle <gün>` veya `temizle hepsi`.',
  reportUsage:
    'Kullanım: node --no-warnings scripts/report.mjs [rapor [gün] [--proje <yol>] | ogren [liste|temizle|proje] | temizle <gün|hepsi>]',
}

const many = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`

const EN = {
  locale: 'en-US',
  score: (quality, impact) => `Quality ${quality} · Impact ${impact}`,
  estimate: '(estimate)',
  stillOpen: 'Still open',
  suggestion: hasGuess => (hasGuess ? 'Suggestion ([ ] marks guesses)' : 'Suggestion'),
  whatNow: 'What should we do?',
  applySuggestion: 'Apply the suggestion',
  applyMine: 'Apply mine as written',
  rewriteMine: 'Cancel, I will edit and resend it',
  checkFailed: 'The prompt could not be checked and was sent as it is',
  unknownProvider: name => `Not checked: PROMPT_KONTROL_PROVIDER "${name}" is unknown (use claude, agy or codex)`,
  skippedMark: 'Not checked, because it ends in !!',
  skippedAttachment: 'Not checked, because it has an attachment',
  applied: 'Suggestion applied',
  assumptions: '(`[ ]` marks assumptions)',
  tooLong: 'Long text, so the original prompt is used',
  noSuggestion: 'No suggestion came, so the original prompt is used',
  storedApplied: '(applied automatically)',
  hidden: '[hidden]',

  modes: {
    ask: 'Ask first (a suggestion is never applied without your approval)',
    auto: 'Auto-apply (a suggestion is applied without asking)',
  },
  status: isOff => `Status: ${isOff ? 'Off' : 'On'}`,
  mode: label => `Mode: ${label}`,
  history: isOff => `History: ${isOff ? 'Off' : 'On (recognized passwords and keys are hidden)'}`,
  providers: (found, order) => `CLIs found, in order: ${found} (priority: ${order})`,
  noProvider: 'No local CLI found; the read-only `prompt-kontrol-reviewer` (flash) subagent will be used instead. You are asked first even in auto mode.',
  stats: (total, learnings, backend) => `Stored: ${many(total, 'check')} · ${many(learnings, 'learned rule')} (${backend})`,
  lastError: text => `Last error: ${text}`,
  usage:
    'Usage: /prompt-kontrol on (off, status) · auto [on|off] · history [on|off] · language [tr|en|auto] · report [days] · learn [list|clear] · clear <days|all>',
  turnedOn: 'The prompt check is on.',
  turnedOff: 'The prompt check is off.',
  modeForced: mode => `Mode not changed: the PROMPT_KONTROL_MODE=${mode} environment variable comes first.`,
  modeNotSaved: 'The mode could not be saved: the state folder is not writable.',
  modeUsage: 'Usage: auto [on|off]',
  historyUsage: 'Usage: history [on|off]',
  languageSet: 'Language: English',
  languageAuto: 'Language: English (detected from your system)',
  languageForced: 'Language not changed: the PROMPT_KONTROL_LANG environment variable comes first.',
  languageUsage: 'Usage: language [tr|en|auto]',

  reportTitle: (days, project) =>
    `Prompt Kontrol report (last ${many(days, 'day')}${project ? ` · project: ${project}` : ''})`,
  reportEmpty: 'Nothing stored for this period yet.',
  counts: c =>
    `Checks: ${c.total} · Clear: ${c.clear} · Open decision: ${c.open} · Bypassed (!!): ${c.bypass}` +
    (c.no_cli > 0 ? ` · Subagent: ${c.no_cli}` : '') +
    (c.failed > 0 ? ` · Failed: ${c.failed}` : ''),
  average: score => `Average: ${score}`,
  outcomes: list => `Outcomes: ${list}`,
  topOpen: 'Most often left open:',
  projects: 'By project:',
  projectLine: (name, total, score) => `- ${name}: ${many(total, 'check')}${score ? ` · ${score}` : ''}`,
  recent: 'Latest:',
  shortScore: (quality, impact) => `Q:${quality} I:${impact}`,
  unknownProject: '(unknown)',

  commonGap: question => `Question often left open: ${question}`,
  preferredOwn: question => `The user kept their own prompt despite this question: ${question}`,
  oftenBypassed: prompt => `Routine command often sent with !!: "${prompt}"`,
  learningsCleared: count => `Learned rules were reset (${count} deleted).`,
  noLearnings: 'No learned rules yet.',
  learnings: 'Learned rules:',
  nothingLearned: count => `Looked at the last ${many(count, 'check')}; no new pattern repeats (at least 2x) yet.`,
  learned: (reviewed, saved) => `Looked at ${many(reviewed, 'check')} and learned ${many(saved, 'pattern')}:`,
  clearNeedsScope:
    'To prevent an accidental delete, say how much: `clear <days>` (such as `clear 30`) or `clear all`.',
  clearedAll: (reviews, learnings) => `History cleared: ${many(reviews, 'check')} and ${many(learnings, 'learned rule')} deleted.`,
  clearedOld: (days, count) => `${many(count, 'check')} older than ${many(days, 'day')} deleted.`,
  clearFailed: 'Not everything could be deleted, so records may still be there. Another session may be using the database; try again in a few seconds.',
  clearInvalid: 'Not a valid value. Usage: `clear <days>` or `clear all`.',
  reportUsage:
    'Usage: node --no-warnings scripts/report.mjs [report [days] [--project <path>] | learn [list|clear|project] | clear <days|all>]',
}

export const MESSAGES = Object.freeze({ tr: TR, en: EN })

/** What a locale (`tr_TR.UTF-8`) or a language name asks for; null when it says nothing. */
export function languageOf(name) {
  if (typeof name !== 'string' || /^(?:c|posix)?(?:\.|$)/i.test(name.trim())) return null
  return /^(?:tr(?![a-z])|t[uü]rk)/i.test(name.trim()) ? 'tr' : 'en'
}

/** The system's language. An app opened from its icon has no LANG, and Node then says en-US on a Mac. */
export function systemLanguage(env = process.env) {
  const named = languageOf(env?.LC_ALL) ?? languageOf(env?.LC_MESSAGES) ?? languageOf(env?.LANG)
  if (named !== null) return named
  if (process.platform === 'darwin') {
    try {
      const out = execFileSync('/usr/bin/defaults', ['read', '-g', 'AppleLanguages'], {
        encoding: 'utf8',
        timeout: 1_000,
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const apple = languageOf(/[a-z]{2,}[\w-]*/i.exec(out)?.[0])
      if (apple !== null) return apple
    } catch {
      // Fall through to Node's own answer.
    }
  }
  return languageOf(Intl.DateTimeFormat().resolvedOptions().locale) ?? 'en'
}

/** Lower case that reads KAYIT, TİMER and LIST alike: Turkish turns I into ı, other languages do not. */
export function plainWord(word = '') {
  return word.trim().toLocaleLowerCase('tr').replaceAll('ı', 'i')
}

/** Whether `text` is the `name` label in any language: the language may have changed since it was asked. */
export function isLabel(text, name) {
  return Object.values(MESSAGES).some(m => plainWord(m[name]) === plainWord(text))
}

/** Whether `text` holds a score line in any language. */
export function hasScore(text) {
  return /(?:Kalite|Quality) \d+ · (?:Etki|Impact) \d+/.test(text)
}

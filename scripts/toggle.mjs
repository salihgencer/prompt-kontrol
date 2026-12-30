#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

import { getStatsSummary } from './lib/db.mjs'
import { PROVIDER_ORDER, detectProviders } from './lib/providers.mjs'
import {
  isControlOff,
  isHistoryOff,
  modeFromEnv,
  resolveMode,
  resolveStateDir,
  setControlOff,
  setHistoryOff,
  setMode,
} from './lib/state.mjs'

const action = (process.argv[2] || 'toggle').trim().toLowerCase()
const MODE_LABELS = {
  ask: 'Onay sorarak (öneri sen onaylamadan uygulanmaz)',
  auto: 'Otomatik uygulama (öneri sormadan uygulanır)',
}
const historyLine = () =>
  `Kayıt: ${isHistoryOff(process.env) ? 'Kapalı' : 'Açık (tanınan parola ve anahtarlar gizlenir)'}`

/** true for aç, false for kapat, null when nothing was said, undefined when it is neither. */
function readWish(word = '') {
  const wish = word.trim().toLowerCase()
  if (wish === '') return null
  if (['aç', 'ac', 'on'].includes(wish)) return true
  return ['kapat', 'off'].includes(wish) ? false : undefined
}

const providers = detectProviders(process.env)
const providerLine =
  providers.length > 0
    ? `Bulunan CLI sırası: ${providers.join(' → ')} (öncelik: ${PROVIDER_ORDER.join(' → ')})`
    : 'Kurulu yerel CLI bulunamadı; salt-okunur `prompt-kontrol-reviewer` (flash) alt-ajan yedeği kullanılacak.'

if (action === 'status' || action === 'durum') {
  const off = isControlOff(process.env)
  const stats = await getStatsSummary(process.env)
  console.log(`Durum: ${off ? 'Kapalı' : 'Açık'}`)
  console.log(`Mod: ${MODE_LABELS[resolveMode(process.env)]}`)
  console.log(providerLine)
  console.log(historyLine())
  console.log(`Geçmiş: ${stats.total} kayıt · ${stats.learnings} öğrenilmiş kural (${stats.backend})`)
  try {
    const errFile = path.join(resolveStateDir(process.env), 'last-error.log')
    if (fs.existsSync(errFile)) {
      const lastErr = fs.readFileSync(errFile, 'utf8').trim()
      if (lastErr) console.log(`Son hata: ${lastErr}`)
    }
  } catch {
    // Ignore unreadable error log.
  }
} else if (action === 'oto' || action === 'auto') {
  const wish = readWish(process.argv[3])
  if (wish === undefined) {
    console.log('Kullanım: oto [aç|kapat]')
  } else {
    const wanted = (wish ?? resolveMode(process.env) !== 'auto') ? 'auto' : 'ask'
    setMode(wanted, process.env)
    if (resolveMode(process.env) === wanted) {
      console.log(`Mod: ${MODE_LABELS[wanted]}`)
    } else {
      const forced = modeFromEnv(process.env)
      console.log(
        forced
          ? `Mod değişmedi: PROMPT_KONTROL_MODE=${forced} ortam değişkeni önceliklidir.`
          : 'Mod kaydedilemedi: durum dizinine yazılamıyor.',
      )
    }
  }
} else if (action === 'kayit' || action === 'kayıt') {
  const wish = readWish(process.argv[3])
  if (wish === undefined) {
    console.log('Kullanım: kayit [aç|kapat]')
  } else {
    setHistoryOff(wish === null ? !isHistoryOff(process.env) : !wish, process.env)
    console.log(historyLine())
  }
} else if (action === 'on' || action === 'ac' || action === 'aç') {
  setControlOff(false, process.env)
  console.log('Prompt kontrolü açıldı.')
  console.log(providerLine)
} else if (action === 'off' || action === 'kapat') {
  setControlOff(true, process.env)
  console.log('Prompt kontrolü kapatıldı.')
} else {
  const nextOff = !isControlOff(process.env)
  setControlOff(nextOff, process.env)
  console.log(nextOff ? 'Prompt kontrolü kapatıldı.' : 'Prompt kontrolü açıldı.')
  if (!nextOff) console.log(providerLine)
}

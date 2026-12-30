#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

import { getStatsSummary } from './lib/db.mjs'
import { PROVIDER_ORDER, detectProviders } from './lib/providers.mjs'
import {
  isControlOff,
  modeFromEnv,
  resolveMode,
  resolveStateDir,
  setControlOff,
  setMode,
} from './lib/state.mjs'

const action = (process.argv[2] || 'toggle').trim().toLowerCase()
const MODE_LABELS = {
  ask: 'Onay sorarak (öneri sen onaylamadan uygulanmaz)',
  auto: 'Otomatik uygulama (öneri sormadan uygulanır)',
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
  const wish = (process.argv[3] || '').trim().toLowerCase()
  const isOn = ['aç', 'ac', 'on'].includes(wish)
  const isOff = ['kapat', 'off'].includes(wish)
  if (wish && !isOn && !isOff) {
    console.log('Kullanım: oto [aç|kapat]')
  } else {
    const wanted = wish ? (isOn ? 'auto' : 'ask') : resolveMode(process.env) === 'auto' ? 'ask' : 'auto'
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

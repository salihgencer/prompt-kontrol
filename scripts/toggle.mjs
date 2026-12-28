#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

import { getStatsSummary } from './lib/db.mjs'
import { PROVIDER_ORDER, detectProviders } from './lib/providers.mjs'
import { isControlOff, resolveStateDir, setControlOff } from './lib/state.mjs'

const action = (process.argv[2] || 'toggle').trim().toLowerCase()
const providers = detectProviders(process.env)
const providerLine =
  providers.length > 0
    ? `Bulunan CLI sırası: ${providers.join(' → ')} (öncelik: ${PROVIDER_ORDER.join(' → ')})`
    : 'Kurulu yerel CLI bulunamadı; salt-okunur `prompt-kontrol-reviewer` (flash) alt-ajan yedeği kullanılacak.'

if (action === 'status' || action === 'durum') {
  const off = isControlOff(process.env)
  const mode = (process.env.PROMPT_KONTROL_MODE || 'auto').trim().toLowerCase() === 'ask' ? 'ask' : 'auto'
  const stats = await getStatsSummary(process.env)
  console.log(`Durum: ${off ? 'Kapalı' : 'Açık'}`)
  console.log(`Mod: ${mode === 'ask' ? 'Sorarak onay (ask)' : 'Uygulama içi otomatik uygulama (auto)'}`)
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

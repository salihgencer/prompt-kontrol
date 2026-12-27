#!/usr/bin/env node
import { PROVIDER_ORDER, detectProviders } from './lib/providers.mjs'
import { isControlOff, setControlOff } from './lib/state.mjs'

const action = (process.argv[2] || 'toggle').trim().toLowerCase()
const providers = detectProviders(process.env)
const providerLine =
  providers.length > 0
    ? `Bulunan CLI sırası: ${providers.join(' → ')} (öncelik: ${PROVIDER_ORDER.join(' → ')})`
    : 'Kurulu yerel CLI bulunamadı; salt-okunur `prompt-kontrol-reviewer` (flash) alt-ajan yedeği kullanılacak.'

if (action === 'status' || action === 'durum') {
  const off = isControlOff(process.env)
  console.log(`Durum: ${off ? 'Kapalı' : 'Açık'}`)
  console.log(providerLine)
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

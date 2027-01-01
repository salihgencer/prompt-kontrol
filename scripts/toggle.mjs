#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

import { getStatsSummary } from './lib/db.mjs'
import { plainWord } from './lib/messages.mjs'
import { PROVIDER_ORDER, detectProviders } from './lib/providers.mjs'
import {
  chosenLanguage,
  isControlOff,
  isHistoryOff,
  languageFromEnv,
  messages,
  modeFromEnv,
  resolveMode,
  resolveStateDir,
  setControlOff,
  setHistoryOff,
  setLanguage,
  setMode,
} from './lib/state.mjs'

const action = plainWord(process.argv[2]) || 'toggle'
const m = messages(process.env)
const historyLine = () => m.history(isHistoryOff(process.env))

/** true for aç, false for kapat, null when nothing was said, undefined when it is neither. */
function readWish(word = '') {
  const wish = plainWord(word)
  if (wish === '') return null
  if (['aç', 'ac', 'on'].includes(wish)) return true
  return ['kapat', 'off'].includes(wish) ? false : undefined
}

const providers = detectProviders(process.env)
const providerLine =
  providers.length > 0
    ? m.providers(providers.join(' → '), PROVIDER_ORDER.join(' → '))
    : m.noProvider

if (action === 'status' || action === 'durum') {
  const off = isControlOff(process.env)
  const stats = await getStatsSummary(process.env)
  console.log(m.status(off))
  console.log(m.mode(m.modes[resolveMode(process.env)]))
  console.log(providerLine)
  console.log(historyLine())
  console.log(m.stats(stats.total, stats.learnings, stats.backend))
  try {
    const errFile = path.join(resolveStateDir(process.env), 'last-error.log')
    if (fs.existsSync(errFile)) {
      const lastErr = fs.readFileSync(errFile, 'utf8').trim()
      if (lastErr) console.log(m.lastError(lastErr))
    }
  } catch {
    // Ignore unreadable error log.
  }
} else if (action === 'oto' || action === 'auto') {
  const wish = readWish(process.argv[3])
  if (wish === undefined) {
    console.log(m.modeUsage)
  } else {
    const wanted = (wish ?? resolveMode(process.env) !== 'auto') ? 'auto' : 'ask'
    setMode(wanted, process.env)
    if (resolveMode(process.env) === wanted) {
      console.log(m.mode(m.modes[wanted]))
    } else {
      const forced = modeFromEnv(process.env)
      console.log(forced ? m.modeForced(forced) : m.modeNotSaved)
    }
  }
} else if (action === 'kayit' || action === 'history') {
  const wish = readWish(process.argv[3])
  if (wish === undefined) {
    console.log(m.historyUsage)
  } else {
    setHistoryOff(wish === null ? !isHistoryOff(process.env) : !wish, process.env)
    console.log(historyLine())
  }
} else if (action === 'dil' || action === 'language' || action === 'lang') {
  const word = plainWord(process.argv[3])
  const wanted = { tr: 'tr', türkçe: 'tr', turkish: 'tr', en: 'en', ingilizce: 'en', english: 'en', oto: null, auto: null }
  if (word !== '' && !Object.hasOwn(wanted, word)) {
    console.log(m.languageUsage)
  } else {
    if (word !== '') setLanguage(wanted[word], process.env)
    const now = messages(process.env)
    if (word !== '' && languageFromEnv(process.env)) console.log(now.languageForced)
    console.log(chosenLanguage(process.env) ? now.languageSet : now.languageAuto)
  }
} else if (action === 'on' || action === 'ac' || action === 'aç') {
  setControlOff(false, process.env)
  console.log(m.turnedOn)
  console.log(providerLine)
} else if (action === 'off' || action === 'kapat') {
  setControlOff(true, process.env)
  console.log(m.turnedOff)
} else if (action === 'toggle') {
  const nextOff = !isControlOff(process.env)
  setControlOff(nextOff, process.env)
  console.log(nextOff ? m.turnedOff : m.turnedOn)
  if (!nextOff) console.log(providerLine)
} else {
  // Changes nothing: a typo or `help` must not switch the check off.
  console.log(m.usage)
}

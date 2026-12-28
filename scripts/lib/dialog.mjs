import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'

import { shorten } from './context.mjs'
import { guesses } from './rules.mjs'

const DEFAULT_ASK_TIMEOUT_SEC = 30
const MAX_ASK_TIMEOUT_SEC = 120
const MAX_DIALOG_MESSAGE_CHARS = 1_400

export const BTN_CANCEL = 'İptal'
export const BTN_MINE = 'Benimkini uygula'
export const BTN_SUGGEST = 'Öneriyi uygula'

const APPLESCRIPT = `on run argv
  set msg to item 1 of argv
  set ttl to item 2 of argv
  set secs to (item 3 of argv) as integer
  set btnCancel to item 4 of argv
  set btnMine to item 5 of argv
  set btnSuggest to item 6 of argv
  activate
  if btnSuggest is "" then
    set res to display dialog msg with title ttl buttons {btnCancel, btnMine} default button btnMine cancel button btnCancel giving up after secs
  else
    set res to display dialog msg with title ttl buttons {btnCancel, btnMine, btnSuggest} default button btnSuggest cancel button btnCancel giving up after secs
  end if
  if gave up of res then
    return "TIMEOUT"
  else
    return button returned of res
  end if
end run`

export function resolveAskTimeoutSec(env = process.env) {
  const raw = env?.PROMPT_KONTROL_ASK_TIMEOUT_SEC
  if (raw === undefined || String(raw).trim() === '') return DEFAULT_ASK_TIMEOUT_SEC
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed < 0) return DEFAULT_ASK_TIMEOUT_SEC
  return Math.min(MAX_ASK_TIMEOUT_SEC, Math.round(parsed))
}

function buildDialogMessage(verdict, suggestion, timeoutSec) {
  const hasGuess = guesses(suggestion).length > 0
  const lines = [
    `Kalite ${verdict.quality} · Etki ${verdict.impact} (tahmin)`,
    '',
    'Açık kalan:',
    ...verdict.open.map(item => `• ${item}`),
  ]
  if (suggestion !== '') {
    lines.push(
      '',
      `Öneri${hasGuess ? ' ([ ] içindekiler tahmin)' : ''}:`,
      suggestion,
      '',
      `(${timeoutSec} sn içinde cevap verilmezse öneri otomatik uygulanır.)`,
    )
  } else {
    lines.push('', `(${timeoutSec} sn içinde cevap verilmezse özgün prompt uygulanır.)`)
  }
  return shorten(lines.join('\n'), MAX_DIALOG_MESSAGE_CHARS)
}

function resolveOsascriptPath(env) {
  const override = env?.PROMPT_KONTROL_OSASCRIPT?.trim()
  if (override) return override
  if (fs.existsSync('/usr/bin/osascript')) return '/usr/bin/osascript'
  return 'osascript'
}

export async function promptMacDialog({
  verdict,
  suggestion,
  env = process.env,
  platform,
}) {
  const effectivePlatform = platform || env?.PROMPT_KONTROL_PLATFORM?.trim() || process.platform
  if (effectivePlatform !== 'darwin') {
    return { status: 'unavailable', timeoutSec: 0 }
  }

  const timeoutSec = resolveAskTimeoutSec(env)
  if (timeoutSec <= 0) {
    return { status: 'unavailable', timeoutSec: 0 }
  }

  const message = buildDialogMessage(verdict, suggestion, timeoutSec)
  const executable = resolveOsascriptPath(env)
  const args = [
    '-e',
    APPLESCRIPT,
    message,
    'Prompt Kontrol',
    String(timeoutSec),
    BTN_CANCEL,
    BTN_MINE,
    suggestion === '' ? '' : BTN_SUGGEST,
  ]

  return new Promise(resolve => {
    let child
    try {
      child = spawn(executable, args, {
        shell: false,
        cwd: os.tmpdir(),
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...env, PROMPT_KONTROL_INTERNAL: '1' },
      })
    } catch {
      return resolve({ status: 'unavailable', timeoutSec })
    }

    let settled = false
    let timedOut = false
    let stdout = ''
    let stderr = ''
    let killTimer
    let reapTimer

    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(safetyTimer)
      if (killTimer) clearTimeout(killTimer)
      if (reapTimer) clearTimeout(reapTimer)
      resolve(result)
    }

    const safetyTimer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGTERM')
      } catch {
        return finish({ status: 'timeout', timeoutSec })
      }
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          return finish({ status: 'timeout', timeoutSec })
        }
        reapTimer = setTimeout(() => finish({ status: 'timeout', timeoutSec }), 100)
        reapTimer.unref?.()
      }, 200)
      killTimer.unref?.()
    }, (timeoutSec + 5) * 1000)
    safetyTimer.unref?.()

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', chunk => {
      if (stdout.length < 4096) stdout += chunk
    })

    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', chunk => {
      if (stderr.length < 4096) stderr += chunk
    })

    child.on('error', () => finish({ status: 'unavailable', timeoutSec }))
    child.on('close', code => {
      if (timedOut) return finish({ status: 'timeout', timeoutSec })
      if (code === 0) {
        const picked = stdout.trim()
        if (picked === 'TIMEOUT') return finish({ status: 'timeout', timeoutSec })
        if (picked === BTN_SUGGEST) return finish({ status: 'accept', timeoutSec })
        if (picked === BTN_MINE) return finish({ status: 'original', timeoutSec })
        return finish({ status: 'unavailable', timeoutSec })
      }
      if (/\(-128\)|User canceled/i.test(stderr)) {
        return finish({ status: 'cancel', timeoutSec })
      }
      finish({ status: 'unavailable', timeoutSec })
    })
  })
}

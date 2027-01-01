import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { MESSAGES, systemLanguage } from './messages.mjs'

export function resolveStateDir(env = process.env) {
  const custom = env?.PROMPT_KONTROL_STATE_DIR?.trim()
  if (custom) return custom
  return path.join(os.homedir(), '.gemini', 'config', 'prompt-kontrol')
}

function stateFilePath(env) {
  return path.join(resolveStateDir(env), 'state.json')
}

function readState(env) {
  try {
    const parsed = JSON.parse(fs.readFileSync(stateFilePath(env), 'utf8'))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

/** Merges, so switching the check off keeps the chosen mode and vice versa. */
function patchState(patch, env) {
  try {
    fs.mkdirSync(resolveStateDir(env), { recursive: true, mode: 0o700 })
    fs.writeFileSync(
      stateFilePath(env),
      JSON.stringify({ ...readState(env), ...patch }, null, 2) + '\n',
      'utf8',
    )
  } catch {
    // Fail open if directory is read-only.
  }
}

export function isControlOff(env = process.env) {
  return readState(env).off === true
}

export function setControlOff(isOff, env = process.env) {
  patchState({ off: Boolean(isOff) }, env)
  return Boolean(isOff)
}

/** The mode forced by PROMPT_KONTROL_MODE, or null when it is unset or unknown. */
export function modeFromEnv(env = process.env) {
  const raw = env?.PROMPT_KONTROL_MODE?.trim().toLowerCase()
  return raw === 'ask' || raw === 'auto' ? raw : null
}

/** `ask` unless the person turned auto-apply on: a rewrite never runs unapproved by default. */
export function resolveMode(env = process.env) {
  return modeFromEnv(env) ?? (readState(env).mode === 'auto' ? 'auto' : 'ask')
}

export function setMode(mode, env = process.env) {
  patchState({ mode: mode === 'auto' ? 'auto' : 'ask' }, env)
}

/** The language forced by PROMPT_KONTROL_LANG, or null when it is unset or unknown. */
export function languageFromEnv(env = process.env) {
  const raw = env?.PROMPT_KONTROL_LANG?.trim().toLowerCase()
  return raw === 'tr' || raw === 'en' ? raw : null
}

/** The language the person chose, or null when it follows the system. */
export function chosenLanguage(env = process.env) {
  const stored = readState(env).language
  return languageFromEnv(env) ?? (stored === 'tr' || stored === 'en' ? stored : null)
}

/** `tr`, `en`, or null to follow the system again. */
export function setLanguage(language, env = process.env) {
  patchState({ language }, env)
}

export function messages(env = process.env) {
  return MESSAGES[chosenLanguage(env) ?? systemLanguage(env)]
}

export function isHistoryOff(env = process.env) {
  return readState(env).history === false
}

export function setHistoryOff(isOff, env = process.env) {
  patchState({ history: !isOff }, env)
}

/** The turn file only has to recognize a prompt again, so it keeps no text. */
export function hashText(text) {
  return createHash('sha256').update(text.trim()).digest('hex')
}

function turnStatePath(artifactDir) {
  return path.join(artifactDir, 'scratch', '.prompt-kontrol-turn.json')
}

export function readTurnState(artifactDir, conversationId) {
  if (!artifactDir || !conversationId) return {}
  try {
    const raw = fs.readFileSync(turnStatePath(artifactDir), 'utf8')
    const parsed = JSON.parse(raw)
    const entry = parsed?.[conversationId]
    return entry && typeof entry === 'object' ? entry : {}
  } catch {
    return {}
  }
}

export function writeTurnState(artifactDir, conversationId, patch) {
  if (!artifactDir || !conversationId) return
  const file = turnStatePath(artifactDir)
  try {
    let parsed = {}
    try {
      const existing = JSON.parse(fs.readFileSync(file, 'utf8'))
      if (existing && typeof existing === 'object') parsed = existing
    } catch {
      parsed = {}
    }
    parsed[conversationId] = {
      ...(parsed[conversationId] && typeof parsed[conversationId] === 'object'
        ? parsed[conversationId]
        : {}),
      ...patch,
      // Plain text left by versions before 0.4.0; JSON drops undefined keys.
      lastAskedText: undefined,
      lastReviewPrompt: undefined,
    }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(parsed, null, 2) + '\n', 'utf8')
  } catch {
    // Fail open if artifact scratch dir is unavailable.
  }
}

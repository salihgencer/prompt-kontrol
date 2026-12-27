import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function resolveStateDir(env = process.env) {
  const custom = env?.PROMPT_KONTROL_STATE_DIR?.trim()
  if (custom) return custom
  return path.join(os.homedir(), '.gemini', 'config', 'prompt-kontrol')
}

function stateFilePath(env) {
  return path.join(resolveStateDir(env), 'state.json')
}

export function isControlOff(env = process.env) {
  try {
    const raw = fs.readFileSync(stateFilePath(env), 'utf8')
    const parsed = JSON.parse(raw)
    return parsed?.off === true
  } catch {
    return false
  }
}

export function setControlOff(isOff, env = process.env) {
  const dir = resolveStateDir(env)
  const file = path.join(dir, 'state.json')
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    fs.writeFileSync(file, JSON.stringify({ off: Boolean(isOff) }, null, 2) + '\n', 'utf8')
  } catch {
    // Fail open if directory is read-only.
  }
  return Boolean(isOff)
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
    }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(parsed, null, 2) + '\n', 'utf8')
  } catch {
    // Fail open if artifact scratch dir is unavailable.
  }
}

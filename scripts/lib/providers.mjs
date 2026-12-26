import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { shorten } from './context.mjs'
import { buildReviewPrompt, parseVerdict } from './rules.mjs'

export const PROVIDER_ORDER = Object.freeze(['agy', 'claude', 'codex', 'opencode'])

const DEFAULT_TIMEOUT_MS = 10_000
const MAX_OUTPUT_BYTES = 512 * 1024

function isExecutableFile(filePath) {
  try {
    const stat = fs.statSync(filePath)
    if (!stat.isFile()) return false
    if (process.platform === 'win32') return true
    fs.accessSync(filePath, fs.constants.X_OK)
    return true
  } catch {
    return false
  }
}

export function findExecutable(name, env = process.env) {
  const rawPath = env?.PATH ?? env?.Path ?? ''
  if (!rawPath) return null

  const dirs = rawPath.split(path.delimiter).filter(Boolean)
  const exts =
    process.platform === 'win32'
      ? (env?.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)
      : ['']

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, `${name}${ext}`)
      if (isExecutableFile(candidate)) return candidate
    }
  }
  return null
}

export function detectProviders(env = process.env) {
  return PROVIDER_ORDER.filter(name => findExecutable(name, env) !== null)
}

function buildCommandSpec(provider, fullPrompt, env) {
  switch (provider) {
    case 'agy':
      return {
        args: ['-p', fullPrompt, '--model', env?.PROMPT_KONTROL_AGY_MODEL || 'gemini-helium-low'],
        stdinText: null,
      }
    case 'claude':
      return {
        args: [
          '-p',
          '--model',
          env?.PROMPT_KONTROL_CLAUDE_MODEL || 'sonnet',
          '--no-session-persistence',
        ],
        stdinText: fullPrompt,
      }
    case 'codex': {
      const args = ['exec', '--ephemeral', '-s', 'read-only']
      if (env?.PROMPT_KONTROL_CODEX_MODEL) {
        args.push('-m', env.PROMPT_KONTROL_CODEX_MODEL)
      }
      args.push('-')
      return { args, stdinText: fullPrompt }
    }
    case 'opencode': {
      const args = ['run']
      if (env?.PROMPT_KONTROL_OPENCODE_MODEL) {
        args.push('--model', env.PROMPT_KONTROL_OPENCODE_MODEL)
      }
      args.push(fullPrompt)
      return { args, stdinText: null }
    }
    default:
      return null
  }
}

function runCommand(executable, args, stdinText, timeoutMs, env) {
  return new Promise(resolve => {
    if (timeoutMs <= 0) return resolve({ ok: false, stdout: '' })

    let child
    try {
      child = spawn(executable, args, {
        shell: false,
        stdio: [stdinText !== null ? 'pipe' : 'ignore', 'pipe', 'ignore'],
        env: { ...env, PROMPT_KONTROL_INTERNAL: '1' },
      })
    } catch {
      return resolve({ ok: false, stdout: '' })
    }

    let settled = false
    let stdout = ''
    let killTimer
    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      resolve(result)
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM')
      } catch {
        // Ignore kill error on already exited process.
      }
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // Ignore.
        }
      }, 200)
      killTimer.unref?.()
      finish({ ok: false, stdout: '' })
    }, timeoutMs)
    timer.unref?.()

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', chunk => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk
    })

    child.on('error', () => finish({ ok: false, stdout: '' }))
    child.on('close', code => finish({ ok: code === 0, stdout }))

    if (stdinText !== null && child.stdin) {
      child.stdin.on('error', () => {
        // Ignore EPIPE when child exits early.
      })
      child.stdin.end(stdinText, 'utf8')
    }
  })
}

export async function reviewWithProviders({
  context,
  prompt,
  timeoutMs,
  env = process.env,
}) {
  const configuredTimeout = Number(env?.PROMPT_KONTROL_TIMEOUT_MS)
  const budgetMs =
    typeof timeoutMs === 'number' && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? timeoutMs
      : Number.isFinite(configuredTimeout) && configuredTimeout > 0
        ? configuredTimeout
        : DEFAULT_TIMEOUT_MS

  const pinned = env?.PROMPT_KONTROL_PROVIDER?.trim().toLowerCase()
  const candidates =
    pinned && PROVIDER_ORDER.includes(pinned) ? [pinned] : [...PROVIDER_ORDER]

  const available = candidates
    .map(name => ({ name, executable: findExecutable(name, env) }))
    .filter(item => item.executable !== null)

  if (available.length === 0) {
    return { status: 'no_cli', tried: [] }
  }

  const fullPrompt = buildReviewPrompt(context, prompt, shorten)
  const deadline = Date.now() + budgetMs
  const tried = []

  for (const { name, executable } of available) {
    const remaining = deadline - Date.now()
    if (remaining <= 0) break

    const spec = buildCommandSpec(name, fullPrompt, env)
    if (!spec) continue

    tried.push(name)
    const { ok, stdout } = await runCommand(
      executable,
      spec.args,
      spec.stdinText,
      remaining,
      env,
    )
    if (!ok) continue

    const verdict = parseVerdict(stdout)
    if (verdict !== null) {
      return { status: 'ok', provider: name, verdict }
    }
  }

  return { status: 'failed', tried }
}

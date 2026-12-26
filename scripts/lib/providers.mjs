import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { shorten } from './context.mjs'
import { buildReviewPrompt, parseVerdict } from './rules.mjs'

export const PROVIDER_ORDER = Object.freeze(['agy', 'claude', 'codex', 'opencode'])

const DEFAULT_TIMEOUT_MS = 10_000
const MAX_OUTPUT_BYTES = 512 * 1024
const MAX_ARGV_PROMPT = 24_000
const SIGKILL_GRACE_MS = 200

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

/**
 * Resolves Windows npm `.cmd`/`.bat` shims directly to `node <script>` so
 * `spawn(..., { shell: false })` works on Node 18.20+/20.12+/22+ without
 * exposing prompt arguments to `cmd.exe` parsing.
 */
export function resolveSpawnCommand(executable, args, platform = process.platform) {
  if (platform === 'win32' && /\.(?:cmd|bat)$/i.test(executable)) {
    try {
      const content = fs.readFileSync(executable, 'utf8')
      const match = /"%dp0%\\([^"]+\.(?:js|mjs|cjs))"/i.exec(content)
      if (match) {
        const scriptPath = path.join(path.dirname(executable), match[1].replace(/\\/g, path.sep))
        if (fs.existsSync(scriptPath)) {
          return { command: process.execPath, args: [scriptPath, ...args], shell: false }
        }
      }
    } catch {
      // Fall through to executable below.
    }
  }
  return { command: executable, args, shell: false }
}

function buildArgvPrompt(context, prompt) {
  const full = buildReviewPrompt(context, prompt, shorten)
  if (full.length <= MAX_ARGV_PROMPT) return full
  const contextBudget = Math.max(2_000, MAX_ARGV_PROMPT - (full.length - context.length))
  return buildReviewPrompt(shorten(context, contextBudget), prompt, shorten)
}

function buildCommandSpec(provider, context, prompt, fullPrompt, env) {
  switch (provider) {
    case 'agy':
      return {
        args: [
          '-p',
          buildArgvPrompt(context, prompt),
          '--model',
          env?.PROMPT_KONTROL_AGY_MODEL || 'gemini-helium-low',
        ],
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
      args.push(buildArgvPrompt(context, prompt))
      return { args, stdinText: null }
    }
    default:
      return null
  }
}

function runCommand(executable, args, stdinText, timeoutMs, env) {
  return new Promise(resolve => {
    if (timeoutMs <= 0) return resolve({ ok: false, stdout: '' })

    const target = resolveSpawnCommand(executable, args)
    let child
    try {
      child = spawn(target.command, target.args, {
        shell: target.shell,
        stdio: [stdinText !== null ? 'pipe' : 'ignore', 'pipe', 'ignore'],
        env: { ...env, PROMPT_KONTROL_INTERNAL: '1' },
      })
    } catch {
      return resolve({ ok: false, stdout: '' })
    }

    let settled = false
    let timedOut = false
    let stdout = ''
    let killTimer
    let reapTimer

    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      if (reapTimer) clearTimeout(reapTimer)
      resolve(result)
    }

    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGTERM')
      } catch {
        return finish({ ok: false, stdout: '' })
      }
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          return finish({ ok: false, stdout: '' })
        }
        reapTimer = setTimeout(() => finish({ ok: false, stdout: '' }), 100)
        reapTimer.unref?.()
      }, SIGKILL_GRACE_MS)
      killTimer.unref?.()
    }, timeoutMs)
    timer.unref?.()

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', chunk => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk
    })

    child.on('error', () => finish({ ok: false, stdout: '' }))
    child.on('close', code => {
      if (timedOut) return finish({ ok: false, stdout: '' })
      finish({ ok: code === 0, stdout })
    })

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

  for (let i = 0; i < available.length; i++) {
    const { name, executable } = available[i]
    const remaining = deadline - Date.now()
    if (remaining <= 0) break

    const hasMore = i < available.length - 1
    const attemptTimeout = hasMore
      ? Math.max(100, Math.min(remaining, Math.floor(remaining * 0.65)))
      : remaining

    const spec = buildCommandSpec(name, context, prompt, fullPrompt, env)
    if (!spec) continue

    tried.push(name)
    const { ok, stdout } = await runCommand(
      executable,
      spec.args,
      spec.stdinText,
      attemptTimeout,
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

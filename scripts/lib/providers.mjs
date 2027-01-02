import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { shorten } from './context.mjs'
import { buildReviewPrompt, parseVerdict } from './rules.mjs'

export const PROVIDER_ORDER = Object.freeze(['claude', 'agy', 'codex'])

const DEFAULT_TIMEOUT_MS = 20_000
const MAX_OUTPUT_BYTES = 512 * 1024
const MAX_STDERR_BYTES = 4 * 1024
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

function fallbackSearchDirs(env) {
  const home = env?.HOME?.trim() || env?.USERPROFILE?.trim()
  if (!home) return []

  const dirs = [
    path.join(home, '.local', 'bin'),
    path.join(home, '.claude', 'local'),
    path.join(home, '.claude', 'local', 'bin'),
    path.join(home, '.antigravity', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, 'bin'),
  ]

  if (env?.PROMPT_KONTROL_NO_SYSTEM_PATHS !== '1') {
    dirs.push(path.dirname(process.execPath))
    if (process.platform !== 'win32') {
      dirs.push(
        '/opt/homebrew/bin',
        '/usr/local/bin',
        '/Applications/Antigravity.app/Contents/Resources/app/bin',
      )
    }
  }

  return dirs
}

export function findExecutable(name, env = process.env) {
  const rawPath = env?.PATH ?? env?.Path ?? ''
  const pathDirs = rawPath ? rawPath.split(path.delimiter).filter(Boolean) : []
  const dirs = [...new Set([...pathDirs, ...fallbackSearchDirs(env)])]
  if (dirs.length === 0) return null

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

/**
 * For this run only, over the person's own settings, which may allow every
 * tool unasked. agy ignores a `*` rule, so each kind is named; web search has none.
 */
const AGY_SETTINGS = JSON.stringify({
  toolPermission: 'request-review',
  permissions: { deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'mcp(*)'] },
})

/** The reply out of agy's event lines; it exits with 0 even when it did not take the message. */
function readAgyReply(stdout) {
  for (const line of stdout.trimEnd().split('\n').reverse()) {
    try {
      const { event, result } = JSON.parse(line)
      if (event !== 'result') continue
      return result.status === 'SUCCESS'
        ? { text: String(result.response) }
        : { error: `${result.status}: ${String(result.error).slice(0, 200)}` }
    } catch {
      // Not an event line.
    }
  }
  return { error: 'no result' }
}

function buildCommandSpec(provider, fullPrompt, env) {
  switch (provider) {
    case 'claude':
      return {
        args: [
          '-p',
          '--model',
          env?.PROMPT_KONTROL_CLAUDE_MODEL || 'sonnet',
          '--no-session-persistence',
          // The reviewer only judges text: the person's hooks, MCP servers and
          // tools would slow it past its time limit and act on quoted material.
          '--safe-mode',
          '--tools',
          '',
          '--effort',
          'low',
        ],
        stdinText: fullPrompt,
      }
    case 'agy':
      return {
        args: [
          // Other users of the computer can read a command line, so the text goes by stdin.
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--disable-slash-commands',
          '--settings',
          AGY_SETTINGS,
          '--model',
          env?.PROMPT_KONTROL_AGY_MODEL || 'gemini-4-neon-high',
        ],
        stdinText: `${JSON.stringify({ event: 'user', message: { content: fullPrompt } })}\n`,
        readReply: readAgyReply,
      }
    case 'codex': {
      // It runs in the temp directory, which is no git repository.
      const args = ['exec', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only']
      if (env?.PROMPT_KONTROL_CODEX_MODEL) {
        args.push('-m', env.PROMPT_KONTROL_CODEX_MODEL)
      }
      args.push('-')
      return { args, stdinText: fullPrompt }
    }
    default:
      return null
  }
}

function buildChildEnv(executable, env) {
  const existingPath = env?.PATH ?? env?.Path ?? ''
  const pathParts = existingPath ? existingPath.split(path.delimiter).filter(Boolean) : []
  const enriched = [
    ...new Set([path.dirname(executable), path.dirname(process.execPath), ...pathParts]),
  ].join(path.delimiter)

  return {
    ...env,
    PATH: enriched,
    PROMPT_KONTROL_INTERNAL: '1',
  }
}

/** What ends this process while a reviewer runs, and must end the reviewer too. */
const STOP_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP']

function runCommand(executable, args, stdinText, timeoutMs, env) {
  return new Promise(resolve => {
    if (timeoutMs <= 0) return resolve({ ok: false, stdout: '', reason: 'timeout' })

    const target = resolveSpawnCommand(executable, args)
    // The CLI may be a wrapper script: in a group of its own, what it starts can be stopped with it.
    const hasGroup = process.platform !== 'win32'
    let child
    try {
      child = spawn(target.command, target.args, {
        shell: target.shell,
        cwd: os.tmpdir(),
        detached: hasGroup,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: buildChildEnv(executable, env),
      })
    } catch (error) {
      return resolve({ ok: false, stdout: '', reason: `spawn-error: ${String(error?.message || error)}` })
    }

    let settled = false
    let timedOut = false
    let stdout = ''
    let stderr = ''
    let killTimer
    let reapTimer

    const kill = signal => {
      try {
        if (hasGroup) process.kill(-child.pid, signal)
        else child.kill(signal)
      } catch {
        // Gone already.
      }
    }
    const stop = signal => {
      kill('SIGKILL')
      process.kill(process.pid, signal)
    }
    for (const signal of STOP_SIGNALS) process.once(signal, stop)

    const finish = result => {
      if (settled) return
      settled = true
      for (const signal of STOP_SIGNALS) process.off(signal, stop)
      if (timedOut) kill('SIGKILL')
      // A program that left the group may still hold the pipes, which would keep the hook open.
      for (const pipe of child.stdio ?? []) pipe?.destroy()
      child.unref()
      clearTimeout(timer)
      if (killTimer) clearTimeout(killTimer)
      if (reapTimer) clearTimeout(reapTimer)
      resolve(result)
    }

    const timer = setTimeout(() => {
      timedOut = true
      kill('SIGTERM')
      killTimer = setTimeout(() => {
        kill('SIGKILL')
        reapTimer = setTimeout(() => finish({ ok: false, stdout: '', reason: `timeout (${timeoutMs}ms)` }), 100)
        reapTimer.unref?.()
      }, SIGKILL_GRACE_MS)
      killTimer.unref?.()
    }, timeoutMs)
    timer.unref?.()

    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', chunk => {
      if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk
    })

    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', chunk => {
      if (stderr.length < MAX_STDERR_BYTES) stderr += chunk
    })

    child.on('error', err => finish({ ok: false, stdout: '', reason: `error: ${String(err?.message || err)}` }))
    child.on('close', code => {
      if (timedOut) return finish({ ok: false, stdout: '', reason: `timeout (${timeoutMs}ms)` })
      if (code === 0) return finish({ ok: true, stdout, reason: '' })
      const errHint = stderr.replace(/\s+/g, ' ').trim().slice(0, 200)
      finish({ ok: false, stdout: '', reason: `exit ${code}${errHint ? `: ${errHint}` : ''}` })
    })

    child.stdin?.on('error', () => {
      // Ignore EPIPE when child exits early.
    })
    child.stdin?.end(stdinText, 'utf8')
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
  // Someone who names a provider wants no other one to get their text.
  if (pinned && !PROVIDER_ORDER.includes(pinned)) {
    return { status: 'unknown_provider', name: pinned, tried: [], errors: [`PROMPT_KONTROL_PROVIDER: ${pinned}`] }
  }
  const candidates = pinned ? [pinned] : [...PROVIDER_ORDER]

  const available = candidates
    .map(name => ({ name, executable: findExecutable(name, env) }))
    .filter(item => item.executable !== null)

  if (available.length === 0) {
    return { status: 'no_cli', tried: [], errors: [] }
  }

  const fullPrompt = buildReviewPrompt(context, prompt, shorten)
  const deadline = Date.now() + budgetMs
  const tried = []
  const errors = []

  for (let i = 0; i < available.length; i++) {
    const { name, executable } = available[i]
    const remaining = deadline - Date.now()
    if (remaining <= 0) break

    const hasMore = i < available.length - 1
    const attemptTimeout = hasMore
      ? Math.max(100, Math.min(remaining, Math.floor(remaining * 0.65)))
      : remaining

    const spec = buildCommandSpec(name, fullPrompt, env)
    if (!spec) continue

    tried.push(name)
    const { ok, stdout, reason } = await runCommand(
      executable,
      spec.args,
      spec.stdinText,
      attemptTimeout,
      env,
    )
    if (!ok) {
      errors.push(`${name}: ${reason || 'failed'}`)
      continue
    }

    const reply = spec.readReply?.(stdout) ?? { text: stdout }
    if (reply.error) {
      errors.push(`${name}: ${reply.error}`)
      continue
    }

    const verdict = parseVerdict(reply.text)
    if (verdict !== null) {
      return { status: 'ok', provider: name, verdict }
    }
    // Not the reply itself: it may quote the prompt, and errors are kept on disk.
    errors.push(`${name}: invalid-json`)
  }

  return { status: 'failed', tried, errors }
}

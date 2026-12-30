#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { answeredMessage, collectContext, hasAttachment } from './lib/context.mjs'
import { buildHistoryHints, recordReview } from './lib/db.mjs'
import { maskSecrets } from './lib/mask.mjs'
import { reviewWithProviders } from './lib/providers.mjs'
import { GUESS_NOTE, guesses, isLong, stripBypass } from './lib/rules.mjs'
import { hashText, isControlOff, readTurnState, resolveMode, resolveStateDir, writeTurnState } from './lib/state.mjs'

/** `/name …`, not a path such as `/Users/ada/note.md`. */
function isCommand(text) {
  return /^\/[^\s/]*(?:\s|$)/.test(text)
}

/** A pasted screenshot arrives as the absolute path of its file. */
const IMAGE_PATH = /(?:^|[\s"'`(])\/[^\n]*?\.(?:png|jpe?g|gif|webp|heic|bmp|tiff?)(?![\w.])/i

/**
 * Whether there is nothing to check: the agent started this turn by itself, or
 * the message has an attachment, which the reviewer cannot see.
 */
function isUnchecked(transcriptPath, prompt, handledHash) {
  if (IMAGE_PATH.test(prompt)) return true
  if (!transcriptPath) return false
  try {
    const transcript = fs.readFileSync(transcriptPath, 'utf8')
    if (hasAttachment(transcript, prompt)) return true
    const answered = answeredMessage(transcript)
    if (answered === null) return false
    // Another text is a new message the transcript does not hold yet.
    return answered === prompt || hashText(prompt) === handledHash
  } catch {
    return false
  }
}

function writeLastError(errors, env) {
  if (!Array.isArray(errors) || errors.length === 0) return
  try {
    const dir = resolveStateDir(env)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const line = `${new Date().toISOString()} | ${maskSecrets(errors.join(' ; '))}\n`
    fs.writeFileSync(path.join(dir, 'last-error.log'), line, { encoding: 'utf8', mode: 0o600 })
  } catch {
    // Fail open.
  }
}

function userBadge(markdown) {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: { user_markdown: markdown },
        },
      },
    ],
  }
}

function hiddenInstruction(message) {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: message,
        },
      },
    ],
  }
}

function buildAskInstruction(verdict, suggestion, originalPrompt) {
  const hasGuess = guesses(suggestion).length > 0
  const options =
    suggestion === ''
      ? ['Benimkini olduğu gibi uygula', 'Vazgeç, düzenleyip yeniden yazacağım']
      : hasGuess
        ? ['Öneriyi uygula', 'Benimkini olduğu gibi uygula']
        : ['(Recommended) Öneriyi uygula', 'Benimkini olduğu gibi uygula']

  const questionLines = [
    `Kalite ${verdict.quality} · Etki ${verdict.impact} (tahmin)`,
    `Açık kalan:\n${verdict.open.map(item => `- ${item}`).join('\n')}`,
    ...(suggestion === ''
      ? []
      : [`Öneri${hasGuess ? ' ([ ] içindekiler tahmin)' : ''}:\n${suggestion}`]),
    'Ne yapalım?',
  ].join('\n\n')

  const parts = [
    '[prompt-kontrol] Before running any other tool or editing any file, call `ask_question` once with the question and options below so the user can settle the open decision(s).',
    `Question text to show verbatim:\n${questionLines}`,
    `Options:\n${options.map(opt => `- ${opt}`).join('\n')}`,
    'After the user replies:',
    '- If they pick "Öneriyi uygula", execute the suggested prompt.',
    '- If they pick "Benimkini olduğu gibi uygula", execute their original prompt as written.',
    '- If they write custom text in the write-in field, treat it as additional detail appended to their original prompt and execute.',
    '- If they skip or pick "Vazgeç, düzenleyip yeniden yazacağım", do not make changes; briefly acknowledge and wait for their revised prompt.',
  ]

  if (hasGuess) {
    parts.push(`Assumption note (apply if the user accepts the suggestion with any [square bracket] guess intact): ${GUESS_NOTE}`)
  }

  parts.push(`Original user prompt for reference:\n${originalPrompt}`)
  return parts.join('\n\n')
}

function buildSubagentFallbackInstruction(context, originalPrompt, isLongPrompt, mode) {
  if (mode === 'ask') {
    return [
      '[prompt-kontrol] No local reviewer CLI (claude, agy, codex) was found on PATH.',
      'Before taking any action on this turn, invoke the `prompt-kontrol-reviewer` subagent (model: flash) once with the collected context and user prompt below.',
      'Wait for its JSON verdict `{"open":[...],"quality":0-100,"impact":0-100,"risky":true|false,"suggestion":"..."}`:',
      '- If `open` is empty (`[]`), start your response with a single short line `Kalite <quality> · Etki <impact>` and immediately carry out the user request.',
      `- If \`open\` is non-empty, do NOT run other tools yet; call \`ask_question\` showing \`Kalite <quality> · Etki <impact> (tahmin)\`, the open points${isLongPrompt ? ' (omit the suggestion because the prompt is long)' : ', and the suggestion (noting `[ ]` items are guesses if present)'} with options to apply the suggestion or original prompt.`,
      `If the user proceeds with any [square bracket] guess intact: ${GUESS_NOTE}`,
      context,
      `<prompt>\n${originalPrompt}\n</prompt>`,
    ].join('\n\n')
  }

  return [
    '[prompt-kontrol] Auto-apply mode is active and no local reviewer CLI (claude, agy, codex) was found on PATH.',
    'Before taking any other action on this turn, invoke the `prompt-kontrol-reviewer` subagent (model: flash) once with the collected context and user prompt below.',
    'Wait for its JSON verdict `{"open":[...],"quality":0-100,"impact":0-100,"risky":true|false,"suggestion":"..."}`:',
    '- If `open` is empty (`[]`), start your response with a single short line `Kalite <quality> · Etki <impact>` and immediately carry out the user request.',
    '- If `open` is non-empty and `risky` is not `false`, do NOT act on a guess: call `ask_question` with the open points and options to apply the suggestion (if any) or the original prompt, and wait for the answer.',
    isLongPrompt
      ? '- If `open` is non-empty and `risky` is `false`, Do NOT call `ask_question` for prompt-kontrol. Start your response with `Kalite <quality> · Etki <impact> · Uzun metin olduğu için özgün prompt uygulanıyor`, resolve the open points sensibly from the codebase, and immediately carry out the original prompt.'
      : '- If `open` is non-empty and `risky` is `false`, Do NOT call `ask_question` for prompt-kontrol. Start your response with `**Prompt Kontrol** · Kalite <quality> · Etki <impact> · Öneri uygulandı` followed by a blockquote of `suggestion`, then immediately execute that improved `suggestion` directly instead of the raw user input.',
    `Assumption note when executing any [square bracket] inference: ${GUESS_NOTE}`,
    context,
    `<prompt>\n${originalPrompt}\n</prompt>`,
  ].join('\n\n')
}

export async function handlePreInvocation(payload, env = process.env) {
  if (env?.PROMPT_KONTROL_INTERNAL === '1') return {}
  if (!payload || typeof payload !== 'object') return {}
  if (typeof payload.invocationNum === 'number' && payload.invocationNum !== 0) return {}

  const turnState = readTurnState(payload.artifactDirectoryPath, payload.conversationId)
  const clearStaleReview = () => {
    if (turnState.lastReviewId) {
      writeTurnState(payload.artifactDirectoryPath, payload.conversationId, {
        lastReviewId: null,
        lastReviewStatus: null,
        lastReviewHash: null,
      })
    }
  }

  if (isControlOff(env)) {
    clearStaleReview()
    return {}
  }

  const rawInput = typeof payload.lastUserInput === 'string' ? payload.lastUserInput : ''
  const trimmed = rawInput.trim()
  if (!trimmed || isCommand(trimmed)) {
    clearStaleReview()
    return {}
  }

  if (isUnchecked(payload.transcriptPath, trimmed, turnState.handledHash)) {
    clearStaleReview()
    return {}
  }
  writeTurnState(payload.artifactDirectoryPath, payload.conversationId, {
    handledHash: hashText(trimmed),
  })

  const mode = resolveMode(env)
  const project = payload.cwd || payload.workspacePaths?.[0] || ''
  const hadPreviousAsk = Boolean(turnState.lastAskedHash)

  const { text, bypass } = stripBypass(rawInput)
  if (bypass) {
    const reviewId = await recordReview(
      {
        conversationId: payload.conversationId,
        project,
        provider: 'bypass',
        status: 'bypass',
        prompt: text,
        outcome: 'bypass',
      },
      env,
    )
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, {
      lastAskedHash: null,
      lastReviewId: reviewId,
      lastReviewStatus: 'bypass',
      lastReviewHash: hashText(text),
    })
    return hiddenInstruction(
      `[prompt-kontrol] The user ended their prompt with \`!!\` to skip prompt checking. Ignore the trailing \`!!\` marker and execute this prompt directly:\n${text}`,
    )
  }

  if (turnState.lastAskedHash === hashText(trimmed)) {
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, { lastAskedHash: null })
    return {}
  }

  if (hadPreviousAsk) {
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, { lastAskedHash: null })
  }

  const startedAt = Date.now()
  const [baseContext, historyHints] = await Promise.all([
    collectContext({
      transcriptPath: payload.transcriptPath,
      cwd: payload.cwd,
      workspacePaths: payload.workspacePaths,
      currentPrompt: text,
    }),
    buildHistoryHints(project, env),
  ])
  const context = historyHints ? `${baseContext}\n${historyHints}` : baseContext

  const result = await reviewWithProviders({ context, prompt: text, env })
  const latencyMs = Date.now() - startedAt

  if (result.status === 'no_cli') {
    const reviewId = await recordReview(
      {
        conversationId: payload.conversationId,
        project,
        provider: 'subagent',
        status: 'no_cli',
        prompt: text,
        latencyMs,
        outcome: 'unknown',
      },
      env,
    )
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, {
      lastReviewId: reviewId,
      lastReviewStatus: 'no_cli',
      lastReviewHash: hashText(text),
    })
    return hiddenInstruction(buildSubagentFallbackInstruction(context, text, isLong(text), mode))
  }

  if (result.status === 'failed') {
    writeLastError(result.errors, env)
    const reviewId = await recordReview(
      {
        conversationId: payload.conversationId,
        project,
        provider: result.tried[result.tried.length - 1] ?? 'none',
        status: 'failed',
        prompt: text,
        latencyMs,
        outcome: 'unknown',
      },
      env,
    )
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, {
      lastReviewId: reviewId,
      lastReviewStatus: 'failed',
      lastReviewHash: hashText(text),
    })
    return userBadge('Prompt kontrol edilemedi, olduğu gibi gitti')
  }

  try {
    fs.rmSync(path.join(resolveStateDir(env), 'last-error.log'), { force: true })
  } catch {
    // Ignore cleanup errors.
  }

  const { verdict, provider } = result
  if (verdict.open.length === 0) {
    const reviewId = await recordReview(
      {
        conversationId: payload.conversationId,
        project,
        provider,
        status: 'clear',
        prompt: text,
        quality: verdict.quality,
        impact: verdict.impact,
        open: [],
        suggestion: '',
        hasGuesses: false,
        latencyMs,
        outcome: 'clear',
      },
      env,
    )
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, {
      lastReviewId: reviewId,
      lastReviewStatus: 'clear',
      lastReviewHash: hashText(text),
    })
    return userBadge(`Kalite ${verdict.quality} · Etki ${verdict.impact}`)
  }

  const suggestion = isLong(text) ? '' : verdict.suggestion
  const hasGuess = guesses(suggestion).length > 0

  // A wrong guess here cannot be taken back, so auto mode asks as well.
  if (mode === 'ask' || verdict.risky) {
    const reviewId = await recordReview(
      {
        conversationId: payload.conversationId,
        project,
        provider,
        status: 'open',
        prompt: text,
        quality: verdict.quality,
        impact: verdict.impact,
        open: verdict.open,
        suggestion,
        hasGuesses: hasGuess,
        latencyMs,
        outcome: 'unknown',
      },
      env,
    )
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, {
      lastAskedHash: hashText(trimmed),
      lastReviewId: reviewId,
      lastReviewStatus: 'open',
      lastReviewHash: hashText(text),
    })
    return hiddenInstruction(buildAskInstruction(verdict, suggestion, text))
  }

  if (suggestion !== '') {
    const reviewId = await recordReview(
      {
        conversationId: payload.conversationId,
        project,
        provider,
        status: 'open',
        prompt: text,
        quality: verdict.quality,
        impact: verdict.impact,
        open: verdict.open,
        suggestion,
        hasGuesses: hasGuess,
        latencyMs,
        outcome: 'auto_accepted',
        userResponse: '(otomatik uygulandı)',
      },
      env,
    )
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, {
      lastAskedHash: null,
      lastReviewId: reviewId,
      lastReviewStatus: 'resolved',
      lastReviewHash: hashText(text),
    })

    const quotedSuggestion = suggestion.replace(/\r?\n/g, '\n> ')
    const badge = [
      `**Prompt Kontrol** · Kalite ${verdict.quality} · Etki ${verdict.impact} · Öneri uygulandı${hasGuess ? ' (`[ ]` varsayım)' : ''}`,
      `> ${quotedSuggestion}`,
    ].join('\n')

    const instructionParts = [
      '[prompt-kontrol] Auto-apply mode is active. Do NOT call `ask_question` for prompt-kontrol; execute this improved prompt directly instead of the raw user input:',
      suggestion,
    ]
    if (hasGuess) {
      instructionParts.push(`Assumption note: ${GUESS_NOTE}`)
    }
    instructionParts.push(`Original user prompt for reference:\n${text}`)

    return {
      injectSteps: [
        {
          systemMessage: {
            systemMessage: '',
            metadata: { user_markdown: badge },
          },
        },
        {
          systemMessage: {
            systemMessage: instructionParts.join('\n\n'),
          },
        },
      ],
    }
  }

  // No suggestion: a long prompt keeps its pasted details, or the reviewer gave none.
  // The open considerations go along as non-blocking guidance.
  const reason = isLong(text) ? 'Uzun metin olduğu için' : 'Öneri gelmedi,'
  const reviewId = await recordReview(
    {
      conversationId: payload.conversationId,
      project,
      provider,
      status: 'open',
      prompt: text,
      quality: verdict.quality,
      impact: verdict.impact,
      open: verdict.open,
      suggestion: '',
      hasGuesses: false,
      latencyMs,
      // Not `original`: the person did not choose this, so nothing is learned from it.
      outcome: 'auto_original',
      userResponse: `(${reason} özgün prompt uygulandı)`,
    },
    env,
  )
  writeTurnState(payload.artifactDirectoryPath, payload.conversationId, {
    lastAskedHash: null,
    lastReviewId: reviewId,
    lastReviewStatus: 'resolved',
    lastReviewHash: hashText(text),
  })

  const openList = verdict.open.map(item => `- ${item}`).join('\n')
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: '',
          metadata: {
            user_markdown: `Kalite ${verdict.quality} · Etki ${verdict.impact} · ${reason} özgün prompt uygulanıyor`,
          },
        },
      },
      {
        systemMessage: {
          systemMessage: [
            '[prompt-kontrol] Auto-apply mode is active and the prompt was not rewritten. Do NOT call `ask_question` for prompt-kontrol; execute the original prompt directly while resolving these open considerations sensibly from the repository and context:',
            openList,
          ].join('\n\n'),
        },
      },
    ],
  }
}

async function readStdin() {
  const chunks = []
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function main() {
  try {
    const raw = await readStdin()
    const payload = raw.trim() ? JSON.parse(raw) : {}
    const output = await handlePreInvocation(payload, process.env)
    process.stdout.write(JSON.stringify(output ?? {}))
  } catch {
    process.stdout.write('{}')
  }
}

function isMainModule() {
  if (!process.argv[1]) return false
  const selfPath = fileURLToPath(import.meta.url)
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath)
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(selfPath)
  }
}

if (isMainModule()) {
  await main()
}

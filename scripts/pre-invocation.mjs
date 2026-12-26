#!/usr/bin/env node
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { collectContext } from './lib/context.mjs'
import { reviewWithProviders } from './lib/providers.mjs'
import { GUESS_NOTE, guesses, isLong, stripBypass } from './lib/rules.mjs'
import { isControlOff, readTurnState, writeTurnState } from './lib/state.mjs'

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

function buildSubagentFallbackInstruction(originalPrompt, isLongPrompt) {
  return [
    '[prompt-kontrol] No local reviewer CLI (agy, claude, codex, opencode) was found on PATH.',
    'Before taking any action on this turn, invoke the `prompt-kontrol-reviewer` subagent (model: flash) once with the current conversation summary, project rules, git status, and the user prompt below.',
    'Wait for its JSON verdict `{"open":[...],"quality":0-100,"impact":0-100,"suggestion":"..."}`:',
    '- If `open` is empty (`[]`), start your response with a single short line `Kalite <quality> · Etki <impact>` and immediately carry out the user request.',
    `- If \`open\` is non-empty, do NOT run other tools yet; call \`ask_question\` showing \`Kalite <quality> · Etki <impact> (tahmin)\`, the open points${isLongPrompt ? ' (omit the suggestion because the prompt is long)' : ', and the suggestion (noting `[ ]` items are guesses if present)'} with options to apply the suggestion or original prompt.`,
    `If the user proceeds with any [square bracket] guess intact: ${GUESS_NOTE}`,
    `User prompt:\n${originalPrompt}`,
  ].join('\n\n')
}

export async function handlePreInvocation(payload, env = process.env) {
  if (env?.PROMPT_KONTROL_INTERNAL === '1') return {}
  if (!payload || typeof payload !== 'object') return {}
  if (typeof payload.invocationNum === 'number' && payload.invocationNum !== 0) return {}
  if (isControlOff(env)) return {}

  const rawInput = typeof payload.lastUserInput === 'string' ? payload.lastUserInput : ''
  const trimmed = rawInput.trim()
  if (!trimmed || trimmed.startsWith('/')) return {}

  const { text, bypass } = stripBypass(rawInput)
  if (bypass) {
    return hiddenInstruction(
      `[prompt-kontrol] The user ended their prompt with \`!!\` to skip prompt checking. Ignore the trailing \`!!\` marker and execute this prompt directly:\n${text}`,
    )
  }

  const turnState = readTurnState(payload.artifactDirectoryPath, payload.conversationId)
  if (turnState.lastAskedText === trimmed) {
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, { lastAskedText: null })
    return {}
  }

  const context = await collectContext({
    transcriptPath: payload.transcriptPath,
    cwd: payload.cwd,
    workspacePaths: payload.workspacePaths,
  })

  const result = await reviewWithProviders({ context, prompt: text, env })

  if (result.status === 'no_cli') {
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, { lastAskedText: trimmed })
    return hiddenInstruction(buildSubagentFallbackInstruction(text, isLong(text)))
  }

  if (result.status === 'failed') {
    return userBadge('Prompt kontrol edilemedi, olduğu gibi gitti')
  }

  const { verdict } = result
  if (verdict.open.length === 0) {
    return userBadge(`Kalite ${verdict.quality} · Etki ${verdict.impact}`)
  }

  writeTurnState(payload.artifactDirectoryPath, payload.conversationId, { lastAskedText: trimmed })
  const suggestion = isLong(text) ? '' : verdict.suggestion
  return hiddenInstruction(buildAskInstruction(verdict, suggestion, text))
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

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isMain) {
  await main()
}

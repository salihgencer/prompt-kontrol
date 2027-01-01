#!/usr/bin/env node
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { answerToQuestion, parseTranscript, typedText } from './lib/context.mjs'
import { updateReviewOutcome } from './lib/db.mjs'
import { hasScore, isLabel, plainWord } from './lib/messages.mjs'
import { hashText, readTurnState, writeTurnState } from './lib/state.mjs'

function inferOutcomeFromUserReply(replyText) {
  const normalized = plainWord(replyText)
  if (!normalized) return null
  // Whole labels: "öneriyi uygulama, …" is an answer of the person's own.
  if (isLabel(normalized, 'applySuggestion')) return 'accepted'
  if (isLabel(normalized, 'applyMine') || normalized === 'benimkini gönder') return 'original'
  if (isLabel(normalized, 'rewriteMine')) return 'skipped'
  if (normalized.includes('vazgeç') || normalized.includes('düzenleyip yeniden')) return 'skipped'
  return 'custom'
}

export async function handleStop(payload, env = process.env) {
  if (env?.PROMPT_KONTROL_INTERNAL === '1') return {}
  if (!payload || typeof payload !== 'object') return {}

  const turnState = readTurnState(payload.artifactDirectoryPath, payload.conversationId)
  const reviewId = turnState.lastReviewId
  // With the history off there is no record, but the answer still counts below.
  const hasRecord = Number.isInteger(reviewId) && reviewId > 0
  if (!hasRecord && turnState.lastReviewStatus !== 'open') return {}

  // Clear immediately so subsequent Stop events never overwrite this review.
  writeTurnState(payload.artifactDirectoryPath, payload.conversationId, {
    lastReviewId: null,
    lastReviewStatus: null,
    lastReviewHash: null,
  })

  if (!payload.transcriptPath) return {}

  let raw = ''
  let rows = []
  try {
    raw = await fsp.readFile(payload.transcriptPath, 'utf8')
    rows = parseTranscript(raw)
  } catch {
    return {}
  }

  if (rows.length === 0) return {}

  const tail = rows.slice(-12)
  const lastAssistant = [...tail].reverse().find(r => r.role === 'assistant')
  const assistantReply = lastAssistant?.text?.trim() || undefined

  let outcome
  let userResponse

  if (turnState.lastReviewStatus === 'open') {
    const typedUsers = tail
      .filter(r => r.role === 'user')
      .map(r => typedText(r.text))
      .filter(Boolean)
    let followUpUser
    if (turnState.lastReviewHash) {
      let anchorIdx = -1
      for (let i = typedUsers.length - 1; i >= 0; i--) {
        if (hashText(typedUsers[i]) === turnState.lastReviewHash) {
          anchorIdx = i
          break
        }
      }
      if (anchorIdx !== -1 && anchorIdx < typedUsers.length - 1) {
        followUpUser = typedUsers[typedUsers.length - 1]
      }
    }

    const answer = answerToQuestion(raw, hasScore)
    if (answer === '') {
      outcome = 'skipped'
    } else if (answer ?? followUpUser) {
      userResponse = answer ?? followUpUser
      outcome = inferOutcomeFromUserReply(userResponse) ?? 'custom'
    } else if (assistantReply) {
      outcome = 'completed'
    }
  }

  // Settled: the same words later are a new prompt. Only a question the person
  // turned down lets them send those words again unasked.
  if (['accepted', 'original', 'custom'].includes(outcome)) {
    writeTurnState(payload.artifactDirectoryPath, payload.conversationId, { lastAskedHash: null })
  }

  if (hasRecord && (outcome || userResponse || assistantReply)) {
    await updateReviewOutcome(reviewId, { outcome, userResponse, assistantReply }, env)
  }

  return {}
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
    const output = await handleStop(payload, process.env)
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

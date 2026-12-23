import type { EngineInterface, PromptSubmitInput, Register } from 'claude-code'

import { collectContext } from './context'
import { review, withLimit } from './reviewer'
import { guesses, isLong, stripBypass } from './rules'
import type { Verdict } from './rules'

const SEND_SUGGESTION = 'Öneriyi gönder'
const EDIT_SUGGESTION = 'Öneriyi satıra al'
const SEND_MINE = 'Benimkini gönder'
const EDIT_MINE = 'Düzenleyeyim'

/** Read by Claude beside the prompt, so a guess is not taken for the person's word. */
const GUESS_NOTE =
  'Text in [square brackets] in this prompt was guessed by a prompt checker; the user saw it and left it in. Treat it as an assumption: if the project contradicts it, go by what you find and tell the user.'

const TIME_LIMIT_MS = 10_000
const SWAP_TRIES = 40
const SWAP_WAIT_MS = 50

/** Null when there is nothing to ask: switched off, clear, or failed. */
async function check($: EngineInterface, text: string): Promise<Verdict | null> {
  let verdict: Verdict | null
  try {
    if ((await $.store.get('off')) === true) return null
    $.ui.status('Prompt kontrol ediliyor…')
    verdict = await withLimit($, TIME_LIMIT_MS, async signal =>
      review($, await collectContext($), text, signal),
    )
  } catch {
    verdict = null
  }
  $.ui.status(undefined)

  if (verdict === null) {
    $.ui.toast('Prompt kontrol edilemedi, olduğu gibi gitti')
    return null
  }
  if (verdict.open.length === 0) {
    $.ui.toast(`Kalite ${verdict.quality} · Etki ${verdict.impact}`)
    return null
  }

  return verdict
}

/** The label picked, free text, or null when the person dismissed the dialog. */
async function ask($: EngineInterface, verdict: Verdict, suggestion: string): Promise<string | null> {
  const hasGuess = guesses(suggestion).length > 0
  const options =
    suggestion === ''
      ? [SEND_MINE, EDIT_MINE]
      : hasGuess
        ? [EDIT_SUGGESTION, SEND_SUGGESTION, SEND_MINE]
        : [SEND_SUGGESTION, EDIT_SUGGESTION, SEND_MINE]
  const question = [
    `Kalite ${verdict.quality} · Etki ${verdict.impact} (tahmin)`,
    `Açık kalan:\n${verdict.open.map(one => `- ${one}`).join('\n')}`,
    ...(suggestion === '' ? [] : [`Öneri${hasGuess ? ' ([ ] içindekiler tahmin)' : ''}:\n${suggestion}`]),
    'Ne yapalım?',
  ].join('\n\n')

  try {
    return await $.ui.ask(question, { header: 'Prompt', options })
  } catch (error) {
    // Only a session without the dialog sends unasked; any other rejection is
    // taken as Esc, since sending what the person held back cannot be undone.
    return /no tool named/.test(String(error)) ? SEND_MINE : null
  }
}

/**
 * Swaps the dropped prompt for the suggestion. The engine puts a dropped prompt
 * back in the box once the hook has answered, so this waits for it to stand there.
 */
function swapInBox($: EngineInterface, prompt: string, suggestion: string, tries = SWAP_TRIES): void {
  $.clock.after(SWAP_WAIT_MS, async () => {
    const box = await $.prompt.read()
    if (box.text.includes(prompt)) {
      const { isFilled } = await $.prompt.fill({ text: box.text.replace(prompt, () => suggestion) })
      if (isFilled) return
    }
    if (tries > 1) swapInBox($, prompt, suggestion, tries - 1)
    else $.ui.log(`Öneri satıra konamadı:\n${suggestion}`)
  })
}

/** The prompt with `text`, and the note when a guess of the suggestion is still in it. */
function withNote(e: PromptSubmitInput, text: string, suggestion: string): PromptSubmitInput {
  return guesses(suggestion).some(one => text.includes(one))
    ? { ...e, text, context: [...(e.context ?? []), GUESS_NOTE] }
    : { ...e, text }
}

export const register: Register = on => {
  /** The suggestion now in the box: the next prompt is its edit, not checked again. */
  let editing: string | null = null
  /** What went back to the box on Esc: sent again unchanged, it goes through. */
  let returned: string | null = null

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'prompt-kontrol',
      description: 'Göndermeden önceki prompt kontrolünü açar veya kapatır',
    })

    return next(e)
  })

  on('command.run', { command: 'prompt-kontrol' }, async $ => {
    const isOff = (await $.store.get('off')) === true
    await $.store.set('off', !isOff)

    return { text: isOff ? 'Prompt kontrolü açıldı.' : 'Prompt kontrolü kapatıldı.' }
  })

  on('prompt.submit', async ($, e, next) => {
    const isTypedPrompt =
      e.origin.kind === 'composer' &&
      e.command === undefined &&
      e.turnId === undefined &&
      // The reviewer does not see images, so "fix this" would always look vague.
      (e.attachments ?? []).length === 0
    if (!isTypedPrompt) return next(e)

    const edited = editing
    const wasReturned = returned === e.text
    editing = null
    returned = null

    const { text, bypass } = stripBypass(e.text)
    if (bypass) return next({ ...e, text })
    if (edited !== null) return next(withNote(e, e.text, edited))
    if (wasReturned) return next(e)

    const verdict = await check($, text)
    if (verdict === null) return next(e)

    const suggestion = isLong(text) ? '' : verdict.suggestion
    const answer = await ask($, verdict, suggestion)

    if (answer === SEND_MINE) return next(e)
    if (answer === SEND_SUGGESTION) return next(withNote(e, suggestion, suggestion))
    if (answer === EDIT_SUGGESTION) {
      editing = suggestion
      swapInBox($, e.text, suggestion)
      return { drop: 'Öneri satırda, düzenleyip gönderebilirsin.' }
    }
    if (answer === null || answer === EDIT_MINE) {
      returned = e.text
      return { drop: 'Gönderilmedi, metnin satırda.' }
    }

    return next({ ...e, text: `${text}\n\n${answer}` })
  })
}

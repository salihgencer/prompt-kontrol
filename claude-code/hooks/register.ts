import type { EngineInterface, PromptSubmitInput, Register } from 'claude-code'

import { collectContext } from './context'
import { review, withLimit } from './reviewer'
import { guesses, isLong, isTimeable, mayHarm, stripBypass } from './rules'
import type { Verdict } from './rules'
import { ADD_DETAIL, askTimed, registerTimed, runWaitCommand, waitSeconds } from './timed'
import { inEnglish, runTranslateCommand, translate } from './translate'

const SEND_SUGGESTION = 'Öneriyi gönder'
const EDIT_SUGGESTION = 'Öneriyi satıra al'
const SEND_MINE = 'Benimkini gönder'
const EDIT_MINE = 'Düzenleyeyim'

/** Read by Claude beside the prompt, so a guess is not taken for the person's word. */
const GUESS_NOTE =
  'Text in [square brackets] in this prompt was guessed by a prompt checker; the user saw it and left it in. Treat it as an assumption: if the project contradicts it, go by what you find and tell the user.'

/** In its place when the time ran out: nobody saw the guesses, let alone agreed. */
const TIME_UP_NOTE =
  'A prompt checker rewrote this prompt and sent it because the user did not answer in time. The user has not confirmed it: treat text in [square brackets] as a guess, go by what you find in the project, and take nothing here as approval for a step that cannot be undone.'

const TIME_LIMIT_MS = 10_000
const BOX_TRIES = 20
/** Tries spent waiting for the dropped prompt to come back to the box. */
const BACK_TRIES = 10
const BOX_WAIT_MS = 50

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

function optionsFor(suggestion: string): string[] {
  if (suggestion === '') return [SEND_MINE, EDIT_MINE]

  return guesses(suggestion).length > 0
    ? [EDIT_SUGGESTION, SEND_SUGGESTION, SEND_MINE]
    : [SEND_SUGGESTION, EDIT_SUGGESTION, SEND_MINE]
}

/** The label picked, free text, or null when the person dismissed the dialog. */
async function ask($: EngineInterface, verdict: Verdict, suggestion: string): Promise<string | null> {
  const hasGuess = guesses(suggestion).length > 0
  const options = optionsFor(suggestion)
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
 * Leaves `wanted` in the box in place of the dropped prompt; resolves whether it
 * is there. The terminal puts a dropped prompt back once the hook has answered,
 * so this waits for it. The desktop app may never do so: then `wanted` goes in
 * after whatever the box holds, so nothing typed meanwhile is lost.
 */
async function putInBox($: EngineInterface, prompt: string, wanted: string): Promise<boolean> {
  for (let tried = 1; tried <= BOX_TRIES; tried++) {
    await $.clock.sleep(BOX_WAIT_MS)
    const { text } = await $.prompt.read()
    const isBack = text.includes(prompt)
    if (isBack && wanted === prompt) return true
    if (!isBack && tried < BACK_TRIES) continue

    const { isFilled, refusal } = await $.prompt.fill(
      isBack
        ? { text: text.replace(prompt, () => wanted) }
        : { text: text === '' ? wanted : `\n${wanted}`, mode: 'append' },
    )
    if (isFilled) return true
    // No box, or the text may have landed unseen: another fill could double it.
    // Any other refusal kept the text out, an open dialog say, and may pass.
    if (refusal === 'no_composer' || refusal === 'unanswered') return false
  }

  return false
}

/** The prompt with `text`, and the note when a guess of the suggestion is still in it. */
function withNote(e: PromptSubmitInput, text: string, suggestion: string): PromptSubmitInput {
  return guesses(suggestion).some(one => text.includes(one))
    ? { ...e, text, context: [...(e.context ?? []), GUESS_NOTE] }
    : { ...e, text }
}

export const register: Register = on => {
  registerTimed(on)

  /** The suggestion now in the box: the next prompt is its edit, not checked again. */
  let editing: string | null = null
  /** What went back to the box on Esc: sent again unchanged, it goes through. */
  let returned: string | null = null

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'prompt-kontrol',
      description: 'Göndermeden önceki prompt kontrolünü açar veya kapatır',
      argumentHint: '[süre 30|çeviri aç]',
    })

    return next(e)
  })

  on('command.run', { command: 'prompt-kontrol' }, async ($, e) => {
    if (e.args.trim() !== '') {
      return { text: (await runTranslateCommand($, e.args)) ?? (await runWaitCommand($, e.args)) }
    }

    const isOff = (await $.store.get('off')) === true
    await $.store.set('off', !isOff)

    return { text: isOff ? 'Prompt kontrolü açıldı.' : 'Prompt kontrolü kapatıldı.' }
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind !== 'composer' || e.command !== undefined) return next(e)

    const edited = editing
    const wasReturned = returned === e.text
    editing = null
    returned = null

    // The reviewer does not see images, so "fix this" would always look vague.
    const isChecked = e.turnId === undefined && (e.attachments ?? []).length === 0
    if (!isChecked) return next(edited === null ? e : withNote(e, e.text, edited))

    const { text, bypass } = stripBypass(e.text)
    if (bypass) return next({ ...e, text })
    if (edited !== null) return next(await inEnglish($, withNote(e, e.text, edited)))
    if (wasReturned) return next(await inEnglish($, e))

    // Beside the check, since most prompts are clear and then go at once.
    const mine = translate($, e.text)
    const verdict = await check($, text)
    if (verdict === null) return next(await inEnglish($, e, mine))

    const suggestion = isLong(text) ? '' : verdict.suggestion
    const isTimed = !verdict.risky && isTimeable(verdict.language) && !mayHarm(text) && suggestion !== ''
    const seconds = isTimed ? await waitSeconds($) : 0
    const timed =
      seconds === 0
        ? null
        : await askTimed(
            $,
            {
              score: `Kalite ${verdict.quality} · Etki ${verdict.impact} (tahmin)`,
              open: verdict.open,
              suggestion,
              hasGuess: guesses(suggestion).length > 0,
              options: [...optionsFor(suggestion), ADD_DETAIL],
            },
            seconds,
          )
    if (timed?.kind === 'time-up') {
      $.ui.log(`${seconds} saniye cevap gelmediği için öneri gönderildi. Senin yazdığın: ${e.text}`)
      return next(await inEnglish($, { ...e, text: suggestion, context: [...(e.context ?? []), TIME_UP_NOTE] }))
    }

    const isAsked = timed !== null && !(timed.kind === 'picked' && timed.label === ADD_DETAIL)
    const answer = !isAsked
      ? await ask($, verdict, suggestion)
      : timed.kind === 'picked'
        ? timed.label
        : null

    if (answer === SEND_MINE) return next(await inEnglish($, e, mine))
    if (answer === SEND_SUGGESTION) return next(await inEnglish($, withNote(e, suggestion, suggestion)))
    if (answer === EDIT_SUGGESTION) {
      $.clock.after(0, async () => {
        if (await putInBox($, e.text, suggestion)) editing = suggestion
        else $.ui.log(`Öneri satıra konamadı, buradan kopyalayabilirsin:\n${suggestion}`)
      })
      return { drop: 'Gönderilmedi, öneri satıra geliyor.' }
    }
    if (answer === null || answer === EDIT_MINE) {
      returned = e.text
      $.clock.after(0, async () => {
        if (await putInBox($, e.text, e.text)) return
        $.ui.log(`Metnin satıra konamadı, buradan kopyalayabilirsin:\n${e.text}`)
      })
      return { drop: 'Gönderilmedi, metnin satıra dönüyor.' }
    }

    return next(await inEnglish($, { ...e, text: `${text}\n\n${answer}` }))
  })
}

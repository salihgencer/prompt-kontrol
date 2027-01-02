import type { EngineInterface, PromptSubmitInput, Register } from 'claude-code'

import { collectContext } from './context'
import { MESSAGES, commandWords, language, messages, runLanguageCommand } from './messages'
import type { Messages } from './messages'
import { review, withLimit } from './reviewer'
import { guesses, isEditOf, isLong, mayGoUnattended, stripBypass } from './rules'
import type { Verdict } from './rules'
import { askTimed, registerTimed, runWaitCommand, waitSeconds } from './timed'
import { inEnglish, runTranslateCommand, translate } from './translate'

/** Read by Claude beside the prompt, so a guess is not taken for the person's word. */
const GUESS_NOTE =
  'Text in [square brackets] in this prompt was guessed by a prompt checker; the user saw it and left it in. Treat it as an assumption: if the project contradicts it, go by what you find and tell the user.'

/** In its place when the time ran out: nobody saw the guesses, let alone agreed. */
const TIME_UP_NOTE = (written: string) =>
  `A prompt checker rewrote this prompt and sent it because the user did not answer in time. The user has not confirmed it: treat text in [square brackets] as a guess, go by what you find in the project, and take nothing here as approval for a step that cannot be undone. The user's own words are below; where the two differ, they count.\n\nWritten by the user:\n${written}`

const TIME_LIMIT_MS = 10_000
const BOX_TRIES = 20
/** Tries spent waiting for the dropped prompt to come back to the box. */
const BACK_TRIES = 10
const BOX_WAIT_MS = 50

async function isOff($: EngineInterface): Promise<boolean> {
  return (await $.store.get('off')) === true
}

/** Answers `/prompt-kontrol` with `aç`, `kapat`, `durum` or nothing after it; null for any other word. */
async function runSwitchCommand($: EngineInterface, args: string): Promise<string | null> {
  const match = /^(?:|(aç|ac|on)|(kapat|off)|(durum|status))$/.exec(commandWords(args))
  if (match === null) return null

  const m = await messages($)
  if (match[3] !== undefined) {
    const settings = [runWaitCommand($, 'timer'), runTranslateCommand($, 'translate'), runLanguageCommand($, 'language')]
    return [m.status(await isOff($)), ...(await Promise.all(settings))].join('\n')
  }
  const wanted = match[1] !== undefined ? false : match[2] !== undefined || !(await isOff($))
  await $.store.set('off', wanted)

  return wanted ? m.turnedOff : m.turnedOn
}

/** Says why a prompt went unchecked, which the person may not have meant. */
async function tellSkipped($: EngineInterface, reason: 'skippedMark' | 'skippedAttachment'): Promise<void> {
  try {
    if (!(await isOff($))) $.ui.toast((await messages($))[reason])
  } catch {
    // The prompt goes out all the same.
  }
}

/** Null when there is nothing to ask: switched off, clear, or failed. */
async function check($: EngineInterface, m: Messages, text: string): Promise<Verdict | null> {
  let verdict: Verdict | null
  try {
    if (await isOff($)) return null
    $.ui.status(m.checking)
    verdict = await withLimit($, TIME_LIMIT_MS, async signal =>
      review($, await collectContext($), text, signal),
    )
  } catch {
    verdict = null
  }
  $.ui.status(undefined)

  if (verdict === null) {
    $.ui.toast(m.checkFailed)
    return null
  }
  if (verdict.open.length === 0) {
    $.ui.toast(m.score(verdict.quality, verdict.impact))
    return null
  }

  return verdict
}

function optionsFor(m: Messages, suggestion: string): string[] {
  if (suggestion === '') return [m.sendMine, m.editMine]

  return guesses(suggestion).length > 0
    ? [m.editSuggestion, m.sendSuggestion, m.sendMine]
    : [m.sendSuggestion, m.editSuggestion, m.sendMine]
}

/** The label picked, free text, or null when the person dismissed the dialog. */
async function ask(
  $: EngineInterface,
  m: Messages,
  verdict: Verdict,
  suggestion: string,
): Promise<string | null> {
  const options = optionsFor(m, suggestion)
  const question = [
    `${m.score(verdict.quality, verdict.impact)} ${m.estimate}`,
    `${m.stillOpen}:\n${verdict.open.map(one => `- ${one}`).join('\n')}`,
    ...(suggestion === '' ? [] : [`${m.suggestion(guesses(suggestion).length > 0)}:\n${suggestion}`]),
    m.whatNow,
  ].join('\n\n')

  try {
    return await $.ui.ask(question, { header: 'Prompt', options })
  } catch (error) {
    // Only a session without the dialog sends unasked; any other rejection is
    // taken as Esc, since sending what the person held back cannot be undone.
    return /no tool named/.test(String(error)) ? m.sendMine : null
  }
}

/** A paste as the hook gets it; its id is new at every Enter. */
const PASTE = /<pasted_content( id="[^"]*")?>[\s\S]*?<\/pasted_content\1>/g

function withoutPasteIds(text: string): string {
  return text.replace(PASTE, (paste, id?: string) => (id === undefined ? paste : paste.replaceAll(id, '')))
}

/** Whether the box holds the prompt: the terminal shows a long paste as `[Pasted text #1 +11 lines]`. */
function isBackIn(box: string, prompt: string): boolean {
  if (box.includes(prompt)) return true
  const typed = prompt.replace(PASTE, '\0').split('\0')
  const literal = typed.map(part => part.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))

  return typed.length > 1 && new RegExp(literal.join('\\s*\\[Pasted text #\\d+[^\\]\\n]*\\]\\s*')).test(box)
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
    const isBack = isBackIn(text, prompt)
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

  /** The suggestion now in the box: the next prompt is not checked again when it is an edit of it. */
  let editing: string | null = null
  /** What went back to the box on Esc: sent again unchanged, it goes through. */
  let returned: string | null = null

  on('session.start', async ($, e, next) => {
    const m = await messages($)
    await $.command.register({
      name: 'prompt-kontrol',
      description: m.commandDescription,
      argumentHint: m.commandHint,
    })

    return next(e)
  })

  on('command.run', { command: 'prompt-kontrol' }, async ($, e) => {
    const text =
      (await runSwitchCommand($, e.args)) ??
      (await runLanguageCommand($, e.args)) ??
      (await runTranslateCommand($, e.args)) ??
      (await runWaitCommand($, e.args))

    return { text }
  })

  // `/clear` too: what was settled there is not settled in the next conversation.
  on('session.end', ($, e, next) => {
    editing = null
    returned = null

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    if (e.origin.kind !== 'composer' || e.command !== undefined) return next(e)

    const edited = editing
    const wasReturned = returned === withoutPasteIds(e.text)
    editing = null
    returned = null

    const own = edited === null ? e : withNote(e, e.text, edited)
    if (e.turnId !== undefined) return next(own)
    // The reviewer does not see images, so "fix this" would always look vague.
    if ((e.attachments ?? []).length > 0) {
      await tellSkipped($, 'skippedAttachment')
      return next(own)
    }

    const { text, bypass } = stripBypass(e.text)
    if (bypass) {
      await tellSkipped($, 'skippedMark')
      return next({ ...own, text })
    }
    if (wasReturned || (edited !== null && isEditOf(edited, text))) return next(await inEnglish($, own))

    // Beside the check, since most prompts are clear and then go at once.
    const mine = translate($, e.text)
    const spoken = await language($)
    const m = MESSAGES[spoken]
    const verdict = await check($, m, text)
    if (verdict === null) return next(await inEnglish($, own, mine))

    const suggestion = isLong(text) ? '' : verdict.suggestion
    const seconds = suggestion !== '' && mayGoUnattended(text, verdict) ? await waitSeconds($) : 0
    const timed =
      seconds === 0
        ? null
        : await askTimed(
            $,
            {
              language: spoken,
              score: `${m.score(verdict.quality, verdict.impact)} ${m.estimate}`,
              open: verdict.open,
              suggestion,
              hasGuess: guesses(suggestion).length > 0,
              options: [...optionsFor(m, suggestion), m.addDetail],
            },
            seconds,
            // Another plugin may refuse the pane, which rejects: the dialog asks then.
          ).catch(() => null)
    if (timed?.kind === 'time-up') {
      $.ui.log(m.timeUp(seconds, e.text))
      return next(await inEnglish($, { ...e, text: suggestion, context: [...(e.context ?? []), TIME_UP_NOTE(e.text)] }))
    }

    const isAsked = timed !== null && !(timed.kind === 'picked' && timed.label === m.addDetail)
    const answer = !isAsked
      ? await ask($, m, verdict, suggestion)
      : timed.kind === 'picked'
        ? timed.label
        : null

    if (answer === m.sendMine) return next(await inEnglish($, own, mine))
    if (answer === m.sendSuggestion) return next(await inEnglish($, withNote(e, suggestion, suggestion)))
    if (answer === m.editSuggestion) {
      $.clock.after(0, async () => {
        if (await putInBox($, e.text, suggestion)) editing = suggestion
        else $.ui.log(m.suggestionNotPlaced(suggestion))
      })
      return { drop: m.droppedForSuggestion }
    }
    if (answer === null || answer === m.editMine) {
      returned = withoutPasteIds(e.text)
      $.clock.after(0, async () => {
        if (await putInBox($, e.text, e.text)) return
        $.ui.log(m.mineNotPlaced(e.text))
      })
      return { drop: m.droppedForMine }
    }

    return next(await inEnglish($, { ...own, text: `${text}\n\n${answer}` }))
  })
}

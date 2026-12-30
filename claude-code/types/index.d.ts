export type FirstRequest = { sessionId: string; text: string }

/** What the timed pane shows; `left` is the seconds to go, null once stopped. */
export type TimedQuestion = {
  score: string
  open: string[]
  suggestion: string
  hasGuess: boolean
  options: string[]
  left: number | null
}

declare module 'claude-code' {
  interface PluginState {
    'prompt-kontrol': { first: FirstRequest | null; question: Shaped<TimedQuestion | null> }
  }
}

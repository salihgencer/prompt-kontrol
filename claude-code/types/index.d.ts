export type FirstRequest = { sessionId: string; text: string }

declare module 'claude-code' {
  interface PluginState {
    'prompt-kontrol': { first: FirstRequest | null }
  }
}

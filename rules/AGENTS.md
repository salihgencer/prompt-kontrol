# Prompt Kontrol Protocol

When a `[prompt-kontrol]` system message is injected at the start of a turn, follow it strictly before doing any other work:

1. **Open decisions found (ask required):** Call `ask_question` immediately (before calling any file, shell, or search tool) with the exact question text and options provided in the `[prompt-kontrol]` message. Wait for the user's answer, then act accordingly:
   - If the user accepts a suggestion that still contains `[square brackets]` guesses, treat bracketed text as an assumption: if the project contradicts it, go by what you find and tell the user.
   - If the user enters custom text, treat it as additional detail appended to their original prompt.
   - If the user skips or cancels, make no changes and wait for their revised prompt.
2. **Approved or auto-applied suggestion (do NOT ask):** When the `[prompt-kontrol]` message says the user already approved the suggestion or a timeout auto-applied it, do NOT call `ask_question` for prompt-kontrol; execute the provided improved prompt directly, honoring the bracketed assumption note if `[square brackets]` guesses are present.
3. **Subagent fallback requested:** Invoke the `prompt-kontrol-reviewer` subagent once with the conversation summary, active project rules, git status, and user prompt. If its JSON verdict has `open: []`, prepend a single line `Kalite <quality> · Etki <impact>` and execute the user's request; if `open` is non-empty, call `ask_question` before taking any other action.
4. **Bypass (`!!`):** Ignore the trailing `!!` marker and execute the cleaned prompt directly without asking.

# prompt-kontrol

[Türkçe](README.tr.md)

A plugin that checks the prompt you write to Claude Code or [Antigravity](#antigravity) against the conversation so far. When a decision is still open, it shows a quality and impact score, what is missing and a better version, and leaves the choice to you. When everything is clear, the prompt goes out in a few seconds and the score shows briefly.

Text in `[square brackets]` in a suggestion is the reviewer's guess: change it if it is wrong, leave it if it is right.

When you describe a concept without naming it, the suggestion adds the technical term: "serve the files from the server nearest to the user `[CDN]`". When a check that the reviewer adds has an established name (such as regression test or smoke test), it writes that too. Terms are added only to prompts that get a suggestion anyway, and only when they affect the work; a clear prompt is never held back for a missing term.

Amounts of money such as prices, discounts, taxes and commissions are never guessed. If you did not give one, the suggestion tells the agent to show the current value and ask you for the new one; in Antigravity you are asked first even with auto-apply on.

The interface is in English and Turkish. You can write prompts in any language: questions and suggestions come in the language of your prompt.

## Install

This section is for Claude Code; for Antigravity see [below](#antigravity).

In Claude Code, type:

```
/plugin install prompt-kontrol --marketplace salihgencer/prompt-kontrol
```

Answer `y` to add the source, then pick the user scope. To install from a terminal:

```bash
claude plugin install prompt-kontrol --marketplace salihgencer/prompt-kontrol
```

You need a recent Claude Code (tried with 2.1.358 on macOS, not yet verified on Windows).

### Update

```bash
claude plugin marketplace update prompt-kontrol-yerel
claude plugin update prompt-kontrol@prompt-kontrol-yerel
```

Then type `/reload-plugins` in open sessions, or restart them. `claude plugin list` shows the installed version.

Claude Code does not update third-party sources by itself. To turn that on: `/plugin` → **Marketplaces** → `prompt-kontrol-yerel` → auto-update. While it is on, a new version that reaches `main` is installed without asking you ([details](https://code.claude.com/docs/en/plugins/loading.md#when-auto-update-runs)).

## Use

- **Edit the suggestion:** the text goes to the prompt box, you correct it and send it. It is not checked again, unless you type something else in its place, add risky work to it or start over with `/clear`.
- **Send the suggestion** / **Send mine:** goes out right away.
- **Esc:** nothing is sent, your text stays in the prompt box.
- End with `!!`: that prompt goes out unchecked, and a short notice says so.
- `/prompt-kontrol on`, `off`: turns the check on or off for all sessions; with nothing after it, `/prompt-kontrol` switches to the other. `status` shows all settings.
- `/prompt-kontrol timer 30`: if you do not answer for 30 seconds, the suggestion is sent by itself (5-600 seconds). `timer off` turns it off, `timer` shows the current setting. Off by default.
- `/prompt-kontrol translate on`: Claude gets your prompts in English (`translate off` turns it off). Off by default.
- `/prompt-kontrol language tr`: the language of the dialogs and answers (`tr`, `en`, `auto`). Without a choice, Claude Code's own language setting counts, then the system's; anything but Turkish gives English.
- The Turkish words work too: `süre 30`, `çeviri aç`, `dil en`.

While the timer is on, the question comes in a panel that counts down. Pressing a key, clicking "Stop the countdown" or typing in the prompt box stops the count, and it waits for your answer. The timer never runs for work that may delete, write to a database, touch a live system, push, pay or send mail, or that lacks an amount of money; if another dialog opens over the panel, the count stops too. The reviewer and a word list decide what is risky, and the list reads your prompt, the suggestion and the open points. Both can be wrong, so keep the timer off when you work on live systems. The list also stops for some harmless work; then your answer is simply awaited. The list knows English and Turkish; for a prompt in any other language the timer never runs. When the time runs out, Claude is told that you did not approve the suggestion and gets your own text beside it, which also shows in the chat. The timer exists only in Claude Code, not in Antigravity.

With translation on, the chat shows the English text that was sent, with the original right above it. Claude reads the original too: where the two differ it follows the original, and it answers in your language. Code, file paths, numbers and quoted text are not translated; if one gets lost, or the translation takes longer than 10 seconds, your prompt goes out as written. Prompts that are not checked, texts over 2000 characters and prompts ending in `!!` are not translated either. Each translation uses a little of your quota. In our small trial with 20 real Turkish prompts, translating did not make Claude understand them better: turn it on because you want to work in English, not for better results.

Not checked: `/` commands, prompts with an attachment such as an image (a short notice says so), and what you type while Claude is working. If no answer comes within 10 seconds, the prompt goes out as it is.

## Good to know

- This section is about Claude Code; where your data goes in Antigravity is described below.
- Sonnet does the checking, with the Claude account of your session. Each check uses a little of your quota.
- What the reviewer gets: your prompt, the first request and the latest messages of the conversation, your rules files, the branch name and the names of changed files. The contents of other files are not read, and nothing is sent to any other service.
- The impact score is an estimate, not a measurement.

### Rules files

The reviewer reads these files together when they are in the project root: `.prompt-kontrol.md`, `CLAUDE.md`, `.claude/CLAUDE.md`, `AGENTS.md` (in Antigravity also `GEMINI.md`). Links to files inside the project that stand alone on a line, such as `@docs/rules.md`, are followed one level deep. Files ending in `.local.md`, such as `CLAUDE.local.md`, are not read, since they may be personal; nor is a file that a symbolic link places outside the project folder.

The total limit is 16,000 characters; above it, short files are taken whole first and the middle of long ones is cut out. Put rules that must not be missed (such as "there is no test environment, orders charge real money") in a short `.prompt-kontrol.md`.

## Development

```bash
claude plugin test ./claude-code
claude plugin validate ./claude-code
claude --plugin-dir ./claude-code
```

To try the other language, start it with `LANG=tr_TR.UTF-8` or `LANG=en_US.UTF-8`. The texts are in `claude-code/hooks/messages.ts` (Claude Code) and `scripts/lib/messages.mjs` (Antigravity); a test fails when one language lacks a text.

When you release a version, raise `version` in `claude-code/.claude-plugin/plugin.json` and `.antigravity-plugin/plugin.json` together. If it stays the same, Claude Code users do not get the change.

The reviewer's instructions are in three places: `claude-code/hooks/reviewer.ts` (Claude Code), `scripts/lib/rules.mjs` and `agents/prompt-kontrol-reviewer.md` (Antigravity). Change a shared rule in all three. Change this page and `README.tr.md` together as well.

To uninstall: `claude plugin uninstall prompt-kontrol@prompt-kontrol-yerel`

## Antigravity

The same repository can be installed directly as a plugin in local and remote Antigravity environments (`.antigravity-plugin/plugin.json` + `hooks.json`). It needs no extra API key and no `npm install`; it works with the subscription you have.

### Install

```bash
agy plugin validate --strict .
agy plugin install .
```

To install from GitHub:

```bash
agy plugin install https://github.com/salihgencer/prompt-kontrol
```

It does not update by itself. To update, run the same command again; it replaces the old install. Restart Antigravity so that it picks up new commands.

### How it works

For each new message you write, the `PreInvocation` hook collects the context (`transcript`, [rules files](#rules-files), `git status`) and tries the installed CLIs in order (20 seconds in total). Turns that the agent starts itself when a background task ends, `/` commands, and messages with an image or a document are not checked; for the last, a short notice says so:

1. **`claude`** — `claude -p --model sonnet` (hooks, MCP and tools off, low effort)
2. **`agy`** — `agy --input-format stream-json --model gemini-4-neon-high` (Gemini Neon High from your Antigravity subscription; shell, files, web pages and MCP turned off by deny rules; web search and a few small tools stay open)
3. **`codex`** — `codex exec --ephemeral --skip-git-repo-check -s read-only -`
4. **When none is installed (such as Remote sessions):** the plugin's read-only `prompt-kontrol-reviewer` subagent (`model: flash`).

About the time: when another CLI is installed too, `claude` uses at most 13 seconds of the total. On the machine we tried, `agy` took 12 to 28 seconds, so it often does not fit. If `claude` is not installed and you see "The prompt could not be checked", set `PROMPT_KONTROL_PROVIDER=codex` if you have `codex`. If none makes it in time, the prompt goes out as it is; `/prompt-kontrol status` shows why.

- **Everything is clear:** only `Quality X · Impact Y` shows in the chat, and the main model gets no extra load.
- **A decision is open (default):** the agent is told to ask you before it starts: you see the score, the open points and the suggestion, and choose whether it applies the suggestion or your own prompt. The agent does the asking, so this is not a hard stop like the dialog in Claude Code.
- **Auto-apply (optional):** `/prompt-kontrol auto on` turns it on, `/prompt-kontrol auto off` turns it off, and your choice is kept. While it is on, suggestions are applied without asking and show as a short card in the chat. Open decisions that may delete, write to a database, touch a live system, push, pay or send mail are still asked. As with the timer in Claude Code, the reviewer and a word list judge the risk, both can be wrong, and a prompt that is in neither English nor Turkish is always asked. When no CLI is installed you are always asked too, since the plugin cannot check the subagent's answer. When an assumption in `[square brackets]` contradicts the code, the agent goes by what is in the repository and tells you briefly.
- **Long texts (over 2000 characters, or pasted content):** no suggestion is offered, so that no detail is lost; with auto-apply on, your original prompt is used and the open points go to the agent as guidance, unless the text names something risky: then you are asked.
- **Where your data goes:** your prompt, the first request and the latest messages of the conversation, the project rules, `git status` and hints from your history go to the provider of the CLI that is tried, in the order above (Anthropic, Google, OpenAI). To stay with one provider, set `PROMPT_KONTROL_PROVIDER`.
- **Shortcuts:** a prompt ending in `!!` goes unchecked, and a short notice says so; `/prompt-kontrol` (`status`, `on`, `off`, `auto`, `history`, `language`) manages all sessions. A word it does not know shows the usage and changes nothing.
- **Language:** `/prompt-kontrol language tr` (`en`, `auto`) picks the language of the question, the score and the report; without a choice, the system's language counts. The Turkish words work too: `durum`, `aç`, `kapat`, `oto`, `kayit`, `dil`, `rapor`, `ogren`, `temizle`.

### Local SQLite history

Every check (`!!` included) is stored only on your computer, in `~/.gemini/config/prompt-kontrol/history.sqlite`, with no dependencies (Node 22.13+ `node:sqlite`, file mode `0600`); nothing is written to your project. When the turn ends, a light `Stop` hook adds your choice and a short summary of the agent's answer to the same record.

`agy` also keeps every check it does among its own conversations, and the plugin can neither prevent nor delete that: `agy conversations list` shows them, `agy conversations clean` deletes them. `claude` and `codex` are called with session storage turned off.

Before anything is stored, recognized passwords and keys (`password: …`, `API_KEY=…`, `DB_PASS=…`, `ghp_…`, `npm_…`, an `Authorization` header, private keys) become `[hidden]`. After `password:` everything up to the end of the sentence goes, unless the password is in quotes. A password written as plain prose is not recognized. This masking is for the history only: it does not change what the reviewer gets, and does not touch old records.

- `/prompt-kontrol history off` (`history on`): stops storing new records; the check goes on. An error is still noted in `last-error.log`, then without any text.
- `/prompt-kontrol report [days]`: number of checks, average quality and impact with the trend, what was most often left open, a summary by project, and the latest records (in your own time zone).
- `/prompt-kontrol learn` (`learn list` / `learn clear`): stores questions that keep coming back and prompts you often send with `!!` in the `learnings` table; in later turns the reviewer gets them as a short `<history_hints>` block and adapts to your project and habits. Each project learns from its own records only, and its text is not sent while you work in another project. Patterns that versions before 0.9.4 learned for all projects still show as `global` in the list, but are no longer sent; `learn clear` deletes them with the rest.
- `/prompt-kontrol clear <days|all>`: deletes the history older than that many days, or all of it, with what was learned from it; deleted text is removed from the database file too.

### Optional environment variables

- `PROMPT_KONTROL_MODE`: fixes the mode (`ask` or `auto`), before the choice made with `/prompt-kontrol auto`.
- `PROMPT_KONTROL_LANG`: fixes the language (`tr` or `en`), before the choice made with `/prompt-kontrol language`.
- `PROMPT_KONTROL_PROVIDER`: uses one provider only (`claude`, `agy`, `codex`). With any other name nothing is sent to a provider, and a notice in the chat says so.
- `PROMPT_KONTROL_CLAUDE_MODEL`: replaces the default `sonnet` model (such as `claude-opus-5-6`).
- `PROMPT_KONTROL_AGY_MODEL`: replaces the default `gemini-4-neon-high` model.
- `PROMPT_KONTROL_CODEX_MODEL`: sets the model of the `codex` fallback.
- `PROMPT_KONTROL_TIMEOUT_MS`: the reviewer's total time in milliseconds (default `20000`). Do not go above 22000, since the hook is cut off at 25 seconds.
- `PROMPT_KONTROL_STATE_DIR`: the folder of the settings and `history.sqlite` (default `~/.gemini/config/prompt-kontrol`).

### Antigravity tests

```bash
node --no-warnings --test tests-antigravity/*.test.mjs
```

## License

[MIT](LICENSE)

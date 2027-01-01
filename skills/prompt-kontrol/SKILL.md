---
name: prompt-kontrol
description: >-
  Turns the check before a prompt is sent and its auto-apply mode on or off, sets
  its language, shows the active CLI chain, and reports on, learns from or clears
  the local SQLite history. Use when the user types /prompt-kontrol, with English
  or Turkish words after it (aç, kapat, oto, kayit, dil, durum, rapor, ogren, temizle).
---

# Managing Prompt Kontrol

Run `scripts/toggle.mjs` or `scripts/report.mjs` from the plugin root for what the user asked, and show its output as it is. It is already in the user's language: do not translate it. Turkish and English words do the same:

- Nothing after the command (`/prompt-kontrol`): `node --no-warnings scripts/toggle.mjs toggle`
- On (`on`, `aç`): `node --no-warnings scripts/toggle.mjs on`
- Off (`off`, `kapat`): `node --no-warnings scripts/toggle.mjs off`
- Auto-apply (`auto [on|off]`, `oto [aç|kapat]`): `node --no-warnings scripts/toggle.mjs auto [on|off]`. Turn this on only when the user asks for it.
- Local history (`history [on|off]`, `kayit [aç|kapat]`): `node --no-warnings scripts/toggle.mjs history [on|off]`
- Language (`language [tr|en|auto]`, `dil [tr|en|oto]`): `node --no-warnings scripts/toggle.mjs language [tr|en|auto]`
- Status, mode, CLI chain and number of records (`status`, `durum`): `node --no-warnings scripts/toggle.mjs status`
- Report (`report [days] [--project <path>]`, `rapor [gün] [--proje <yol>]`): `node --no-warnings scripts/report.mjs report [days] [--project <path>]`
- Learn repeated patterns (`learn [list|clear]`, `ogren [liste|temizle]`): `node --no-warnings scripts/report.mjs learn [list|clear|project|global]`
- Clear the history (`clear <days|all>`, `temizle <gün|hepsi>`): `node --no-warnings scripts/report.mjs clear <days|all>`
  - **Safety rule:** when the user typed only `clear` or `temizle`, never add `all` yourself. Run the command without a value and ask the user how much to delete.
- Any other word (`help`, `yardım`, `timer 30`): `node --no-warnings scripts/toggle.mjs help`. It shows the usage and changes nothing.

Note: the scripts are in the plugin's root folder (`<plugin-root>/scripts/`). When the working directory is another one, use the `scripts/` folder two levels above this skill file.

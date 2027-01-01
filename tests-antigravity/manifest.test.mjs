import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function readText(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8')
}

function parseFrontmatter(md) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md)
  assert.ok(match, 'YAML frontmatter bulunamadı')
  const map = {}
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (kv) map[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '')
  }
  return map
}

describe('Antigravity plugin manifest & components', () => {
  test('.antigravity-plugin/plugin.json geçerli ve gerekli alanları içerir', () => {
    const manifest = JSON.parse(readText('.antigravity-plugin/plugin.json'))
    assert.equal(manifest.name, 'prompt-kontrol')
    assert.ok(typeof manifest.version === 'string' && manifest.version.length > 0)
    assert.ok(typeof manifest.description === 'string' && manifest.description.length > 0)
  })

  test('hooks.json geçerli PreInvocation ve Stop hook tanımlarını içerir ve scriptler mevcuttur', () => {
    const hooks = JSON.parse(readText('hooks.json'))
    const entry = hooks['prompt-kontrol']
    assert.ok(entry && Array.isArray(entry.PreInvocation))
    const pre = entry.PreInvocation[0]
    assert.equal(pre.type, 'command')
    assert.equal(pre.command, 'node --no-warnings ./scripts/pre-invocation.mjs')
    assert.equal(pre.timeout, 25)
    assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'pre-invocation.mjs')))

    assert.ok(Array.isArray(entry.Stop))
    const stop = entry.Stop[0]
    assert.equal(stop.type, 'command')
    assert.equal(stop.command, 'node --no-warnings ./scripts/stop.mjs')
    assert.equal(stop.timeout, 5)
    assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'stop.mjs')))
  })

  test('agents/prompt-kontrol-reviewer.md doğru frontmatter ve JSON şeması içerir', () => {
    const body = readText('agents/prompt-kontrol-reviewer.md')
    const fm = parseFrontmatter(body)
    assert.equal(fm.name, 'prompt-kontrol-reviewer')
    assert.equal(fm.subagent, 'true')
    assert.equal(fm.mainAgent, 'false')
    assert.equal(fm.model, 'flash')
    assert.ok(body.includes('Reply in the language of the prompt with JSON only'))
  })

  test('teknik terim kuralı denetçi talimatının üç kopyasında da aynıdır', () => {
    const copies = ['scripts/lib/rules.mjs', 'claude-code/hooks/reviewer.ts', 'agents/prompt-kontrol-reviewer.md'].map(
      rel => [rel, readText(rel).replaceAll('`', '')],
    )
    const ruleOf = body => /^- When the developer half-describes .*$/m.exec(body)?.[0]
    const [, first] = copies[0]
    assert.match(ruleOf(first) ?? '', /When the check you add has such a name, use it too/)
    for (const [rel, body] of copies) {
      assert.equal(ruleOf(body), ruleOf(first), rel)
      // Terim eksik diye net bir mesaj durdurulmaz.
      assert.match(body, /A missing way to check the result or an unnamed technical term is never an open point/, rel)
    }
  })

  test('risk listesi ve dil alanı iki üründe de aynıdır', () => {
    const listsOf = rel => readText(rel).match(/^const HARM_\w+ = new RegExp\([\s\S]*?\n\)$/gm)
    const lists = listsOf('scripts/lib/risk.mjs')
    assert.equal(lists?.length, 2)
    assert.deepEqual(listsOf('claude-code/hooks/rules.ts'), lists)

    for (const rel of ['scripts/lib/rules.mjs', 'claude-code/hooks/reviewer.ts', 'agents/prompt-kontrol-reviewer.md']) {
      const body = readText(rel).replaceAll('`', '')
      assert.ok(body.includes('{"language":"xx","open":['), rel)
      assert.ok(body.includes('language = ISO 639-1 code of the language the prompt is written in.'), rel)
    }
  })

  test('para değeri uydurmama kuralı denetçi talimatının üç kopyasında da aynıdır', () => {
    const ruleOf = rel => /^- Never make up a price, .*$/m.exec(readText(rel).replaceAll('`', ''))?.[0]
    const first = ruleOf('scripts/lib/rules.mjs')
    assert.match(first ?? '', /not in brackets, not as a default, not relative to the current value/)
    for (const rel of ['claude-code/hooks/reviewer.ts', 'agents/prompt-kontrol-reviewer.md']) {
      assert.equal(ruleOf(rel), first, rel)
    }
    // Otomatik modda da sorulsun.
    for (const rel of ['scripts/lib/rules.mjs', 'claude-code/hooks/reviewer.ts', 'agents/prompt-kontrol-reviewer.md']) {
      assert.match(readText(rel), /or when an amount of money is still open; else false/, rel)
    }
  })

  test('skills/prompt-kontrol/SKILL.md doğru frontmatter ile toggle ve rapor komutlarını içerir', () => {
    const body = readText('skills/prompt-kontrol/SKILL.md')
    const fm = parseFrontmatter(body)
    assert.equal(fm.name, 'prompt-kontrol')
    assert.ok(typeof fm.description === 'string' && fm.description.length > 0)
    assert.ok(body.includes('toggle.mjs'))
    assert.ok(body.includes('report.mjs'))
    assert.ok(body.includes('rapor'))
    assert.ok(body.includes('ogren'))
    assert.ok(body.includes('temizle'))
  })

  test('rules/AGENTS.md ask_question ve prompt-kontrol-reviewer yönergelerini içerir', () => {
    const body = readText('rules/AGENTS.md')
    assert.ok(body.includes('ask_question'))
    assert.ok(body.includes('prompt-kontrol-reviewer'))
    assert.ok(body.includes('[prompt-kontrol]'))
  })

  test('Claude Code eklentisi Antigravity skill ve ajanını yüklemez', () => {
    const [entry] = JSON.parse(readText('.claude-plugin/marketplace.json')).plugins
    const claudePlugin = JSON.parse(readText(`${entry.source}/.claude-plugin/plugin.json`))
    assert.equal(claudePlugin.name, 'prompt-kontrol')
    const claudeHooks = JSON.parse(readText(`${entry.source}/hooks/hooks.json`))
    assert.deepEqual(claudeHooks, { modules: ['./register.ts'] })

    // Aynı adlı skill, /prompt-kontrol komutunun kaydını engeller.
    for (const dir of ['skills', 'agents', 'commands']) {
      assert.equal(fs.existsSync(path.join(ROOT, entry.source, dir)), false, dir)
    }
  })

  test('iki README aynı bölümleri ve aynı komut bloklarını içerir', () => {
    const shape = rel => {
      const body = readText(rel)
      return {
        levels: [...body.matchAll(/^#+(?= )/gm)].map(match => match[0]),
        blocks: [...body.matchAll(/```[\s\S]*?```/g)].map(match => match[0]),
        variables: [...new Set(body.match(/PROMPT_KONTROL_[A-Z_]+/g))].sort(),
      }
    }
    assert.deepEqual(shape('README.md'), shape('README.tr.md'))
  })

  test('iki eklentinin sürümü aynıdır', () => {
    const version = rel => JSON.parse(readText(rel)).version
    assert.equal(version('claude-code/.claude-plugin/plugin.json'), version('.antigravity-plugin/plugin.json'))
  })
})

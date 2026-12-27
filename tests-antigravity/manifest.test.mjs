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

  test('hooks.json geçerli PreInvocation hook tanımı içerir ve script mevcuttur', () => {
    const hooks = JSON.parse(readText('hooks.json'))
    const entry = hooks['prompt-kontrol']
    assert.ok(entry && Array.isArray(entry.PreInvocation))
    const handler = entry.PreInvocation[0]
    assert.equal(handler.type, 'command')
    assert.equal(handler.command, 'node ./scripts/pre-invocation.mjs')
    assert.equal(handler.timeout, 15)
    assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'pre-invocation.mjs')))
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

  test('skills/prompt-kontrol/SKILL.md doğru frontmatter ve toggle referansı içerir', () => {
    const body = readText('skills/prompt-kontrol/SKILL.md')
    const fm = parseFrontmatter(body)
    assert.equal(fm.name, 'prompt-kontrol')
    assert.ok(typeof fm.description === 'string' && fm.description.length > 0)
    assert.ok(body.includes('toggle.mjs'))
  })

  test('rules/AGENTS.md ask_question ve prompt-kontrol-reviewer yönergelerini içerir', () => {
    const body = readText('rules/AGENTS.md')
    assert.ok(body.includes('ask_question'))
    assert.ok(body.includes('prompt-kontrol-reviewer'))
    assert.ok(body.includes('[prompt-kontrol]'))
  })

  test('Claude Code dosyaları sağlam duruyor', () => {
    const claudePlugin = JSON.parse(readText('.claude-plugin/plugin.json'))
    assert.equal(claudePlugin.name, 'prompt-kontrol')
    const claudeHooks = JSON.parse(readText('hooks/hooks.json'))
    assert.deepEqual(claudeHooks, { modules: ['./register.ts'] })
  })
})

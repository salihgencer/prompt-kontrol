import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'

import {
  GUESS_NOTE,
  MAX_PROMPT,
  RULES,
  buildReviewPrompt,
  guesses,
  isLong,
  parseVerdict,
  stripBypass,
} from '../scripts/lib/rules.mjs'
import {
  isControlOff,
  readTurnState,
  resolveStateDir,
  setControlOff,
  writeTurnState,
} from '../scripts/lib/state.mjs'

describe('stripBypass', () => {
  test('sondaki !! silinir ve kontrol atlanır', () => {
    assert.deepEqual(stripBypass('hatayı düzelt !!'), { text: 'hatayı düzelt', bypass: true })
    assert.deepEqual(stripBypass('hatayı düzelt!!\n'), { text: 'hatayı düzelt', bypass: true })
  })

  test('tek ünlem ve ortadaki !! dokunulmadan kalır', () => {
    assert.deepEqual(stripBypass('hemen düzelt!'), { text: 'hemen düzelt!', bypass: false })
    assert.deepEqual(stripBypass('if (!!x) satırını sil'), {
      text: 'if (!!x) satırını sil',
      bypass: false,
    })
  })

  test('yalnızca !! yazılırsa olduğu gibi kalır', () => {
    assert.deepEqual(stripBypass('!!'), { text: '!!', bypass: false })
  })
})

describe('guesses', () => {
  test('parantez içindeki tahminleri bulur, bağlantı ve ek etiketini saymaz', () => {
    assert.deepEqual(guesses('Tamam, [A yolunu uygula]. [Testleri çalıştır.]'), [
      '[A yolunu uygula]',
      '[Testleri çalıştır.]',
    ])
    assert.deepEqual(guesses('[belge](https://ornek.com) dosyasını oku'), [])
    assert.deepEqual(guesses('[Image #1] ekranını düzelt'), [])
    assert.deepEqual(guesses('[Pasted text #1] içeriğini düzelt'), [])
    assert.deepEqual(guesses('items[0] ve map[key] erişimini düzelt'), [])
    assert.deepEqual(guesses('- [ ] ve - [x] kutularını koru'), [])
    assert.deepEqual(guesses('süre [20] saniye, plan [B], dil [TR]'), ['[20]', '[B]', '[TR]'])
    assert.deepEqual(guesses('- [ ] bir\n- [x] iki\n- [X] üç, a[0], dizi[i], [] ve [1](https://ornek.com)'), [])
    assert.deepEqual(guesses('Google girişine dokunma'), [])
  })
})

describe('isLong', () => {
  test('uzun metni ve yapıştırmayı ayırır', () => {
    assert.equal(isLong('a'.repeat(2000)), false)
    assert.equal(isLong('a'.repeat(2001)), true)
    assert.equal(isLong('bunu düzelt <pasted_content id="1">x</pasted_content>'), true)
  })
})

describe('parseVerdict', () => {
  const good = { language: 'tr', open: ['A mı, B mi?'], quality: 30, impact: 45, risky: false, suggestion: "A'yı uygula" }

  test('düz ve kod bloğu içindeki JSON okunur', () => {
    assert.deepEqual(parseVerdict(JSON.stringify(good)), good)
    assert.deepEqual(parseVerdict('```json\n' + JSON.stringify(good) + '\n```'), good)
  })

  test('puanlar 0-100 arasına çekilir, en çok 3 açık nokta alınır', () => {
    assert.deepEqual(
      parseVerdict(JSON.stringify({ ...good, quality: 140, impact: -3, open: ['1', '2', '3', '4'] })),
      { ...good, quality: 100, impact: 0, open: ['1', '2', '3'] },
    )
  })

  test('boş açık noktalar atılır', () => {
    assert.deepEqual(parseVerdict(JSON.stringify({ ...good, open: ['', '  '] }))?.open, [])
  })

  test('dil yoksa boş kalır, risk bilgisi yoksa riskli sayılır', () => {
    const { language, risky, ...rest } = good
    assert.deepEqual(parseVerdict(JSON.stringify(rest)), { ...rest, language: '', risky: true })
  })

  test('bozuk yanıt null döner', () => {
    assert.equal(parseVerdict('Üzgünüm'), null)
    assert.equal(parseVerdict('{"open":["A mı'), null)
    assert.equal(parseVerdict('{"quality":50}'), null)
    assert.equal(parseVerdict(''), null)
  })

  test('etrafında süslü parantezli log veya metin olsa da geçerli karar JSON nesnesini ayıklar', () => {
    const noisy =
      'debug {"event":"start"} info\n' +
      JSON.stringify(good) +
      '\nfooter {not valid json}'
    assert.deepEqual(parseVerdict(noisy), good)
  })
})

describe('review prompt & constants', () => {
  test('RULES, GUESS_NOTE ve buildReviewPrompt eksiksizdir', () => {
    assert.equal(MAX_PROMPT, 8000)
    assert.match(RULES, /Reply in the language of the prompt with JSON only/)
    assert.match(RULES, /minimal change/i)
    assert.match(RULES, /failing test/i)
    assert.match(GUESS_NOTE, /square brackets/)
    const built = buildReviewPrompt('<conversation>\nhi\n</conversation>', 'kısa prompt', t => t)
    assert.ok(built.includes(RULES))
    assert.ok(built.includes('<prompt>\nkısa prompt\n</prompt>'))
  })
})

describe('state', () => {
  test('varsayılan açık, toggle ile kapanıp açılır ve PLUGIN_DATA farkından etkilenmez', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-state-'))
    const pluginDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-pdata-'))
    try {
      const skillEnv = { PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: dir }
      const hookEnv = { PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: dir, PLUGIN_DATA: pluginDataDir }
      assert.equal(resolveStateDir(skillEnv), dir)
      assert.equal(resolveStateDir(hookEnv), dir)
      assert.equal(isControlOff(hookEnv), false)
      assert.equal(setControlOff(true, skillEnv), true)
      assert.equal(isControlOff(hookEnv), true)
      assert.equal(setControlOff(false, skillEnv), false)
      assert.equal(isControlOff(hookEnv), false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
      fs.rmSync(pluginDataDir, { recursive: true, force: true })
    }
  })

  test('bozuk state.json dosyası fail-open olarak açık (false) döner', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-corrupt-'))
    try {
      fs.writeFileSync(path.join(dir, 'state.json'), '{bozuk json', 'utf8')
      assert.equal(isControlOff({ PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: dir }), false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('turn state konuşma bazlı okunup yazılır, bozuk dosya hata fırlatmaz', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-turn-'))
    try {
      assert.deepEqual(readTurnState(dir, 'conv-1'), {})
      const file = path.join(dir, 'scratch', '.prompt-kontrol-turn.json')
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, JSON.stringify({ 'conv-1': { lastAskedText: 'eski', lastReviewPrompt: 'eski' } }))
      writeTurnState(dir, 'conv-1', { lastAskedHash: 'abc' })
      assert.deepEqual(readTurnState(dir, 'conv-1'), { lastAskedHash: 'abc' })
      assert.deepEqual(readTurnState(dir, 'conv-2'), {})

      fs.writeFileSync(path.join(dir, 'scratch', '.prompt-kontrol-turn.json'), 'not-json', 'utf8')
      assert.deepEqual(readTurnState(dir, 'conv-1'), {})
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

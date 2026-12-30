import { describe, expect, test } from 'claude-code/testing'

import {
  guesses,
  isLong,
  parseVerdict,
  stripBypass,
} from '../hooks/rules'

describe('stripBypass', () => {
  test('sondaki !! silinir ve kontrol atlanır', () => {
    expect(stripBypass('hatayı düzelt !!')).toEqual({ text: 'hatayı düzelt', bypass: true })
    expect(stripBypass('hatayı düzelt!!\n')).toEqual({ text: 'hatayı düzelt', bypass: true })
  })
  test('tek ünlem ve ortadaki !! dokunulmadan kalır', () => {
    expect(stripBypass('hemen düzelt!')).toEqual({ text: 'hemen düzelt!', bypass: false })
    expect(stripBypass('if (!!x) satırını sil')).toEqual({ text: 'if (!!x) satırını sil', bypass: false })
  })
  test('yalnızca !! yazılırsa olduğu gibi kalır', () => {
    expect(stripBypass('!!')).toEqual({ text: '!!', bypass: false })
  })
})

test('guesses parantez içindeki tahminleri bulur, bağlantı ve ek etiketini saymaz', () => {
  expect(guesses('Tamam, [A yolunu uygula]. [Testleri çalıştır.]')).toEqual([
    '[A yolunu uygula]',
    '[Testleri çalıştır.]',
  ])
  expect(guesses('[belge](https://ornek.com) dosyasını oku')).toEqual([])
  expect(guesses('[Image #1] ekranını düzelt')).toEqual([])
  expect(guesses('items[0] ve map[key] erişimini düzelt')).toEqual([])
  expect(guesses('- [ ] ve - [x] kutularını koru')).toEqual([])
  expect(guesses('Google girişine dokunma')).toEqual([])
})

test('isLong uzun metni ve yapıştırmayı ayırır', () => {
  expect(isLong('a'.repeat(2000))).toBe(false)
  expect(isLong('a'.repeat(2001))).toBe(true)
  expect(isLong('bunu düzelt <pasted_content id="1">x</pasted_content id="1">')).toBe(true)
})

describe('parseVerdict', () => {
  const good = { open: ['A mı, B mi?'], quality: 30, impact: 45, risky: false, suggestion: "A'yı uygula" }

  test('düz ve kod bloğu içindeki JSON okunur', () => {
    expect(parseVerdict(JSON.stringify(good))).toEqual(good)
    expect(parseVerdict('```json\n' + JSON.stringify(good) + '\n```')).toEqual(good)
  })
  test('puanlar 0-100 arasına çekilir, en çok 3 açık nokta alınır', () => {
    expect(
      parseVerdict(JSON.stringify({ ...good, quality: 140, impact: -3, open: ['1', '2', '3', '4'] })),
    ).toEqual({ ...good, quality: 100, impact: 0, open: ['1', '2', '3'] })
  })
  test('risk bilgisi yoksa veya bozuksa riskli sayılır', () => {
    for (const risky of [undefined, null, 'false', 0, true]) {
      expect(parseVerdict(JSON.stringify({ ...good, risky }))?.risky).toBe(true)
    }
  })
  test('boş açık noktalar atılır', () => {
    expect(parseVerdict(JSON.stringify({ ...good, open: ['', '  '] }))?.open).toEqual([])
  })
  test('bozuk yanıt null döner', () => {
    expect(parseVerdict('Üzgünüm')).toBe(null)
    expect(parseVerdict('{"open":["A mı')).toBe(null)
    expect(parseVerdict('{"quality":50}')).toBe(null)
    expect(parseVerdict('')).toBe(null)
  })
})

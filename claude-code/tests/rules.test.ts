import { describe, expect, test } from 'claude-code/testing'

import {
  guesses,
  isLong,
  isTimeable,
  mayHarm,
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

describe('mayHarm', () => {
  test('İngilizce riskli işler yakalanır', () => {
    const risky = [
      'email all customers',
      'update the database schema',
      'wipe the users table',
      'erase old logs',
      'overwrite the config',
      'charge the customer',
      'cancel the subscription',
      'change the discount to 20%',
      'raise the fee',
      'disable the live server',
      'notify subscribers',
      'revert the last commit',
      'buy a domain',
      'kill the process',
      'redeploy and unpublish the old page',
      'clean up the old backups',
      'UPDATE THE PRICING PAGE',
      'DISABLE IT',
      'scale the production cluster',
      'raise the monthly plan to 29 euros',
      "text tomorrow's patients a reminder",
      'import this CSV into the customers table',
    ]
    expect(risky.filter(text => !mayHarm(text))).toEqual([])
  })
  test('zararsız İngilizce işler ve benzer yazılan sözcükler riskli sayılmaz', () => {
    const harmless = [
      'make the header silent on scroll',
      'the button is disabled, explain why',
      'write clean code for the feed',
      'why does the movie list feel slow',
      'sort the list in alphabetical order',
      'add a silver icon to the card',
      'explain the error message',
      'use a primitive type here',
    ]
    expect(harmless.filter(mayHarm)).toEqual([])
  })
  test('İngilizce sözcükler Türkçe cümlede yanlış uyarı vermez', () => {
    const harmless = ['bana bu ekranı anlat', 'restoran menüsünü ortala', 'bilgi kartını büyüt', 'costum hook yaz']
    expect(harmless.filter(mayHarm)).toEqual([])
  })
})

test('isTimeable yalnız sözcük listesinin bildiği dillerde izin verir', () => {
  for (const language of ['tr', 'en', 'en-US', 'TR']) expect(isTimeable(language)).toBe(true)
  for (const language of ['', 'de', 'fr', 'az', 'english?', 'tr, de']) expect(isTimeable(language)).toBe(false)
})

describe('parseVerdict', () => {
  const good = { language: 'tr', open: ['A mı, B mi?'], quality: 30, impact: 45, risky: false, suggestion: "A'yı uygula" }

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
  test('dil yoksa veya bozuksa boş kalır', () => {
    for (const language of [undefined, null, 7]) {
      expect(parseVerdict(JSON.stringify({ ...good, language }))?.language).toBe('')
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

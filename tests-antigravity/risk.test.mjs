import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { mayGoUnattended, mayHarm } from '../scripts/lib/risk.mjs'

// Sözcüklerin kendisi claude-code/tests/rules.test.ts içinde sınanır; listelerin
// aynı olduğunu manifest.test.mjs söyler.
describe('risk', () => {
  test('iki dilde de büyük küçük harfe bakmadan yakalar, zararsız işi geçirir', () => {
    for (const text of ['eski kayıtları SİL', 'DEVRE DIŞI BIRAK', 'DISABLE IT', 'drop the users table', '[149 TL]']) {
      assert.equal(mayHarm(text), true, text)
    }
    for (const text of ['başlığı ortala', 'menü taşıyor', 'sort the list by name']) assert.equal(mayHarm(text), false, text)
  })

  test('yalnız denetçi de liste de risk görmezse, bilinen dilde sormadan uygulanır', () => {
    const safe = { language: 'tr', open: ['Hangi ekran?'], risky: false, suggestion: 'Başlığı ortala' }
    assert.equal(mayGoUnattended('düzelt', safe), true)
    assert.equal(mayGoUnattended('düzelt', { ...safe, language: 'en-US' }), true)
    for (const changed of [{ risky: true }, { language: 'de' }, { language: '' }, { suggestion: 'Tabloyu boşalt' }, { open: ['Hangisi silinsin?'] }]) {
      assert.equal(mayGoUnattended('düzelt', { ...safe, ...changed }), false, JSON.stringify(changed))
    }
    assert.equal(mayGoUnattended('hepsini sil', safe), false)
  })
})

import { expect, test } from 'claude-code/testing'

import { packConversation } from '../hooks/context'

const user = (text: string) => ({ role: 'user' as const, text })
const assistant = (text: string) => ({ role: 'assistant' as const, text })

test('iletiler sırayla yazılır, boş olanlar atılır', () => {
  expect(packConversation(undefined, [user('a'), assistant(''), assistant('b')])).toBe('user: a\nassistant: b')
})

test('motorun eklediği kullanıcı satırları atılır', () => {
  const rows = [
    user('<system-reminder>x</system-reminder>'),
    user('Base directory for this skill: /x'),
    user('gerçek istek'),
  ]
  expect(packConversation(undefined, rows)).toBe('user: gerçek istek')
})

test('sınır aşılınca en yeni iletiler ve ilk istek kalır', () => {
  const rows = Array.from({ length: 40 }, (_, i) => assistant(`${i}:` + 'x'.repeat(1000)))
  const packed = packConversation('uygulamaya kontrol ekle', rows)

  expect(packed.length <= 24000).toBe(true)
  expect(packed.startsWith('user (ilk istek): uygulamaya kontrol ekle\n')).toBe(true)
  expect(packed.includes('assistant: 39:')).toBe(true)
  expect(packed.includes('assistant: 0:')).toBe(false)
})

test('ilk istek zaten görünüyorsa yinelenmez', () => {
  expect(packConversation('a', [user('a'), assistant('b')])).toBe('user: a\nassistant: b')
})

test('uzun ileti ortasından kısaltılır, sonu kalır', () => {
  const packed = packConversation(undefined, [assistant('baş' + 'x'.repeat(9000) + 'Hangisi?')])
  expect(packed.length < 3100).toBe(true)
  expect(packed.startsWith('assistant: baş')).toBe(true)
  expect(packed.endsWith('Hangisi?')).toBe(true)
})

test('< ile başlayan gerçek mesaj kalır, başındaki sistem bloğu ayıklanır', () => {
  const rows = [
    user('<div>bozuk</div> bunu düzelt'),
    user('<pasted_content id="1">log</pasted_content> incele'),
    user('<system-reminder>x</system-reminder>\n<system-reminder>y</system-reminder>\nasıl istek'),
    user('<task-notification>bitti</task-notification>'),
  ]
  expect(packConversation(undefined, rows)).toBe(
    'user: <div>bozuk</div> bunu düzelt\nuser: <pasted_content id="1">log</pasted_content> incele\nuser: asıl istek',
  )
})

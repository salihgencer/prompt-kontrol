import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { clearReviews, getReport, recordReview } from '../scripts/lib/db.mjs'
import { maskSecrets } from '../scripts/lib/mask.mjs'
import { handlePreInvocation } from '../scripts/pre-invocation.mjs'

const REPORT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/report.mjs')
const TOGGLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/toggle.mjs')

async function inSandbox(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pk-privacy-'))
  try {
    return await run(dir, { PATH: '', PROMPT_KONTROL_LANG: 'tr', PROMPT_KONTROL_STATE_DIR: path.join(dir, 'state') })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** Everything the plugin left on disk, as one text. */
function everythingIn(dir) {
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => fs.readFileSync(path.join(entry.parentPath, entry.name), 'latin1'))
    .join('\n')
}

describe('maskSecrets', () => {
  test('parola, token ve anahtarlar gizlenir', () => {
    const fake = 'x1Y2'.repeat(10)
    for (const [text, secret] of [
      ['DB_PASSWORD=Kedi123! ile bağlan', 'Kedi123!'],
      ['şifre: Kedi123!', 'Kedi123!'],
      ['parolası = "iki kelime"', 'iki kelime'],
      ['{"api_key": "abc-123"}', 'abc-123'],
      ['Authorization: Bearer abcdef123456', 'abcdef123456'],
      ['postgres://admin:Kedi123@db/x', 'Kedi123'],
      [`token ghp_${fake}`, fake],
      [`anahtar sk-ant-${fake}`, fake],
      // Parçalı yazıldı: bütün hali gerçek anahtar sanılıp push'u durdurur.
      [`ödeme ${'sk_' + 'live_'}${fake}`, fake],
      [`${'rk_' + 'test_'}${fake} ile dene`, fake],
      [`${'whsec_'}${fake}`, fake],
      [`${'npm_'}${fake}`, fake],
      [`${'pypi-'}${fake}`, fake],
      [`${'hf_'}${fake}`, fake],
      [`${'SG.'}${fake}.${fake}`, fake],
      ['DB_PASS=Kedi123', 'Kedi123'],
      ['db-pass: Kedi123', 'Kedi123'],
      ['PASS=Kedi123 npm start', 'Kedi123'],
      ['SSH_PASSPHRASE=Kedi123', 'Kedi123'],
      ['Authorization: Basic YWRhOktlZGkxMjM=', 'YWRhOktlZGkxMjM='],
      ['"authorization": "Token abc123def"', 'abc123def'],
      ['şifre: mavi kedi 42', 'kedi 42'],
      ['Wifi parolası: mavi, kedi 42', '42'],
      ['password: blue cat and dog\nsonra testleri çalıştır', 'cat and dog'],
      ['-----BEGIN PRIVATE KEY-----\nMIIabc\n-----END PRIVATE KEY-----', 'MIIabc'],
    ]) {
      const out = maskSecrets(text)
      assert.equal(out.includes(secret), false, text)
      assert.ok(out.includes('[gizlendi]'), text)
    }
  })

  test('parola satırın veya cümlenin sonuna kadar gizlenir, sonrası kalır', () => {
    assert.equal(maskSecrets('şifre: mavi kedi 42. Sonra giriş yap'), 'şifre: [gizlendi]. Sonra giriş yap')
    assert.equal(maskSecrets('password: blue cat\ntestleri çalıştır'), 'password: [gizlendi]\ntestleri çalıştır')
    assert.equal(maskSecrets('şifre: "mavi kedi" ile gir'), 'şifre: [gizlendi] ile gir')
    assert.equal(maskSecrets('DB_PASSWORD=Kedi123! ile bağlan'), 'DB_PASSWORD=[gizlendi] ile bağlan')
    assert.equal(maskSecrets('{"password": "x1", "user": "ada"}'), '{"password": [gizlendi], "user": "ada"}')
    assert.equal(maskSecrets('token: abc123 ile çağır'), 'token: [gizlendi] ile çağır')
  })

  test('sıradan metne dokunmaz', () => {
    for (const text of [
      'şifre doğruyken giriş olmuyor, düzelt',
      'token yenileme akışını incele',
      'https://example.com:8080/a@b sayfası',
      'src/auth/password.ts dosyasını aç',
      'bypass: true ve compass=kuzey kalsın',
      'pass: 12, fail: 0',
      'basic authentication ekle, token başlığını oku',
      'npm_config_cache yolunu değiştir',
      'sk_live_ ile başlayan anahtarları ara',
      'Authorization: başlığı eksik',
    ]) {
      assert.equal(maskSecrets(text), text)
    }
  })
})

describe('yerel kayıt', () => {
  test('gizli değer ve prompt metni diske açık yazılmaz', () =>
    inSandbox(async (dir, env) => {
      await handlePreInvocation(
        {
          invocationNum: 0,
          conversationId: 'c1',
          artifactDirectoryPath: path.join(dir, 'artifacts'),
          cwd: dir,
          lastUserInput: 'şifre: Kedi123! ile bağlan !!',
        },
        env,
      )
      // "ile bağlan" da parolanın parçası olabilirdi.
      assert.equal((await getReport({ days: 1 }, env)).recent[0].prompt, 'şifre: [gizlendi]')
      assert.equal(everythingIn(dir).includes('Kedi123!'), false)
      assert.equal(everythingIn(path.join(dir, 'artifacts')).includes('bağlan'), false)
    }))

  test('temizle hepsi metni dosyadan da siler', () =>
    inSandbox(async (dir, env) => {
      for (let i = 0; i < 20; i++) {
        await recordReview({ status: 'clear', prompt: `SILINECEK_METIN ${'x'.repeat(1500)}` }, env)
      }
      fs.writeFileSync(path.join(env.PROMPT_KONTROL_STATE_DIR, 'history.jsonl'), 'SILINECEK_METIN')
      assert.ok(everythingIn(dir).includes('SILINECEK_METIN'))
      assert.equal(await clearReviews({}, env), 20)
      assert.equal(everythingIn(dir).includes('SILINECEK_METIN'), false)
    }))

  test('hata kaydı denetçinin cevabını hiç, kayıt kapalıyken hata ayrıntısını da tutmaz; temizle hepsi onu siler', () =>
    inSandbox(async (dir, env) => {
      const bin = path.join(dir, 'bin')
      fs.mkdirSync(bin)
      const fake = (name, body) => fs.writeFileSync(path.join(bin, name), `#!${process.execPath}\n${body}\n`, { mode: 0o755 })
      fake('claude', "process.stdin.resume(); process.stdin.on('end', () => process.stdout.write('CEVAP_METNI json degil'))")
      fake('codex', "process.stdin.resume(); process.stdin.on('end', () => { process.stderr.write('STDERR_METNI: giris yok'); process.exit(3) })")
      const withCli = { ...env, PATH: bin, HOME: dir, PROMPT_KONTROL_NO_SYSTEM_PATHS: '1' }
      const log = path.join(env.PROMPT_KONTROL_STATE_DIR, 'last-error.log')
      const errorOf = async conversationId => {
        await handlePreInvocation(
          { invocationNum: 0, conversationId, artifactDirectoryPath: path.join(dir, 'artifacts'), cwd: dir, lastUserInput: 'hatayı düzelt' },
          withCli,
        )
        return fs.readFileSync(log, 'utf8')
      }
      const on = await errorOf('c1')
      assert.match(on, /claude: invalid-json ; codex: exit 3: STDERR_METNI: giris yok/)
      assert.equal(on.includes('CEVAP_METNI'), false)

      execFileSync(process.execPath, ['--no-warnings', TOGGLE, 'kayit', 'kapat'], { env })
      assert.match(await errorOf('c2'), /claude: invalid-json ; codex: exit 3\n$/)

      execFileSync(process.execPath, ['--no-warnings', REPORT, 'temizle', 'hepsi'], { env })
      assert.equal(fs.existsSync(log), false)
    }))

  test('kayit kapat kaydı durdurur, kontrolü ve modu değiştirmez', () =>
    inSandbox(async (dir, env) => {
      const toggle = (...args) =>
        execFileSync(process.execPath, ['--no-warnings', TOGGLE, ...args], { env, encoding: 'utf8' })
      toggle('oto', 'aç')
      assert.match(toggle('kayit', 'kapat'), /Kayıt: Kapalı/)
      assert.equal(await recordReview({ status: 'clear', prompt: 'a' }, env), null)
      assert.equal((await getReport({ days: 1 }, env)).total, 0)
      const status = toggle('durum')
      assert.match(status, /Durum: Açık/)
      assert.match(status, /Mod: Otomatik/)
      assert.match(status, /Kayıt: Kapalı/)

      assert.match(toggle('kayıt', 'aç'), /Kayıt: Açık/)
      assert.ok((await recordReview({ status: 'clear', prompt: 'a' }, env)) > 0)
    }))
})

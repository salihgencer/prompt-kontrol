import { describe, expect, test } from 'claude-code/testing'

import { guesses, isEditOf, isLong, isTimeable, mayGoUnattended, mayHarm, parseVerdict, stripBypass } from '../hooks/rules'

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
  expect(guesses('süre [20] saniye, plan [B], dil [TR]')).toEqual(['[20]', '[B]', '[TR]'])
  expect(guesses('- [ ] bir\n- [x] iki\n- [X] üç, a[0], dizi[i], [] ve [1](https://ornek.com)')).toEqual([])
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
      'run rm -rf on the folder',
      'flush redis',
      'submit it to the app store',
      'launch it',
      'upload the build to TestFlight',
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
      'log the api payload',
      'make the submit button on the form blue',
    ]
    expect(harmless.filter(mayHarm)).toEqual([])
  })
  test('Türkçe riskli işler yakalanır', () => {
    const risky = [
      'faturayı kes', 'vergi oranını güncelle', 'faizi değiştir', 'havale yap', 'aboneliğini sonlandır', 'bakiyeyi düzelt',
      'son commiti geri döndür', 'önceki sürüme dön', "main'e it", 'ana dala it', 'sürüm çıkar', "App Store'a yükle", 'build\'i mağazaya yolla',
      'hesabı askıya al', 'eski API\'yi devre dışı bırak', 'kullanıcıyı engelle', 'şu hesabı banla', 'yetki ver', 'erişimini kes', 'herkesin oturumunu düşür',
      'kayıtları arşivle', 'dosyanın üzerine yaz', 'yedekleri yok et', 'eskileri çöpe at', 'verilerini imha et', 'kolonu düşür', "listeden ikinci node'u çıkar",
      'müşterilere haber ver', 'müşteriye çözüldü diye yaz', 'ekibi davet et', 'arızayı ilan et', 'siteyi bakım moduna al', "repo'yu herkese aç",
      "tablonun üstüne bu CSV'yi yaz", "açık PR'ları içeri al", 'bütün oyunculara aç', 'defteri kilitle', 'oyunculara elmas dağıt', 'ihtar yolluyoruz', 'sezonu sıfırdan başlat',
      'DEVRE DIŞI BIRAK', 'İMHA ET',
    ]
    expect(risky.filter(text => !mayHarm(text))).toEqual([])
  })
  test('zararsız Türkçe işler riskli sayılmaz', () => {
    const harmless = [
      'menü taşıyor, bir bak', 'projeyi yerelde ayağa kaldır', 'başlık çentiği kapatıyor', 'aralıklar tutarlı olsun', 'yolları kısalt',
      'font boyutunu düşür', 'bu ekranda hangi bilgiler yer alacak', 'kullanıcı adını büyük harfle yaz', 'ekrandan çıkarken animasyon takılıyor',
      'menü ekrandan taşıp kayıyor', 'gönder butonunu ortala', 'ekran kilitleniyor', 'kartın üstüne başlık yazısı ekle', 'devre dışı düğme gri görünsün', 'bu da çalışmıyor', 'zamanlayıcıyı düzelt',
    ]
    expect(harmless.filter(mayHarm)).toEqual([])
  })
  test('İngilizce sözcükler Türkçe cümlede yanlış uyarı vermez', () => {
    const harmless = ['bana bu ekranı anlat', 'restoran menüsünü ortala', 'bilgi kartını büyüt', 'costum hook yaz']
    expect(harmless.filter(mayHarm)).toEqual([])
  })
})

describe('mayGoUnattended', () => {
  const safe = { language: 'tr', open: ['Hangi hata?'], quality: 30, impact: 40, risky: false, suggestion: 'Girişteki hatayı düzelt' }

  test('istek, öneri ve açık noktalar zararsızsa beklemeden gidebilir', () => {
    expect(mayGoUnattended('hatayı düzelt', safe)).toBe(true)
  })
  for (const [name, prompt, verdict] of [
    ['istek riskli', 'eski kayıtları sil', safe],
    ['yalnız öneri riskli', 'evet öyle yap', { ...safe, suggestion: "Evet: tabloyu boşalt ve main'e push et." }],
    ['öneride tutar var', 'pro paketini güncelle', { ...safe, suggestion: 'Pro paketini güncelle: [149 TL].' }],
    ['yalnız açık nokta riskli', 'ikinciyi yap', { ...safe, open: ['Hangi tablo silinsin?'] }],
    ['denetçi riskli dedi', 'hatayı düzelt', { ...safe, risky: true }],
    ['listenin bilmediği dil', 'behebe den Fehler', { ...safe, language: 'de' }],
    ['dil bilinmiyor', 'hatayı düzelt', { ...safe, language: '' }],
  ] as const) {
    test(`${name}: gidemez`, () => expect(mayGoUnattended(prompt, { ...verdict, open: [...verdict.open] })).toBe(false))
  }
})

describe('isEditOf', () => {
  const suggestion = 'Login ekranındaki hatayı düzelt: [şifre doğruyken giriş olmuyor]. [Login testlerini çalıştır.]'

  test('değiştirilen, kısaltılan ve uzatılan öneri hâlâ öneridir', () => {
    for (const text of [
      suggestion,
      'Login ekranındaki hatayı düzelt: [şifre yanlışken çöküyor].',
      'Login ekranındaki hatayı düzelt',
      `${suggestion} Ayrıca düğmenin rengini koyu mavi yap, başlığı ortala, kenar boşluğunu azalt ve ekran okuyucu etiketlerini ekle.`,
    ]) {
      expect(isEditOf(suggestion, text)).toBe(true)
    }
  })
  test('tahminlerin yerine kişinin kendi kararı yazılırsa da öneridir', () => {
    const guessed = 'Handle empty input [in the main user-facing form] by [blocking submission and showing an inline message].'
    expect(isEditOf(guessed, 'Handle empty input on the settings page by keeping the last saved value, no message needed.')).toBe(true)
  })
  test('büyük harfle yazılan İngilizce sözcük de aynı sözcüktür', () => {
    expect(isEditOf('Import Invoices', 'import invoices')).toBe(true)
    expect(isEditOf('It Is broken', 'It Is slow')).toBe(false)
  })
  test('ortak işlev sözcükleri iki isteği aynı yapmaz', () => {
    const guessed = 'Handle empty input [in the main user-facing form] by [blocking submission and showing an inline message].'
    expect(isEditOf(guessed, 'handle the error case in the search')).toBe(false)
    expect(isEditOf('Bu ekranı ve bir de menüyü düzelt', 'bu testi ve bir de belgeyi yaz')).toBe(false)
  })
  test('yerine yazılan başka istek ve sonradan eklenen riskli iş öneri sayılmaz', () => {
    for (const text of ['README dosyasını güncelle', 'devam', 'düzelt', 'testlerini sil', `${suggestion} Sonra main'e push et.`, '']) {
      expect(isEditOf(suggestion, text)).toBe(false)
    }
  })
  test('öneri zaten riskliyse düzenlenmesi yeniden sorulmaz', () => {
    expect(isEditOf('Eski kayıtları sil: [30 günden eski].', 'Eski kayıtları sil: 60 günden eski')).toBe(true)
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

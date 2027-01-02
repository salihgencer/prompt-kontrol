# prompt-kontrol

[English](README.md)

Claude Code'a veya [Antigravity'ye](#antigravity) yazdığın promptu sohbet bağlamıyla kontrol eden bir eklenti. Açık bir karar kaldıysa kalite ve etki puanını, eksikleri ve daha iyi bir hali gösterir, seçimi sana bırakır. Her şey netse prompt birkaç saniyede gider, puan kısaca görünür.

Öneride `[köşeli parantez]` içindekiler denetçinin tahminidir: yanlışsa değiştir, doğruysa öyle bırak.

Bir kavramı adını koymadan anlattıysan öneri teknik terimini de ekler: "dosyalar kullanıcıya en yakın sunucudan gelsin `[CDN]`". Denetçinin eklediği kontrolün yerleşik bir adı varsa (ör. regresyon testi, smoke test) onu da yazar. Terim yalnız zaten öneri çıkan mesajlarda ve işi etkiliyorsa eklenir; net bir mesaj terim eksik diye durdurulmaz.

Fiyat, indirim, vergi, komisyon gibi para değerleri tahmin edilmez. Söylemediysen öneri ajana mevcut değeri göstermesini ve yenisini sana sormasını yazar; Antigravity'de otomatik uygulama açık olsa da önce sana sorulur.

Arayüz Türkçe ve İngilizcedir. Promptu istediğin dilde yazabilirsin: sorular ve öneri promptun diliyle gelir.

## Kurulum

Bu bölüm Claude Code içindir; Antigravity kurulumu [aşağıda](#antigravity).

Claude Code satırına yaz:

```
/plugin install prompt-kontrol --marketplace salihgencer/prompt-kontrol
```

Kaynağı eklemek için `y`, sonra kapsam olarak kullanıcıyı seç. Terminalden kurmak için:

```bash
claude plugin install prompt-kontrol --marketplace salihgencer/prompt-kontrol
```

Güncel bir Claude Code gerekir (macOS'ta 2.1.358 ile denendi, Windows'ta henüz doğrulanmadı).

### Güncelleme

```bash
claude plugin marketplace update prompt-kontrol-yerel
claude plugin update prompt-kontrol@prompt-kontrol-yerel
```

Sonra açık oturumlarda `/reload-plugins` yaz veya oturumu yeniden başlat. Kurulu sürümü `claude plugin list` gösterir.

Claude Code üçüncü taraf kaynakları kendiliğinden güncellemez. Açmak için `/plugin` → **Marketplaces** → `prompt-kontrol-yerel` → otomatik güncelleme. Açıkken `main`'e giren yeni sürüm sana sorulmadan kurulur ([ayrıntı](https://code.claude.com/docs/en/plugins/loading.md#when-auto-update-runs)).

## Kullanım

- **Öneriyi satıra al:** metin satıra gelir, düzeltip gönderirsin. Yeniden kontrol edilmez; yerine başka bir şey yazarsan, riskli bir iş eklersen veya `/clear` ile baştan başlarsan edilir.
- **Öneriyi gönder** / **Benimkini gönder:** beklemeden gider.
- **Esc:** hiçbir şey gitmez, metnin satırda kalır.
- Sona `!!` koy: o prompt kontrolsüz gider, kısa bir bildirim bunu söyler.
- `/prompt-kontrol aç`, `kapat`: kontrolü bütün oturumlar için açar veya kapatır; yalnız `/prompt-kontrol` yazarsan tersine çevirir. `durum` bütün ayarları gösterir.
- `/prompt-kontrol süre 30`: 30 saniye cevap vermezsen öneri kendiliğinden gönderilir (5-600 saniye). `süre kapat` kapatır, `süre` şu anki ayarı gösterir. Başta kapalıdır.
- `/prompt-kontrol çeviri aç`: mesajların Claude'a İngilizce gider (`çeviri kapat` kapatır). Başta kapalıdır.
- `/prompt-kontrol dil en`: pencere ve cevapların dili (`tr`, `en`, `oto`). Seçmezsen Claude Code'un dil ayarına, o yoksa sistem diline bakılır; Türkçe değilse İngilizce olur.
- Komutların İngilizcesi de çalışır: `timer 30`, `translate on`, `language tr`.

Süre açıkken soru, geri sayan bir panelde gelir. Bir tuşa basarsan, "Sayacı durdur"a tıklarsan veya satıra yazarsan sayaç durur ve senin cevabını bekler. Silme, veritabanına yazma, canlı ortam, push, ödeme, mail içerebilen veya para tutarı eksik işlerde süre işlemez; panelin üstüne başka bir pencere açılırsa da sayaç durur. Riski denetçi ve bir sözcük listesi belirler; liste senin yazdığına, öneriye ve açık noktalara bakar. İkisi de yanılabilir, bu yüzden canlı sistemlerde çalışırken süreyi kapalı tut. Liste bazı zararsız işlerde de durur; o zaman yalnız cevabın beklenir. Liste Türkçe ve İngilizce bilir; başka dilde yazılan mesajda süre hiç işlemez. Süre dolunca giden öneriyi onaylamadığın Claude'a bildirilir; özgün metnin de ona gider ve sohbette görünür. Süre yalnız Claude Code'dadır, Antigravity'de yoktur.

Çeviri açıkken giden İngilizce metin sohbette görünür, aslı hemen üstünde yazar. Claude aslını da okur: ikisi ayrışırsa aslına uyar ve senin dilinde cevap verir. Kod, dosya yolu, sayı ve tırnak içi çevrilmez; biri kaybolursa veya çeviri 10 saniyede yetişmezse mesaj yazıldığı gibi gider. Kontrol edilmeyen mesajlar, 2000 karakterden uzun metinler ve `!!` ile bitenler de çevrilmez. Her çeviri kotandan biraz harcar. 20 gerçek Türkçe mesajla yaptığımız küçük denemede çeviri Claude'un anlamasını iyileştirmedi; daha iyi sonuç için değil, İngilizce çalışmak istiyorsan aç.

Kontrol edilmeyenler: `/` komutları, görsel gibi bir eki olan promptlar (kısa bir bildirim bunu söyler) ve Claude çalışırken yazılanlar. 10 saniyede yanıt gelmezse prompt olduğu gibi gider.

## Bilmen gerekenler

- Bilgi akışı Claude Code içindir; Antigravity'de bilginin nereye gittiği aşağıda yazar.
- Kontrolü Sonnet yapar, oturumundaki Claude hesabıyla. Her kontrol kotandan biraz harcar.
- Denetçiye giden bilgi: promptun, sohbetin ilk isteği ve son mesajları, kural dosyaların, dalın adı ve değişen dosyaların adları. Başka dosyaların içi okunmaz, başka bir servise bir şey gönderilmez.
- Etki puanı bir tahmindir, ölçüm değildir.

### Kural dosyaları

Denetçi projenin kökünde bulduğu şu dosyaları birlikte okur: `.prompt-kontrol.md`, `CLAUDE.md`, `.claude/CLAUDE.md`, `AGENTS.md` (Antigravity'de ayrıca `GEMINI.md`). Tek başına satırdaki `@docs/kural.md` gibi proje içi bağlantılar bir seviye açılır. `CLAUDE.local.md` gibi adı `.local.md` ile bitenler kişisel olabileceği için okunmaz; sembolik bağlantıyla proje klasörünün dışına çıkan dosyalar da okunmaz.

Toplam sınır 16.000 karakterdir; aşılırsa önce kısa dosyalar tam alınır, uzunların ortası çıkarılır. Kaçmaması gereken kuralları (ör. "test ortamı yok, siparişler gerçek tahsilat üretir") kısa bir `.prompt-kontrol.md` dosyasına yaz.

## Geliştirme

```bash
claude plugin test ./claude-code
claude plugin validate ./claude-code
claude --plugin-dir ./claude-code
```

Diğer dili denemek için `LANG=en_US.UTF-8` veya `LANG=tr_TR.UTF-8` ile başlat. Yazılar `claude-code/hooks/messages.ts` (Claude Code) ve `scripts/lib/messages.mjs` (Antigravity) dosyalarındadır; bir dilde yazı eksikse test kırılır.

Yeni sürüm yayınlarken `claude-code/.claude-plugin/plugin.json` ve `.antigravity-plugin/plugin.json` içindeki `version` değerini birlikte artır. Sürüm aynı kalırsa Claude Code kullanıcıları değişikliği almaz.

Denetçinin talimatı üç yerdedir: `claude-code/hooks/reviewer.ts` (Claude Code), `scripts/lib/rules.mjs` ve `agents/prompt-kontrol-reviewer.md` (Antigravity). Ortak kuralı üçünde birlikte değiştir. Bu sayfayı ve `README.md` dosyasını da birlikte güncelle.

Kaldırmak için: `claude plugin uninstall prompt-kontrol@prompt-kontrol-yerel`

## Antigravity

Aynı repo yerel ve uzak Antigravity ortamları için de doğrudan eklenti olarak kurulabilir (`.antigravity-plugin/plugin.json` + `hooks.json`). Ek API anahtarı veya `npm install` gerektirmez; mevcut aboneliğinle çalışır.

### Kurulum

```bash
agy plugin validate --strict .
agy plugin install .
```

GitHub üzerinden kurmak için:

```bash
agy plugin install https://github.com/salihgencer/prompt-kontrol
```

Otomatik güncellenmez. Güncellemek için aynı komutu yeniden çalıştır; eski kurulumun üzerine yazar. Yeni komutların tanınması için Antigravity'yi yeniden başlat.

### Nasıl çalışır?

`PreInvocation` hook'u yazdığın her yeni mesajda bağlamı (`transcript`, [kural dosyaları](#kural-dosyaları), `git status`) toplayıp kurulu CLI'ları sırayla dener (toplam 20 saniye bütçe). Arka plan işi bitince ajanın kendi başlattığı turlar, `/` komutları ve görsel ya da belge ekli mesajlar kontrol edilmez; sonuncusunu kısa bir bildirim söyler:

1. **`claude`** — `claude -p --model sonnet` (hook, MCP ve araçlar kapalı, düşük efor)
2. **`agy`** — `agy --input-format stream-json --model gemini-4-neon-high` (Antigravity aboneliğinden Gemini Neon High; kabuk, dosya, web sayfası ve MCP yasak kuralıyla kapatılır; web araması ve birkaç küçük araç açık kalır)
3. **`codex`** — `codex exec --ephemeral --skip-git-repo-check -s read-only -`
4. **Hiçbiri kurulu değilse (ör. Remote oturumlar):** Eklentideki salt-okunur `prompt-kontrol-reviewer` (`model: flash`) alt-ajanı.

Süre notu: Başka CLI da kuruluysa `claude` toplam sürenin en çok 13 saniyesini kullanır. `agy` denediğimiz makinede 12-28 saniye sürdü, yani bu süreye çoğu zaman sığmıyor. `claude` kurulu değilse ve "Prompt kontrol edilemedi" görüyorsan, `codex` kuruluysa `PROMPT_KONTROL_PROVIDER=codex` ayarla. Hiçbiri yetişmezse prompt olduğu gibi gider; nedeni `/prompt-kontrol durum` gösterir.

- **Her şey netse:** Satır içinde yalnızca `Kalite X · Etki Y` görünür, ana modele ek yük binmez.
- **Açık karar varsa (varsayılan):** Ajandan işe başlamadan önce sana sorması istenir: puan, açık noktalar ve öneri görünür; öneriyi mi kendi promptunu mu uygulayacağını sen seçersin. Soruyu ajan sorar; Claude Code'daki pencere gibi kesin bir engel değildir.
- **Otomatik uygulama (isteğe bağlı):** `/prompt-kontrol oto aç` ile açılır, `/prompt-kontrol oto kapat` ile kapanır; seçimin kalıcıdır. Açıkken öneri sorulmadan uygulanır, sohbette kısa bir kart olarak görünür. Silme, veritabanına yazma, canlı ortam, push, ödeme veya mail içerebilecek açık kararlar bu modda da sorulur. Claude Code'daki süre gibi, riski denetçi ve bir sözcük listesi değerlendirir; ikisi de yanılabilir. Türkçe ve İngilizce dışındaki mesajlar hep sorulur. Hiçbir CLI kurulu değilse de hep sorulur, çünkü eklenti alt-ajanın cevabını denetleyemez. `[köşeli parantez]` içindeki varsayımlar kod tabanıyla çelişirse ajan repodaki gerçeği esas alır ve kısaca bildirir.
- **Uzun metinler (`>2000` karakter veya yapıştırılmış içerik):** Detay kaybı olmaması için öneri sunulmaz; otomatik uygulama açıksa özgün prompt gider, açık noktalar ajana rehber olarak verilir. Metinde riskli bir iş geçiyorsa önce sorulur.
- **Bilgi nereye gider:** Prompt, sohbetin ilk isteği ve son mesajları, proje kuralları, `git status` ve geçmiş ipuçları yukarıdaki sırayla denenen CLI'ın sağlayıcısına (Anthropic, Google, OpenAI) gönderilir. Tek sağlayıcıda kalmak için `PROMPT_KONTROL_PROVIDER` ayarla.
- **Kısayollar:** Sona `!!` koyunca kontrolsüz gider, kısa bir bildirim bunu söyler; `/prompt-kontrol` (`durum`, `aç`, `kapat`, `oto`, `kayit`, `dil`) ile tüm oturumlar için yönetilir. Tanınmayan bir sözcük yalnız kullanımı gösterir, hiçbir ayarı değiştirmez.
- **Dil:** `/prompt-kontrol dil en` (`tr`, `oto`) soru, puan ve raporun dilini seçer; seçmezsen sistem diline bakılır. Komutların İngilizcesi de çalışır: `status`, `on`, `off`, `auto`, `history`, `language`, `report`, `learn`, `clear`.

### Yerel SQLite geçmişi ve gelişim takibi

Her kontrol (`!!` bypass dahil) sıfır dış bağımlılıkla (Node 22.13+ `node:sqlite`, `0600` dosya izni) yalnızca senin makinede `~/.gemini/config/prompt-kontrol/history.sqlite` dosyasına kaydedilir; proje reposuna yazılmaz. Tur bitince hafif bir `Stop` hook'u kullanıcının sonucunu ve asistanın kısa cevap özetini aynı kayda işler.

`agy` yaptığı her kontrolü kendi sohbetleri arasında da saklar; eklenti bunu ne önleyebilir ne silebilir: `agy conversations list` gösterir, `agy conversations clean` siler. `claude` ve `codex` oturum kaydı kapalı çağrılır.

Kayda yazılmadan önce tanınan parola ve anahtarlar (`şifre: …`, `API_KEY=…`, `DB_PASS=…`, `ghp_…`, `npm_…`, `Authorization` başlığı, özel anahtarlar) `[gizlendi]` (İngilizcede `[hidden]`) olur. Parola tırnak içinde değilse `şifre:` sonrası cümlenin sonuna kadar gizlenir. Cümle içinde düz yazılan bir parola tanınmaz. Maskeleme yalnız kayıt içindir: denetçiye giden metni değiştirmez ve eski kayıtlara işlemez.

- `/prompt-kontrol kayit kapat` (`kayit aç`): Yeni kayıt tutmayı durdurur; kontrol çalışmaya devam eder. Hata olursa `last-error.log` dosyasına yine yazılır, ama metin içermez.
- `/prompt-kontrol rapor [gün]`: Toplam kontrol, kalite/etki ortalaması ve dönem trendi, en sık açık kalan noktalar, proje özeti ve son kayıtlar (senin saat diliminle).
- `/prompt-kontrol ogren` (`ogren liste` / `ogren temizle`): Tekrarlayan açık soruları ve `!!` bypass kalıplarını `learnings` tablosuna kaydeder; denetçi sonraki turlarda bu kısa `<history_hints>` bağlamıyla projene ve alışkanlıklarına uyum sağlar. Her proje yalnız kendi kayıtlarından öğrenir; metni başka bir projede çalışırken gönderilmez. 0.9.4 öncesinde bütün projeler için öğrenilen kalıplar listede `global` olarak görünür ama artık gönderilmez; `ogren temizle` hepsiyle birlikte siler.
- `/prompt-kontrol temizle <gün|hepsi>`: Belirli günden eski veya tüm yerel geçmişi, ondan öğrenilenlerle birlikte siler; silinen metin veritabanı dosyasından da çıkarılır.

### İsteğe bağlı ortam değişkenleri

- `PROMPT_KONTROL_MODE`: Modu sabitler (`ask` veya `auto`) ve `/prompt-kontrol oto` seçiminin önüne geçer.
- `PROMPT_KONTROL_LANG`: Dili sabitler (`tr` veya `en`) ve `/prompt-kontrol dil` seçiminin önüne geçer.
- `PROMPT_KONTROL_PROVIDER`: Tek sağlayıcıya sabitle (`claude`, `agy`, `codex`). Başka bir ad yazılırsa hiçbir sağlayıcıya bir şey gönderilmez, sohbetteki bildirim bunu söyler.
- `PROMPT_KONTROL_CLAUDE_MODEL`: Varsayılan `sonnet` modelini değiştir (ör. `claude-opus-5-6`).
- `PROMPT_KONTROL_AGY_MODEL`: Varsayılan `gemini-4-neon-high` modelini değiştir.
- `PROMPT_KONTROL_CODEX_MODEL`: Yedek `codex` modelini özelleştir.
- `PROMPT_KONTROL_TIMEOUT_MS`: Denetçinin toplam süresi, milisaniye (varsayılan `20000`). Hook 25 saniyede kesildiği için 22000'in üstüne çıkarma.
- `PROMPT_KONTROL_STATE_DIR`: Durum ve `history.sqlite` dizinini özelleştir (varsayılan `~/.gemini/config/prompt-kontrol`).

### Antigravity testleri

```bash
node --no-warnings --test tests-antigravity/*.test.mjs
```

## Lisans

[MIT](LICENSE)

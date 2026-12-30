# prompt-kontrol

Claude Code satırına yazdığın promptu göndermeden önce sohbet bağlamıyla kontrol eden bir mod. Açık bir karar kaldıysa kalite ve etki puanını, eksikleri ve daha iyi bir hali gösterir. Her şey netse prompt yaklaşık 1 saniyede gider, puan sağ altta kısaca görünür.

Öneride `[köşeli parantez]` içindekiler Claude'un tahminidir: yanlışsa değiştir, doğruysa öyle bırak.

## Kurulum

Claude Code satırına yaz:

```
/plugin install prompt-kontrol --marketplace salihgencer/prompt-kontrol
```

Kaynağı eklemek için `y`, sonra kapsam olarak kullanıcıyı seç. Terminalden kurmak için:

```bash
claude plugin install prompt-kontrol --marketplace salihgencer/prompt-kontrol
```

Güncel bir Claude Code gerekir (2.1.357 ile denendi).

## Kullanım

- **Öneriyi satıra al:** metin satıra gelir, düzeltip gönderirsin.
- **Öneriyi gönder** / **Benimkini gönder:** beklemeden gider.
- **Esc:** hiçbir şey gitmez, metnin satırda kalır.
- Sona `!!` koy: o prompt kontrolsüz gider.
- `/prompt-kontrol`: kontrolü bütün oturumlar için açar veya kapatır.

Kontrol edilmeyenler: `/` komutları, görselli promptlar ve Claude çalışırken yazılanlar. 10 saniyede yanıt gelmezse prompt olduğu gibi gider.

## Bilmen gerekenler

- Bu bölüm Claude Code içindir; Antigravity'de bilginin nereye gittiği aşağıda yazar.
- Kontrolü Sonnet yapar, oturumundaki Claude hesabıyla. Her kontrol kotandan biraz harcar.
- Denetçiye giden bilgi: promptun, sohbetin ilk isteği ve son mesajları, kural dosyaların, dalın adı ve değişen dosyaların adları. Başka dosyaların içi okunmaz, başka bir servise bir şey gönderilmez.
- Etki puanı bir tahmindir, ölçüm değildir.

### Kural dosyaları

Denetçi projenin kökünde bulduğu şu dosyaları birlikte okur: `.prompt-kontrol.md`, `CLAUDE.md`, `.claude/CLAUDE.md`, `AGENTS.md` (Antigravity'de ayrıca `GEMINI.md`). Tek başına satırdaki `@docs/kural.md` gibi proje içi bağlantılar bir seviye açılır. `CLAUDE.local.md` kişisel olabileceği için okunmaz.

Toplam sınır 16.000 karakterdir; aşılırsa önce kısa dosyalar tam alınır, uzunların ortası çıkarılır. Kaçmaması gereken kuralları (ör. "test ortamı yok, siparişler gerçek tahsilat üretir") kısa bir `.prompt-kontrol.md` dosyasına yaz.

## Geliştirme

```bash
claude plugin test ./claude-code
claude plugin validate ./claude-code
claude --plugin-dir ./claude-code
```

Denetçinin talimatı `claude-code/hooks/reviewer.ts` dosyasındaki `RULES` bölümündedir.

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

### Nasıl çalışır?

`PreInvocation` hook'u her yeni promptta (`invocationNum === 0`) bağlamı (`transcript`, [kural dosyaları](#kural-dosyaları), `git status`) toplayıp kurulu CLI'ları sırayla dener (toplam 20 saniye bütçe):

1. **`claude`** — `claude -p --model sonnet` (hook, MCP ve araçlar kapalı, düşük efor)
2. **`agy`** — `agy -p --model gemini-4-neon-high` (Antigravity aboneliğinden Gemini Neon High)
3. **`codex`** — `codex exec --ephemeral --skip-git-repo-check -s read-only -`
4. **Hiçbiri kurulu değilse (ör. Remote oturumlar):** Eklentideki salt-okunur `prompt-kontrol-reviewer` (`model: flash`) alt-ajanı.

- **Her şey netse:** Satır içinde yalnızca `Kalite X · Etki Y` görünür, ana modele ek yük binmez.
- **Açık karar varsa (varsayılan):** Ajandan işe başlamadan önce sana sorması istenir: puan, açık noktalar ve öneri görünür; öneriyi mi kendi promptunu mu uygulayacağını sen seçersin.
- **Otomatik uygulama (isteğe bağlı):** `/prompt-kontrol oto aç` ile açılır, `/prompt-kontrol oto kapat` ile kapanır; seçimin kalıcıdır. Açıkken öneri sorulmadan uygulanır, sohbette kısa bir kart olarak görünür. Silme, veritabanına yazma, canlı ortam, push, ödeme veya mail içerebilecek açık kararlar bu modda da sorulur; riski denetçi değerlendirir. `[köşeli parantez]` içindeki varsayımlar kod tabanıyla çelişirse ajan repodaki gerçeği esas alır ve kısaca bildirir.
- **Uzun metinler (`>2000` karakter veya yapıştırılmış içerik):** Detay kaybı olmaması için öneri sunulmaz; otomatik uygulama açıksa özgün prompt gider, açık noktalar ajana rehber olarak verilir.
- **Bilgi nereye gider:** Prompt, sohbetin ilk isteği ve son mesajları, proje kuralları, `git status` ve geçmiş ipuçları yukarıdaki sırayla denenen CLI'ın sağlayıcısına (Anthropic, Google, OpenAI) gönderilir. Tek sağlayıcıda kalmak için `PROMPT_KONTROL_PROVIDER` ayarla.
- **Kısayollar:** Sona `!!` koyunca kontrolsüz gider; `/prompt-kontrol` (`durum`, `aç`, `kapat`, `oto`, `kayit`) ile tüm oturumlar için açılıp kapatılır.

### Yerel SQLite geçmişi ve gelişim takibi

Her kontrol (`!!` bypass dahil) sıfır dış bağımlılıkla (Node 22+ `node:sqlite`, `0600` dosya izni) yalnızca senin makinede `~/.gemini/config/prompt-kontrol/history.sqlite` dosyasına kaydedilir; proje reposuna yazılmaz. Tur bitince hafif bir `Stop` hook'u kullanıcının sonucunu ve asistanın kısa cevap özetini aynı kayda işler.

Kayda yazılmadan önce tanınan parola ve anahtarlar (`şifre: …`, `API_KEY=…`, `ghp_…`, özel anahtarlar) `[gizlendi]` olur. Cümle içinde düz yazılan bir parola tanınmaz. Maskeleme yalnız kayıt içindir: denetçiye giden metni değiştirmez ve eski kayıtlara işlemez.

- `/prompt-kontrol kayit kapat` (`kayit aç`): Yeni kayıt tutmayı durdurur; kontrol çalışmaya devam eder.
- `/prompt-kontrol rapor [gün]`: Toplam kontrol, kalite/etki ortalaması ve dönem trendi, en sık açık kalan noktalar, proje özeti ve son kayıtlar.
- `/prompt-kontrol ogren` (`ogren liste` / `ogren temizle`): Tekrarlayan açık soruları ve `!!` bypass kalıplarını `learnings` tablosuna kaydeder; denetçi sonraki turlarda bu kısa `<history_hints>` bağlamıyla projene ve alışkanlıklarına uyum sağlar.
- `/prompt-kontrol temizle <gün|hepsi>`: Belirli günden eski veya tüm yerel geçmişi siler; silinen metin veritabanı dosyasından da çıkarılır.

### İsteğe bağlı ortam değişkenleri

- `PROMPT_KONTROL_MODE`: Modu sabitler (`ask` veya `auto`) ve `/prompt-kontrol oto` seçiminin önüne geçer.
- `PROMPT_KONTROL_PROVIDER`: Tek sağlayıcıya sabitle (`claude`, `agy`, `codex`).
- `PROMPT_KONTROL_CLAUDE_MODEL`: Varsayılan `sonnet` modelini değiştir (ör. `claude-opus-5-6`).
- `PROMPT_KONTROL_AGY_MODEL`: Varsayılan `gemini-4-neon-high` modelini değiştir.
- `PROMPT_KONTROL_CODEX_MODEL`: Yedek `codex` modelini özelleştir.
- `PROMPT_KONTROL_TIMEOUT_MS`: Denetçi zaman aşımı (varsayılan `20000`).
- `PROMPT_KONTROL_STATE_DIR`: Durum ve `history.sqlite` dizinini özelleştir (varsayılan `~/.gemini/config/prompt-kontrol`).

### Antigravity testleri

```bash
node --no-warnings --test tests-antigravity/*.test.mjs
```



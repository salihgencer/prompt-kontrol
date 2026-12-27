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

- Kontrolü Sonnet yapar, oturumundaki Claude hesabıyla. Her kontrol kotandan biraz harcar.
- Denetçiye giden bilgi: promptun, sohbetin ilk isteği ve son mesajları, `CLAUDE.md` (yoksa `AGENTS.md`), dalın adı ve değişen dosyaların adları. Başka dosyaların içi okunmaz, başka bir servise bir şey gönderilmez.
- Etki puanı bir tahmindir, ölçüm değildir.

## Geliştirme

```bash
claude plugin test .
claude plugin validate .
claude --plugin-dir .
```

Denetçinin talimatı `hooks/reviewer.ts` dosyasındaki `RULES` bölümündedir.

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

`PreInvocation` hook'u her yeni promptta (`invocationNum === 0`) bağlamı (`transcript`, `GEMINI.md` / `AGENTS.md` / `CLAUDE.md`, `git status`) toplayıp kurulu CLI'ları sırayla dener (toplam 10 saniye bütçe):

1. **`agy`** — `agy -p --model gemini-helium-low` (Antigravity aboneliğinden Gemini Helium)
2. **`claude`** — `claude -p --model sonnet --no-session-persistence`
3. **`codex`** — `codex exec --ephemeral -s read-only -`
4. **`opencode`** — `opencode run`
5. **Hiçbiri kurulu değilse (ör. Remote oturumlar):** Eklentideki salt-okunur `prompt-kontrol-reviewer` (`model: flash`) alt-ajanı.

- **Her şey netse:** Satır içinde yalnızca `Kalite X · Etki Y` görünür, ana modele ek yük binmez.
- **Açık karar varsa:** Ajan işe başlamadan Antigravity'nin native `ask_question` penceresini açıp puanı, açık noktaları ve `[tahmin]` içeren öneriyi sunar.
- **Kısayollar:** Sona `!!` koyunca kontrolsüz gider; `/prompt-kontrol` (`durum`, `aç`, `kapat`) ile tüm oturumlar için açılıp kapatılır.

### Yerel SQLite geçmişi ve gelişim takibi

Her kontrol (`!!` bypass dahil) sıfır dış bağımlılıkla (Node 22+ `node:sqlite`, `0600` dosya izni) yalnızca senin makinede `~/.gemini/config/prompt-kontrol/history.sqlite` dosyasına kaydedilir; proje reposuna yazılmaz. Tur bitince hafif bir `Stop` hook'u kullanıcının sonucunu ve asistanın kısa cevap özetini aynı kayda işler.

- `/prompt-kontrol rapor [gün]`: Toplam kontrol, kalite/etki ortalaması ve dönem trendi, en sık açık kalan noktalar, proje özeti ve son kayıtlar.
- `/prompt-kontrol ogren` (`ogren liste` / `ogren temizle`): Tekrarlayan açık soruları ve `!!` bypass kalıplarını `learnings` tablosuna kaydeder; denetçi sonraki turlarda bu kısa `<history_hints>` bağlamıyla projene ve alışkanlıklarına uyum sağlar.
- `/prompt-kontrol temizle <gün|hepsi>`: Belirli günden eski veya tüm yerel geçmişi siler.

### İsteğe bağlı ortam değişkenleri

- `PROMPT_KONTROL_PROVIDER`: Tek sağlayıcıya sabitle (`agy`, `claude`, `codex`, `opencode`).
- `PROMPT_KONTROL_AGY_MODEL`: Varsayılan `gemini-helium-low` modelini değiştir.
- `PROMPT_KONTROL_CLAUDE_MODEL` / `PROMPT_KONTROL_CODEX_MODEL` / `PROMPT_KONTROL_OPENCODE_MODEL`: Yedek CLI modellerini özelleştir.
- `PROMPT_KONTROL_TIMEOUT_MS`: Toplam zaman aşımı (varsayılan `10000`).
- `PROMPT_KONTROL_STATE_DIR`: Durum ve `history.sqlite` dizinini özelleştir (varsayılan `~/.gemini/config/prompt-kontrol`).

### Antigravity testleri

```bash
node --no-warnings --test tests-antigravity/*.test.mjs
```



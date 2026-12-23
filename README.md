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

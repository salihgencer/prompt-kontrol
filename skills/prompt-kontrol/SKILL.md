---
name: prompt-kontrol
description: >-
  Göndermeden önceki prompt kontrolünü açar, kapatır veya aktif CLI
  sağlayıcı zincirini (agy -> claude -> codex -> opencode) gösterir.
  Kullanıcı /prompt-kontrol yazdığında veya prompt kontrolünü açıp kapatmak
  istediğinde kullan.
---

# Prompt Kontrol Yönetimi

Kullanıcının isteğine göre eklenti kökündeki `scripts/toggle.mjs` scriptini çalıştır ve çıktısını kullanıcıya kısaca göster:

- Varsayılan (`/prompt-kontrol`): `node scripts/toggle.mjs toggle`
- Açmak için (`/prompt-kontrol aç` veya `on`): `node scripts/toggle.mjs on`
- Kapatmak için (`/prompt-kontrol kapat` veya `off`): `node scripts/toggle.mjs off`
- Durum ve bulunan CLI listesini görmek için (`/prompt-kontrol durum` veya `status`): `node scripts/toggle.mjs status`

Not: Script eklenti klasörünün kökünde yer alır (`<plugin-root>/scripts/toggle.mjs`). Çalıştırırken mevcut çalışma dizini farklıysa bu skill dosyasının iki üst dizinindeki `scripts/toggle.mjs` yolunu kullan.

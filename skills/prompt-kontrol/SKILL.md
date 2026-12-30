---
name: prompt-kontrol
description: >-
  Göndermeden önceki prompt kontrolünü ve otomatik uygulama modunu açar, kapatır,
  aktif CLI zincirini gösterir; yerel SQLite geçmişinden kişisel gelişim raporu çıkarır, tekrarlayan
  kalıpları öğrenir veya geçmişi temizler. Kullanıcı /prompt-kontrol yazdığında
  kullan.
---

# Prompt Kontrol Yönetimi

Kullanıcının isteğine göre eklenti kökündeki `scripts/toggle.mjs` veya `scripts/report.mjs` scriptini çalıştır ve çıktısını kullanıcıya göster:

- Varsayılan (`/prompt-kontrol`): `node --no-warnings scripts/toggle.mjs toggle`
- Açmak için (`/prompt-kontrol aç` veya `on`): `node --no-warnings scripts/toggle.mjs on`
- Kapatmak için (`/prompt-kontrol kapat` veya `off`): `node --no-warnings scripts/toggle.mjs off`
- Otomatik uygulamayı açıp kapatmak için (`/prompt-kontrol oto`, `oto aç`, `oto kapat`): `node --no-warnings scripts/toggle.mjs oto [aç|kapat]`. Bu modu yalnızca kullanıcı isterse aç.
- Yerel kaydı açıp kapatmak için (`/prompt-kontrol kayit`, `kayit aç`, `kayit kapat`): `node --no-warnings scripts/toggle.mjs kayit [aç|kapat]`
- Durum, mod, CLI zinciri ve kayıt sayısı (`/prompt-kontrol durum` veya `status`): `node --no-warnings scripts/toggle.mjs status`
- Kişisel gelişim raporu (`/prompt-kontrol rapor [gün] [--proje <yol>]`): `node --no-warnings scripts/report.mjs rapor [gün] [--proje <yol>]`
- Geçmişten kalıp öğrenme (`/prompt-kontrol ogren`, `ogren liste`, `ogren temizle`): `node --no-warnings scripts/report.mjs ogren [liste|temizle|proje|global]`
- Geçmişi temizleme (`/prompt-kontrol temizle <gün|hepsi>`): `node --no-warnings scripts/report.mjs temizle <gün|hepsi>`
  - **Güvenlik kuralı:** Kullanıcı parametre vermeden yalnızca `/prompt-kontrol temizle` yazdıysa asla kendi kendine `hepsi` ekleme; komutu parametresiz çalıştırıp kapsamı kullanıcıya sor.

Not: Scriptler eklenti klasörünün kökünde yer alır (`<plugin-root>/scripts/`). Çalıştırırken mevcut çalışma dizini farklıysa bu skill dosyasının iki üst dizinindeki `scripts/` yolunu kullan.

# MERGEN geliştirme sırası ve yapılacaklar

**Sıradaki adım 7 — Windows ve dosya kontrolü.** 6. aşamanın masaüstü kapsamı tamamlandı.

### 20 Aralık 2026 — Araç ve yetki yönetimi

- Rust Core ve masaüstü işçisi izinleri profilin permissions.sqlite dosyasında saklıyor. Web araması ve kaynak açma, belge dizini ve ekler, mikrofon, dikte ve pano için izin ver, sor veya engelle seçenekleri var. Varsayılan davranış mevcut araçlarda izin ver. Terminal ve uygulama başlatma için varsayılan sor. Bu iki eylemin yürütülmesi 7. aşamada.
- Ayarlar → Araçlar ve Yetkiler içinde tek klasör ve alt klasör sınırı, sıfırlama ve son 20 işlem bulunuyor. Yeni dosya okumaları ve yeniden dizinleme kapsamda. Eski kopyalar, model dosyaları ve CLI bu sınırın dışında. Sınır açıkken yolu doğrulanamayan bırakma ve pano ekleri engellenir. Dosya ekle Windows seçicisini açar.
- Tek seferlik onay iki dakika geçerli. Dizinden çıkarma daima onay ister. Gizli işlemler geçmişe yazılmaz. Sonuç kaydı içerik ve yol tutmaz. Başlık çubuğundaki kalkan ve Ctrl+Shift+X etkin kaydı, işçiyi ve yardımcılarını durdurur. Yeniden açmak için ayarlardan Araçları etkinleştir seçilir.
- 65 Rust testi geçti, iki isteğe bağlı test atlandı. python/check_permissions.py, ui/test-desktop.mjs ve paketli Windows testi geçti. Klasör dışı erişim, izinsiz ek okuma, onay tekrarı, gizli kayıt, durdurma, yeniden başlatma ve sanal mikrofon kontrol edildi. Pano metni testte taklit edildi. Test işçisi büyük ek okurken sonlandırıldığında Python yardımcısının da kapandığı doğrulandı.
- 7. aşamada yeni Windows eylemlerini mevcut izin kapısına bağla. Klasör sınırlarını yazma ve taşıma hedefleri için ayrıca uygula. Kritik eylemler için onay ve iptal testleri ekle.

## Hedef ve referanslar

MERGEN, Türkçe ve İngilizce doğal iletişim kurabilen, bilgisayarda kullanıcının verdiği yetkilerle işlem yapabilen, zamanla proaktif davranabilen kişisel bir Windows asistanı olacak. Kullanıcı, aşağıdaki hesaptaki JARVIS benzeri asistanın hem davranışını hem de işlevlerini hedefliyor.

- [Instagram referansı 1](https://www.instagram.com/share/EFd_y8F6A)
- [Instagram referansı 2](https://www.instagram.com/reels/Dg8I5AfCD3C/)

Bağlantılar kullanıcı tarafından 20 Aralık 2026'da paylaşıldı. Videoların içeriği henüz doğrulanmadı. Videolara özgü davranışları gözlemledikçe ilgili aşamaya ekle.

## Kullanıcının defterindeki sıra

1. Rust Core ve model yönetimi — tamamlandı.
2. Yerel LLM ve GPU optimizasyonu — tamamlandı.
3. Kalıcı otomatik hafıza — tamamlandı.
4. Document RAG — tamamlandı.
5. Hibrit anlamsal belge arama (belge ve görsel) — belge arama, OCR ve görsel analiz mevcut. Görsellerin doğrudan anlamsal arama kapsamı ayrıca doğrulanmalı.
6. Araç ve yetki yönetimi — tamamlandı.
7. **Windows ve dosya kontrolü — sıradaki aşama.**
8. Hermes Agent entegrasyon testi.
9. Ekran algılama ve kontrol.
10. Sesli iletişim.
11. Mobil erişim ve bildirimler.
12. Proaktif kişisel asistan.

## Devralma notları

Fotoğrafta ilk dört aşama işaretli. Beşinci aşamayla ilgili mevcut özellikler yukarıda ayrıca belirtildi. Dikte mevcut, karşılıklı sesli iletişim 10. aşamada. Yüklenen görselleri inceleme ile canlı ekran kontrolü ayrı işlevler.

Son ara geliştirme web entegrasyonuydu. Masaüstünde Web varsayılan olarak Otomatik. Kullanıcı çevrimiçi çalışmaya izin veriyor. Kaynak sayfası okuma, alıntılar, haber başlıkları ve kısa süreli önbellek eklendi. MERGEN.exe yeniden derlendi ve Windows testi geçti. Yerel çalışma ağacında henüz commit edilmemiş değişiklikler var.

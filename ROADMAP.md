# MERGEN geliştirme sırası ve yapılacaklar

**Sıradaki adım 8 — Hermes Agent entegrasyon testi.** 7. aşamanın aşağıda tanımlanan masaüstü kapsamı tamamlandı.

### 7. aşama — Edge ve Epic Games kapatma düzeltmesi

- Kullanıcının “microsoft edge i kapat” ve “Epic gamesi kapat” isteklerindeki ayrı ve bitişik Türkçe ekler kapatırken de çözümleniyor. Edge WebView2 ve Epic’in 16×16 yardımcı pencereleri ana pencere olarak seçilmiyor.
- Kapatma sonrası pencere ve süreç durumu doğrulanıyor. Kaydetme istemi zorla geçilmiyor. Doğrulanmış Epic Games Launcher arka planda kalırsa yalnızca bu başlatıcı için ayrı, varsayılanı Hayır olan zorla kapatma onayı gösteriliyor.
- Canlı bilgisayarda salt okunur eşleştirme bir Edge penceresi ve arka planda çalışan Epic Games Launcher buldu. Gerçek kullanıcı uygulamaları kapatılmadı. CheckApps.cs geçici uygulamada kapandı, kapanmadı ve arka planda kaldı sonuçlarını doğruladı. İki kullanıcı cümlesinin sohbet yönlendirmesi test edildi.

### 7. aşama — Kullanıcı geri bildirimi ve yeniden doğrulama

- Kullanıcı uygulama açarken seçim ve onay istemiyor. Varsayılan doğrudan açma etkin. EXE seçici kaldırıldı. Windows uygulama kataloğu, App Paths, yerel kısayollar ve yaygın kurulum dizinleri kullanılıyor. Tek bir güvenilir eşleşme yoksa program açılmıyor. Kapatma, dosya değişiklikleri ve terminal onaylı.
- “Masaüstüne boş dosya aç” paketli MERGEN.exe ile yalıtılmış test Masaüstü’nde Yeni Dosya.txt üretti. Boyut 0 bayt. Aynı ad doluysa numaralandırılıyor. Alt klasörde yeniden adlandırma konumu koruyor. Windows yollarındaki harf farkı düzeltildi.
- Sohbetten oluşturma, okuma, listeleme, içerik değiştirme ve ekleme, kopyalama, taşıma, yeniden adlandırma, uygulama açma ve kapatma yönlendirmesi, hostname ve whoami test edildi. Ayrı pencere testinde görünmez uygulama açılıp kapatıldı. Silme reddinde deneme dosyası aynı kaldı. Onaydan sonra dosyanın adı Windows Geri Dönüşüm Kutusu’nda doğrulandı. Silme, desteklenen yerel belgeleri geri dönüşüme taşıma ile sınırlı. Klasörleri ve kullanıcı verilerini kalıcı silme yok.

### 7. aşama — Doğal dil ve Windows uygulamaları

- Kullanıcı sohbette komut yazmak istemiyor. “Masaüstünde Projeler adında bir klasör oluştur ve Not Defteri'ni aç” isteği doğrudan işleniyor. Ek içermeyen güncel mesajda Türkçe ve İngilizce kalıplarla en fazla altı adım ayrıştırılır. Ret ve hata zinciri durdurur, tamamlanan adımlar korunur. Model yanıtları çalıştırılmaz.
- Masaüstü Windows konumundan alınır ve seçili klasör sınırı korunur. Metin düzenleme, değişiklik çakışması denetimi ve sabit diskte Geri Dönüşüm Kutusu desteği eklendi. Düzenleme, yazma ve geri dönüşüme taşıma daima onaylıdır.
- Uygulamalar sabit üçlü listeyle sınırlı değil. AppsFolder, kayıtlı program yolları ve açık pencereler kullanılır. Birden çok uygun pencere varsa kullanıcı seçer. Varsayılan yöntem normal pencere kapatma isteğidir. Epic Games Launcher için yukarıda belirtilen ayrı onaylı istisna bulunur. Terminal yalnızca hostname ve whoami çalıştırır.
- Doğrulama kapsamında 65 Rust testi geçti, iki isteğe bağlı test atlandı. ui/test-intent.mjs, ui/test.mjs ve ui/test-desktop.mjs geçti. Kullanıcının örneği geçici Masaüstü ve simüle uygulama çağrısıyla, ret ve kabul durumlarında doğrulandı. CheckApps.cs gerçek katalogdan Not Defteri’ni çözdü ve kendi görünmez test uygulamasını açıp kapattı. python/check_permissions.py --recycle geçici dosyada gerçek Windows Geri Dönüşüm Kutusu akışını doğruladı. Son MERGEN.exe paketinde Windows testi, doğal dil isteği ve izin kartı dahil geçti.
- Her uygulama ve her cümle biçimi tek tek denenmedi. Belirsiz istekler ve doğal dil kapsamı yeni örneklerle geliştirilebilir. Hermes entegrasyonu mevcut izin kapısını kullanmalı.

### 7. aşama — Dosya yöneticisi

- Kenar çubuğu, /dosyalar ve /files ile açılır. Ayarlarda seçilen klasör ve alt klasörlerinde desteklenen belgeleri listeleme ve filtreleme, UTF-8 TXT/MD/CSV önizleme ve oluşturma (256 KiB), klasör oluşturma, belge kopyalama (40 MiB), taşıma ve yeniden adlandırma eklendi.
- Rust işçisi yazma işlemlerinde tek kullanımlık onay ister. Kaynak ve hedef klasör sınırı, bağlantılar, aynı adlı hedef, durdurma, ret ve onay kontrolleri bulunur. Gizli sohbet disk değişikliklerini geri almaz.
- python/check_permissions.py geçici klasörde dosya işlemlerini, mevcut içeriğin korunmasını, klasör dışına çıkma denemelerini ve izin reddini doğruladı. ui/test-desktop.mjs gerçek işçiyle önizleme, ret ve onay sonrası dosya içeriğini doğruladı. MERGEN.exe yeniden paketlendi ve Windows açılış testi geçti.

### 20 Aralık 2026 — Araç ve yetki yönetimi

- Rust Core ve masaüstü işçisi izinleri profilin permissions.sqlite dosyasında saklıyor. Web araması ve kaynak açma, belge dizini ve ekler, mikrofon, dikte ve pano için izin ver, sor veya engelle seçenekleri var. Varsayılan davranış mevcut araçlarda izin ver. 7. aşamada uygulama başlatma varsayılan olarak doğrudan çalışacak şekilde güncellendi. Terminal onaylıdır.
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
7. Windows ve dosya kontrolü — tamamlandı.
8. **Hermes Agent entegrasyon testi — sıradaki aşama.**
9. Ekran algılama ve kontrol.
10. Sesli iletişim.
11. Mobil erişim ve bildirimler.
12. Proaktif kişisel asistan.

## Devralma notları

Fotoğrafta ilk dört aşama işaretli. Beşinci aşamayla ilgili mevcut özellikler yukarıda ayrıca belirtildi. Dikte mevcut, karşılıklı sesli iletişim 10. aşamada. Yüklenen görselleri inceleme ile canlı ekran kontrolü ayrı işlevler.

Son ara geliştirme web entegrasyonuydu. Masaüstünde Web varsayılan olarak Otomatik. Kullanıcı çevrimiçi çalışmaya izin veriyor. Kaynak sayfası okuma, alıntılar, haber başlıkları ve kısa süreli önbellek eklendi. MERGEN.exe yeniden derlendi ve Windows testi geçti. Yerel çalışma ağacında henüz commit edilmemiş değişiklikler var.

# MERGEN geliştirme sırası ve yapılacaklar

**Sıradaki iş: 11.3 telefondan erişim. Önce kullanıcının iki kararı gerekiyor (aşağıda "Karar bekleyenler"): telefon bağlantısı ve sohbet geçmişinin yedeği ile şifrelenmesi.** Ana sırada 1–10 bitti, 11. aşamada (mobil erişim ve bildirimler) 11.1 ve 11.2 kodu tamam. 8–10 için yerel Windows sürümü hazır, ekran ve ses kapsamı aşağıdaki testlerle sınırlı.

### 26 Aralık 2026 — Bildirimler, sessiz saatler ve hızlı belge soruları

- Kullanıcı Windows bildirimini gerçekte denedi, çalışıyor. Windows ile başlatma, ekran hedefi ve kendi sesiyle deneme için ayrıca sonuç bildirmedi.
- **3.8:** `desktop_worker` artık `crates/mergen-cli` içinde ayrı bir program (`src/desktop_worker.rs`, `src/desktop/`). Yeri `target/release/desktop_worker.exe`, derleme `--bin desktop_worker`.
- **4.7:** Belge soruları tek bir açık yardımcı kullanıyor, anlam modeli her soruda yeniden yüklenmiyor (`media.rs` `Helper`, `desktop_media.py` `serve`). Yardımcı yaklaşık 430 MB RAM tutuyor, 5 dakika boşta kalınca kapanıyor. Durdurunca kapanır, sonraki soru onu yeniden açar. Yeni ekler ve web ayrı süreçte okunmaya devam ediyor.
- Gerçek modelle ölçüldü, aynı kayıtlı belgeye art arda sorular: ilk sözcük 1,7–1,8 saniyeden 0,26 saniyeye indi. İlk soru 3,5'ten 1,7 saniyeye. Sekiz yanıtın sekizi doğru, birer deneme.
- **11.2:** Pencere önde değilken hatırlatma, biten belge analizi, 15 saniyeden uzun yanıt ve onay bekleyen işlem Windows bildirimi gönderir (`announce`, `MainWindow.cs` `Announce`). Bildirimde sorunun metni yazmaz, hatırlatmada adı yazar. Gizli sohbet bildirim göndermez.
- **Sessiz saatler:** Ayarlarda, varsayılan kapalı. Bildirimler bekler ve bitince birlikte gelir, onay istekleri bekletilmez. Hatırlatma bu saatlere kurulursa yanıtta söylenir. MERGEN bu sırada kapatılırsa bekleyen bildirim gelmez, hatırlatma uygulamada görünmeye devam eder.
- `check_full_document.py` eskimişti (dizin adımını beklemiyordu, dünkü sürümde de başarısızdı), düzeltildi.
- Doğrulama: fmt, clippy, 144 Rust testi (2 atlandı), 101 Python testi (6'sı atlandı), tsc, `test-intent`, `test-reminders`, `test-actions`, `test`, `test-tasks`, `test-voice`, `test-assistant`, `test-screen`, `test-desktop` (`--compare` ve `--analysis`), `check_tasks`, `check_permissions`, `check_desktop`, `check_full_document`, paketli testler (`--smoke-test`, `--tray`, `--recovery`) geçti. **Çalıştırılmayan:** `check_speech`, ses kodu değişmedi. Analiz ve onay bildirimi gerçek Windows bildirimi olarak görülmedi, aynı yolu kullanıyor.

### 26 Aralık 2026 — Gerçek sohbetteki yanlış yanıtlar

- **Dosya Gezgini:** Pencere kapandığı hâlde "hâlâ açık" deniyordu, çünkü Windows'un başlıksız ve görünmez bir Gezgin penceresi sayılıyordu (`DesktopApps.cs` `UserWindow`). Gerçek pencereyle denendi: eski kod 6,9 saniye sonra yanlış sonuç verdi, yeni kod 0,8 saniyede "kapandı" dedi.
- **"Tekrar dan dene"** ve benzerleri son işlemi tekrarlar. **"Hayır kapattın, çalıştı"** başarısız sayılan son açma veya kapatmayı düzeltme olarak kabul edilir (`intent.ts` `settled`).
- **Terminal:** Terminale yazma isteği hemen ve nedeniyle reddedilir (metin komut olarak çalışabilir). Karar değişirse yer: `SystemActions.cs` `Consoles`.
- **Yeteneklerini inkâr:** Model eski ret yanıtlarını tekrarlayıp "bilgisayarına erişemem" diyordu. Bu cümleler gerçek yeteneklerle değiştirilir, eskileri modele gönderilmez (`action_claims.rs` `denies`, yalnızca masaüstü uygulaması). Aynı sohbetin kopyasında 15 yanıtta 12 inkârdan 0'a indi. Yanıtlar yine de her zaman isabetli değil, örneğin "neden kapatamadın" sorusuna bazen kapattığını söylüyor.
- "Süpersin, şimdi Spotify'ı aç" cümlesinde övgü artık uygulama adı sanılmıyor.
- `CheckApps.cs` "stillOpen/direct" adımı düzeldi, test penceresi kontrolle aynı anda kapanıyordu.

### 25 Aralık 2026 — Karşılaştırma, kısayol, tepsi ve cümleyle hatırlatma

- **Karşılaştırma (4.4):** Uzun metin 60 karakter çakışan parçalara bölündüğü için kesilen satır farklı görünüyordu. Satırlar karşılaştırmadan önce birleştiriliyor. Boşluk, büyük harf, son noktalama ve "100TL" yazımı fark sayılmıyor, `10²` ile `102` farklı kalıyor. Eski kayıtlı sonuçlar yeniden hesaplanıyor (`analysisVersion` 2).
- **Kısayol (3.5):** Ayarlar → Acil durdurma kısayolu. Varsayılan Ctrl+Shift+X kaldı, yani değiştirilene kadar VS Code'daki kısayolun yerine geçer. Kısayolu başka program almışsa ana ekranda uyarı çıkar. `ui/src/shortcut.ts`
- **Tepsi (11.1):** Pencereyi kapatınca MERGEN tepside kalır, sağ tık → Çık kapatır. Kapanınca mikrofon ve gizli sohbet sonlanır, model 1 dakika boşta kalınca bellekten çıkar. Ayarlardan kapatılabilir. "Windows ile başlat" varsayılan kapalı, pencere ve sayfa yüklemeden başlar (`--tray`, `ui/windows/Startup.cs`).
- **Cümleyle hatırlatma (11.1):** `ui/src/reminders.ts`, modelsiz. Tek seferlik ve günlük. Zaman eksikse sorar, haftalık tekrarı ve "yağmur yağarsa" gibi koşulları yapamayacağını söyler, gizli sohbette kurmaz. Örnekler `tests/reminders.txt`. Kurallar yazılırken görülmemiş 45 cümlede sıradan hiçbir cümle hatırlatma sayılmadı, bir cümlenin saati yanlıştı, sonra düzeltildi.
- "Yarın saat 9'da Chrome'u aç" gibi ileri tarihli işlemler hâlâ yalnızca Görevler panelinden kurulur.
- Doğrulama: fmt, clippy, 142 Rust testi (2 atlandı), 99 Python testi (5 atlandı), tsc, `test-intent`, `test-reminders`, `test-actions`, `test`, `test-tasks`, `test-voice`, `test-assistant`, `test-desktop` (`--compare` dahil), `check_tasks`, `check_permissions`, `check_desktop`, paketli testler (`--smoke-test`, `--recovery`, `--tray`) geçti. **Gerçekte denenmeyenler:** Windows bildiriminin görünmesi, oturum açılınca başlama. Model kullanan testler aynı anda çalıştırılırsa zaman aşımına uğruyor, sırayla çalıştır.

### 24 Aralık 2026 — Ekran hedefi, kalıcı hatırlatma ve sağlamlık

- **Ekran:** Dosya Gezgini okunuyor (önce hata, şimdi deneme klasöründe 84 öğe). Öğeyi ve sıradaki adımı Hermes yerine yüklü model seçiyor (`desktop/screen.rs`). Seçim ortanca 1 sn. `python/check_screen.py` 48 örnekte 48 doğru. Örneklerin bir kısmı ayar yapılırken görüldü, bu sayı genel başarı oranı değildir.
- **Hedef döngüsü:** Panelde "Alt klasör klasörünü aç" yazıp Uygula deyince pencereye bakar, bir adım atar, yeniden bakar. En fazla 8 adım. Yalnızca kullanıcının yazdığı sözcükler yazılabilir. İstekte yoksa silme, ödeme, gönderme, kapatma, kurma ve onaylama düğmelerinden önce durur (`screenPlan.ts` `checkStep`). Sesle ve sohbetten kendiliğinden başlamaz. Gerçek Gezgin'de 2 adımda açtı, yaklaşık 18 sn (`ui/test-screen.mjs`).
- Gezgin'de "tıkla" dosyayı seçmek yerine açıyordu, yani program başlatabilirdi. Artık yalnızca seçer, Enter açar.
- **Hatırlatmalar:** `tasks.sqlite3` ve modelsiz ayrı süreç (`desktop_worker --tasks`). Kapanınca kaybolmuyor, birbirini durdurmuyor, hata başarı sayılmıyor. Eski kayıtlar bir kez aktarılıyor, yedeği profilde kalıyor. Pencere önde değilken Windows bildirimi kodu var, **gerçekte denenmedi**.
- **Sağlamlık:** İkinci açılış var olan pencereyi öne getirir. Sayfa veya tarayıcı süreci çökerse arayüz geri gelir (`--smoke-test --recovery`). İstek numaraları, yardımcı süre sınırları ve iptal eklendi. F5 ve Ctrl+R sayfayı yenilemez.
- **Belgeler:** DOCX sekme ve satır sonu, cp1254 ve UTF-16 metin, Türkçe büyük harf eşleşmesi.
- Doğrulama: fmt, clippy, Rust, 96 Python testi (5 atlandı), tsc, `test-intent`, `test-actions`, `test`, `test-tasks`, `test-assistant`, `test-desktop`, `test-voice`, `test-screen`, `check_tasks`, `check_permissions`, `check_hermes` ve paketli Windows testi geçti.
- Hermes kaldırıldı (kullanıcı kararı): köprü, kurulum betiği ve `.tools` altındaki program. Qwen modelleri duruyor. İzin anahtarının adı `hermes` olarak kaldı, böylece eski izin ayarı geçerli. Alttaki eski Hermes notları tarihçedir.

### 24 Aralık 2026 — Gerçek kullanımın incelenmesi (00:59–01:08, 25 mesaj)

- Spotify: "Spotifydan Motive Exorcist sarkisini ac" yalnızca pencereye yazı yazıp tamam sayılıyordu. Yeni `musicSearch` işlemi `spotify:search:` adresini açar, ilk sonucun yeşil oynat düğmesini görüntüden bulup tıklar ve pencere başlığından gerçekten çaldığını doğrular. Başlamadıysa hata olarak söyler. Gerçek Spotify'da son sürümle iki denemenin ikisi çaldı (4,3 ve 7,6 sn), kullanıcı da duydu. "Ara" yalnızca sonuçları açar. Uygulama yoksa web araması açılır.
- Çalma listesi ve albüm kendiliğinden başlatılmaz, çünkü "KAOS" aramasında ilk sonuç liste değil aynı adlı bir şarkı. Sonuçlar açılır, seçim kullanıcıda.
- "Geri dönüşüm kutusunu aç" ve silmeden sonra "Aç" kutuyu açar (`openBin`).
- Hafıza: model istek cümlelerinden "Mesleğim: oluşturduğun" gibi kayıtlar çıkarıyordu. Meslek, araç, ilgi, proje ve hedef artık yalnızca aynı cümle bunu söylüyorsa kaydedilir. Eski yanlış kayıtlar silinmedi.
- Adlar: hafıza doluyken "Senin adın ne?" 3'te 3 "Adın MERGEN" yanıtını alıyordu. İsim geçen sorulara eklenen kuralla 36 denemede karışma görülmedi.
- "Spotify'ı kontrol edebiliyor musun" sorusunu `abilities.ts` yanıtlıyor.
- Bilinen: `CheckApps.cs` "stillOpen/direct" adımı bu değişikliklerden önceki kodla da başarısız.

**Bilgisayar kullanımı araştırması**
- [x] Dosya Gezgini okunamıyor: `Assistant.cs` `Controls()` içinde `ControlType` boş olan öğe NullReferenceException veriyor.
- [x] `ScreenDesk.tsx` `locate()` modele yalnızca 1200 karakter gönderiyor, Gezgin'de 105 öğenin 43'ü sığıyor. `hermes.rs` 5000 kabul ediyor.
- [x] Her ekran planı için Hermes yeniden başlatılıyor, yalnızca içe aktarma 5,25 sn. Planı hazır yerel modele taşı.
- [ ] Spotify gibi içeriğini Windows'a bildirmeyen pencereler için görüntüden hedef bulma yok. Kurulu Qwen3.5 4B tek geçişte 16 hedefin 13'ünü buldu, ortanca 8,4 sn.
- [x] Hedefe kadar gözle, uygula, doğrula döngüsü yok, yalnızca sabit kalıplar tanınıyor.

### 24 Aralık 2026 — Yeni arayüz, doğrudan işlem ve hafıza onarımı

- Arayüz baştan yazıldı (`ui/src/main.tsx`, `ui/src/app.css`, `ui/src/Core.tsx`). Tek bir turkuaz dalga ana ekranda halka, sohbette mesaj kutusunun üst çizgisi, seste konuşma göstergesi. Temalar: Siyah (varsayılan), Grafit, Petrol, Gündüz. Ctrl+K sohbet, araç ve komutları açar. Yazı tipleri çevrimdışı pakette.
- Kullanıcı kararı: istenen işlem sormadan yapılır. `confirm` ilkesi `direct` (varsayılan) veya `critical`. Onayın yerini Geri Dönüşüm Kutusu, düzenleme yedeği, üzerine yazmama ve "geri al" aldı.
- Kullanıcının sohbetlerinde görülen hatalar kalıcı test oldu: "Spotify uygulamasini ac", "Open Steam app", "uygulamayi da kapat", "Nereye oluşturdun?". Modelin yapılmamış işi yapılmış gibi anlatması istem, bağlam ve yanıt denetimiyle engelleniyor.
- Yeni işlemler: site ve arama açma, bilinen klasörler, Windows ayar sayfaları, ses, medya, pencere düzeni, kilit, ekran görüntüsü, uygulamaya yazma. Kapatma ve yeniden başlatma bilerek yok.
- "Neler yapabiliyorsun?" sorusunu model yanıtlamıyor. `ui/src/abilities.ts` gerçek özellikleri ve o anki izinleri anlatıyor, konu bazında da soruluyor ("dosyalarla neler yapabiliyorsun?"). Yanıttaki örnek cümlelerin gerçekten çalıştığı `test-intent.mjs` içinde denetleniyor. Yeni özellik eklenince bu dosya da güncellenmeli.
- İlk açılışta `history.sqlite3` için `history.backup.sqlite3` yedeği alınır ve yanlış gizlenen turlar geri getirilir.
- Doğrulama (Linux): Rust, fmt, clippy, tsc, `test-intent.mjs`, `test-actions.mjs`, `test-desktop.mjs` (model gerektiren bölümler hariç), `test-voice.mjs`, `test.mjs` geçti. Windows'ta, gerçek modelle ve gerçek uygulamalarla **henüz denenmedi**.
- Ana model bir kez yüklenemezse eski modellere geçiliyordu ve yeniden başlatılana kadar öyle kalıyordu. Artık 10 dakika sonra tekrar deneniyor.

### 22 Aralık 2026 — Kod incelemesi sonrası yol haritası

Defterdeki sıra aynı. İncelemede sohbeti, hafızayı ve görevleri bozan hatalar bulundu. 11 ve 12 bu parçaların üstüne kurulacağı için önce bunlar düzeltilecek.

İşaretler: **[D]** kod çalıştırılarak doğrulandı, **[O]** kod okunarak doğrulandı, **[?]** olası, Windows'ta denenmeli.

**Paket 0 — Güvenli başlangıç**
- [x] 8–10. aşama değişikliklerini commit et ve GitHub'a gönder. 31 değişen ve 15 yeni dosya.

**Paket 1 — Doğru yanıt** (en çok hissedilecek düzeltmeler)
- [x] 1.1 **[D]** Web otomatik modu sohbeti kesiyor. "Peki neden?", "Bunu açıkla", "Son cevabını kısalt", "Şimdi İngilizceye çevir", "Hangi dili seviyorum?" ve "Kendimi neden kötü hissediyorum?" web'e gidiyor. Bu yol sohbet geçmişini ve hafızayı kullanmıyor, ham cümle arama servislerine gönderiliyor. Takip soruları, kişisel sorular ve metin işleme istekleri yerelde kalmalı. `desktop/web.rs` `enabled`, `web_turn`
  - Hedef davranış (kullanıcı kararı): sohbet, kişisel sorular, takip soruları ve metin işleri yerelde. Güncel bilgi, modelin emin olamadığı bilgi soruları ve açık araştırma istekleri web'de.
  - Yalnızca modelin "bilmiyorum" demesine güvenme, küçük modeller yanlış bilgiyi emin biçimde söyleyebilir. Soru türü kuralları ile yerel model sınıflandırmasını birlikte kullan, sonucu 1.7 örnek setiyle ölç.
  - Takip sorusu araştırma gerektiriyorsa önce yerel model onu tek başına anlaşılır, kişisel bilgi içermeyen bir aramaya çevirsin.
- [x] 1.2 **[O]** Web sonuç vermezse veya internet yoksa soru yanıtsız kalıyor ve kaydedilmiyor. Güncellik gerektirmeyen soruda yerel modele dön ve yanıtın web'den doğrulanmadığını belirt. `desktop/web.rs`
- [x] 1.3 **[D]** Web, belge ve Windows işlemi içeren turlar sonraki mesajın bağlamına girmiyor. "Sohbetler arası aramadan gizle" ile "bu sohbetin bağlamından çıkar" ayrı işaretler olmalı. `history.rs` `append_details`, `select`
- [x] 1.4 **[D]** Sıradan cümleler uygulama komutu sayılıyor. "Bu konuyu aç", "Start explaining recursion", "Yeni sohbet aç" ve "Yarın saat 9'da Chrome'u aç" örnekleri. "Bir web uygulaması yap" Hermes'e gidiyor. Uygulama kataloğunda eşleşme yoksa veya Hermes planı boşsa sohbete dön. `intent.ts`
- [x] 1.5 **[D]** İçinde "i" geçen İngilizce web soruları Türkçe sayılıyor. `web_search.py` `web_search`, `re.I`
- [x] 1.6 **[D]** "Bugünkü haberler", "son dakika haberleri" ve "bugün gündemde ne var" sonuç vermiyor. "Ankara bugün hava nasıl" tarihsiz sonuçları eliyor. Sabah özetinin ön koşulu. `web_search.py` `web_terms`
- [x] 1.7 TR/EN örnek cümle seti kur: web'e gitmeli, yerelde kalmalı, işlem olmalı, sohbet olmalı. Her yönlendirme değişikliğinde çalışsın.
- Uygulandı (22 Aralık 2026): yönlendirme yerel kurallarla çalışıyor, örnekler `tests/routing.json` içinde. "Bunu araştır" önceki soruyu arar. Güncel bilgi gereken soruda web yoksa tahmin edilmez, diğerlerinde yerel yanıt "doğrulanmadı" notuyla gelir. Web otomatikken izin engelliyse soru yerelde yanıtlanır. Belirsiz Hermes planında sohbete dönülmüyor, çünkü model yapılmamış işi yapılmış gibi anlatabilir. Bunun yerine Hermes'e giden cümleler daraltıldı.
- [ ] 1.8 Kalan: "Bunun fiyatı ne?" gibi güncel takip sorularını yerel modelle tek başına anlaşılır aramaya çevir. Kuralların kararsız kaldığı sorularda yerel model sınıflandırmasını ekle ve gerçek modelle ölç.
- [ ] 1.9 Gerçek model, gerçek web ve MERGEN.exe ile kullanıcı denemesi.
- Bitti sayılır: örnek setin tamamı geçer, internet kapalıyken "Fotosentez nedir?" yanıtlanır, web yanıtından sonra "bunu kısalt" önceki yanıtı kısaltır.

**Paket 2 — Hafızaya güven**
- [x] 2.1 **[D]** "Bunu sakın kaydetmeyin" kaydediliyor. Gizlilik hatası, bu paketin ilk işi. Tersine, "Dosyayı kaydetme işlemi nasıl yapılır?" kaydedilmiyor ve hafızasız yanıtlanıyor. `auto_memory.rs` `off_the_record`
  - Uygulandı (23 Aralık 2026): sabit cümle listesi yerine dilbilgisi kuralları, `crates/mergen-core/src/opt_out.rs`. 305 örnek cümle `tests/opt_out.json` içinde kalıcı test. Kurallar yazılırken görülmemiş 60 gizlilik cümlesinde eski kurallar 24, yenileri 48 doğru buldu. Eksikler giderilince başka 30 cümlede 28 doğru. Belirsiz cümlede gizlilik seçiliyor.
  - Model saklama konusunda yanlış söz veriyordu ("bunu sakladım", "hiçbir mesajı kaydetmiyorum"). Gizlilik isteği artık modele gitmeden metinden ayrılıyor, yalın isteğe sabit ve doğru yanıt veriliyor. Tek cümleye karışan istekler hâlâ modele gidiyor.
  - Gerçek işçiyle doğrulandı: gizli mesaj diskteki hiçbir sohbet dosyasında yok.
  - Kullanıcı kararı: eski mesajı sohbetten silme özelliği eklenmeyecek. Bu ihtiyaç için gizli sohbet var.
- [x] 2.2 **[D]** "Adım adım." kullanıcının adını "adım" olarak değiştiriyor. "Artık Docker da kullanıyorum" eski araçları silebiliyor. Ad değişikliğinde onay iste, "da/de" ekini ekleme say. `auto_memory.rs` `direct`, `reconcile`
  - Uygulandı (23 Aralık 2026): "adım adım", "adım sayar" gibi sözler ad sayılmıyor. Kayıtlı ad ancak kullanıcı onaylarsa değişiyor. "Adım Ece değil, Deniz" gibi açık düzeltmeler soru sormuyor. Arka plandaki hafıza çıkarımı, açık bir düzeltme yoksa kayıtlı adı değiştiremiyor.
  - Yeni araç artık her zaman ekleniyor. Eski araç yalnızca kullanıcı söylerse çıkıyor: "Rust yerine Go", "artık sadece Go", "Python'ı bıraktım".
  - Gerçek modelle bilgisayarda denendi: 8 mesajlık konuşmada kayıtlar her adımda doğru.
- [x] 2.3 **[D]** Bir hafıza kaydı değişince eski değeri içeren bütün sohbet turları kalıcı gizleniyor. "Go" aracını silmek "Where should we go" turunu da gizledi. Yalnızca kanıt turlarını gizle, geri alınabilir yap. `history.rs` `retire`
- [x] 2.4 **[O]** Tek bir kayıt hatası, işçi yeniden başlayana kadar sohbeti ve geçmişi kapatıyor. Yeniden aç, kaydedilmeyen turu koru. `saved_chats.rs` `save_with_metrics`
- [x] 2.5 **[O]** Geçici model hatası bekleyen hafıza işini siliyor. Yalnızca bozuk yanıtta sil, diğer hatalarda sınırlı sayıda tekrar dene. `saved_chats.rs` `analyze`
- [x] 2.6 **[D]** Geçmiş bütçesi 1504 birim ve istem bayt olarak sayıldığı için Türkçe metin fazla yer tutuyor. Denemede 1–3 eski tur kaldı. Gerçek belirteç sayısıyla ayarla, 4 GB VRAM üzerinde 4096 bağlamı ölç. `ollama_engine.rs`
- Bitti sayılır: yukarıdaki cümleler kalıcı test olur. Mevcut veritabanı önce yedeklenir, yanlış gizlenen turlar için bir kurtarma yolu bulunur.

**Model denemesi** (Paket 1 ve 2'den sonra)

Karar (22 Aralık 2026): sistem tamamen yerel çalışır, bulut modeli eklenmeyecek. Web yalnızca doğruluğu artıran bilgi kaynağıdır, yanıtı her zaman yerel model yazar.
- [x] M.1 Qwen3.5 4B'yi şimdiki modellerle 30–40 Türkçe ve İngilizce soruda karşılaştır. Kalite, ilk yanıt süresi, hız ve VRAM ölç. İndirme yaklaşık 3–4 GB, başlamadan kullanıcıya haber ver.
  - Ölçüldü (23 Aralık 2026, RTX 3050 4 GB, 4096 bağlam, `scripts/Test-Models.cmd`). Metinde 78 yanıtın 61'i doğru, şimdiki hızlı modelle eşit. Otomatik puan 64'e 61'di, yanlış geçenler okunarak düzeltildi.
  - Düşünmede iki model de 8/8, görselde ikisi de 3/4. Tek model üç işi de yapabiliyor.
  - Hız saniyede 45,7'ye 52,8 birim, ilk yazı 0,28'e 0,11 saniye. VRAM 2750'ye 3010 MiB. 33 katmanın hepsi GPU'da, görsel parçası RAM'de.
  - İki model de Türkiye tarihi ve coğrafyasında güvenle yanlış yanıt veriyor. Bilgi sorularında web şart.
  - İlk ölçümdeki "C++" hatası testin profil etiketlerinden geliyordu, geri alındı. Test artık istemleri doğrudan Rust kaynağından okuyor.
  - İkinci ve üçüncü tur (`--focus`), ayarlanan ve daha önce görülmemiş sorular birlikte: kullanıcı hakkında sorular 24/46'dan 45/46'ya, toplam 105/138'den 122/138'e çıktı. Uydurma bilgiyi reddetme 35/36 ile aynı kaldı. Takip soruları 33/36'dan 28/36'ya düştü, özellikle "kısalt ve çevir" istekleri zayıf.
  - Yeni istem şimdiki hızlı modelde görülmemiş sorularda işe yaramadı, bu yüzden yalnızca Qwen3.5 ile kullanılıyor.
- [x] M.2 Aynı model hızlı sohbet, düşünme ve görsel işlerini tek başına yapabiliyorsa üç model yerine onu kullan. Model değiştirme beklemesi azalır.
  - Uygulandı (23 Aralık 2026): `qwen-main` kayıtlıysa sohbet, düşünme ve görsel tek yüklemeyle çalışıyor. Yüklenemezse eski üç modele dönülüyor. Görsel kodlayıcı RAM'de, 33 katmanın hepsi GPU'da.
  - `python/check_main_model.py` gerçek modelle geçti. Hazır modelde kısa yanıt 0,4–0,6 saniye, ilk görsel yanıt 12 saniye, düşünme sorusu 45 saniye. Düşünme sınırı dolarsa aynı model doğrudan yanıt veriyor.
  - Aynı gün düzeltildi: Qwen3'ün yönlendirme istemi Qwen3.5'te 30 sıradan sorunun 28'ini zor sayıyordu, her biri 20–45 saniye sürüyordu. Yeni istem 45 örneğin tamamında doğru, `python/bench_routing.py`.
  - İlk istem öneri isteklerinin 28'de 15'ini geri çeviriyordu. Yeni istem 28/28. Karşılığında uydurma bilgiyi reddetme 35/36'dan 30/36'ya indi, bu sorular web'e gitmeli.
  - Düşünme 1.400 birimde kesiliyor ve model yarım kalan düşünceden devam ediyor. Önceden düşünce atılıp tahmin yürütülüyordu.
  - "Kısalt ve İngilizceye çevir" istekleri: istenen dil artık koddan belirleniyor (`crates/mergen-core/src/reply_language.rs`) ve önceki yanıt isteğin yanına yeniden yazılıyor. 23 istek, ikişer deneme: yanlış dil veya yanlış metin 46'da 7'den 0'a indi. Otomatik puan 30/46'dan 34/46'ya çıktı. Kalan hatalar sözcük seçimi: "mırlamak" ve "maya" başka dillere bazen yanlış çevriliyor. Çok uzun yanıtlarda metin yeniden yazılmıyor.
  - Hafızadaki araç kaydı modele "Kullanıcının araçları" diye gidiyordu, "Hangi programlama dilini kullanıyorum?" sorusu bazen yanıtsız kalıyordu. Kaydın adı netleştirildi, gerçek modelde 6 denemenin 6'sı doğru.
  - Hermes, ses ve gerçek web bilgisayarda denendi (23 Aralık 2026, `python/check_live.py`, `python/check_speech.py`). Hermes 10 istekte 10 doğru plan yaptı, dosya silme, disk biçimlendirme ve şifre gösterme isteklerinde adım üretmedi.
  - Web'de model, birbirini tutmayan site parçalarından yanlış dolar kuru çıkardı ve bazı Türkçe sorulara İngilizce yanıt verdi. Kur artık Merkez Bankası'ndan, hava Open-Meteo'dan, yazılım sürümleri endoflife.date'ten doğrudan alınıyor. Merkez Bankası'nın sitesi 3,4–9,5 saniyede yanıt verdiği için yavaş kalırsa Avrupa Merkez Bankası kuru kullanılıyor. Kaynağa ulaşılamazsa tahmin yürütülmüyor.
  - Kalan: düşünme süresi (yaklaşık 30 saniye), son maç sonucu ve yürürlükteki asgari ücret gibi sorular, MERGEN.exe ile kullanıcı denemesi.
- [ ] M.3 İsteğe bağlı: 9B modeli yalnızca elle seçilen "derin yanıt" için dene. 4 GB VRAM'e sığmaz, bir kısmı RAM'de çalışır. Ana model olmayacak.
- Bitti sayılır: ölçümler buraya yazılır. Yeni model kalitede kazanır ve sesli sohbeti yavaşlatmazsa geçilir, yoksa şimdiki model kalır.

**Paket 3 — Süreç ve protokol** (11'in ön koşulu)
- [x] 3.1 **[O]** Durdur, Esc ve sesle araya girme tüm işçiyi kapatıyor, model yeniden yükleniyor. Önceki ölçümlerde ilk yükleme 10,75 ve 31,14 saniye. İstek bazında iptal ekle, süreç sonlandırmayı acil durdurmaya bırak. `chat.ts`, `MainWindow.cs` `StopWorker`
  - Uygulandı (23 Aralık 2026): Durdur ve sesle araya girme yalnızca o isteği kesiyor, model yüklü kalıyor. Sesle kesince o ana kadar söylenen yanıt kaydediliyor. Bilgisayarda ölçüldü: iptal 0,02 saniye, sonraki sorunun ilk sözcüğü 0,64 saniye. 5 saniyede durmazsa işçi eskisi gibi kapatılıyor. 20 ardışık iptal denenmedi.
- [x] 3.2 **[D, sahte bağlantıyla]** Mesajlarda istek kimliği yok. İptal anında geç gelen yanıt sonraki isteğe yazılabiliyor. Aynı eksik anlamsal arama işçisinde de var. JS, C#, Rust ve Python'da `id` kullan. `chat.ts`, `recall.rs`
- [x] 3.3 **[O]** Belge, OCR ve web yardımcılarında genel süre sınırı yok. Takılan yardımcı uygulamayı meşgul bırakır. `desktop/media.rs` `process`, `documents.rs`
- [x] 3.4 **[O]** Tek kopya denetimi yok. İkinci açılış aynı profili ve veritabanını kullanır. Var olan pencereyi öne getir. `Program.cs`
- [x] 3.5 **[O]** Ctrl+Shift+X her uygulamadan alınıyor. VS Code'da Uzantılar yerine MERGEN'i durdurur. Kısayolu ayarlanabilir yap, kayıt başarısızsa bildir. `MainWindow.cs`
- [x] 3.6 **[O]** WebView2 çökmesi ele alınmıyor (`ProcessFailed`). **[?]** F5 ile yenileme gizli sohbeti düşürebilir. `MainWindow.cs`
- [x] 3.7 **[O]** Anlamsal arama işçisinin komut satırı 30.370 karakter, Windows sınırı 32.767. Kaynağı stdin ile gönder. `recall.rs`
- [x] 3.8 `desktop_worker` programını `examples/` altından asıl bir binary hedefine taşı. `build.py`, testler ve README yollarını güncelle.
- Bitti sayılır: iptalden sonraki yanıt model yüklenmeden başlar, geç yanıt atılır, 20 ardışık iptalde sohbet karışmaz.

**Paket 4 — Belgeler ve ses**
- [x] 4.1 **[D]** DOCX sekme ve satır sonları siliniyor. "Fiyat⇥100 TL" "Fiyat100 TL" oluyor. `documents.py`
- [x] 4.2 (dosya önizlemesi hâlâ yalnızca UTF-8, `desktop/windows.rs`) **[D]** Türkçe Excel'den gelebilen cp1254 ve UTF-16 CSV/TXT dosyaları reddediliyor. `documents.py`
- [x] 4.3 **[D]** "YILLIK İZİN" ile "yıllık izin" eşleşmiyor. Web araması düzeltildi, belge analizi kaldı. `full_document.py`
- [x] 4.4 **[D]** Karşılaştırma aynı değeri bazen farklı gösteriyor. Parçalara bölmeden önce karşılaştır. `compare_documents.py`
- [x] 4.5 **[D]** "yaz" var olan dosyanın içeriğini değiştiriyor, onay ekranı kaybolacak metni göstermiyor. Fark göster ve yedek al. "ekle" yeni satırdan başlasın. `chat.ts`, `desktop/windows.rs`
- [x] 4.6 **[O]** Sesli sohbette 25 saniye içinde aynı sözü tekrarlamak yankı sayılıyor. Öksürük veya klavye sesi düşünme aşamasında yanıtı kesebiliyor. `LiveVoice.tsx`
  - Uygulandı (23 Aralık 2026): sesli sohbet baştan yazıldı (`python/speech.py`, `ui/src/LiveVoice.tsx`). Yankı, o an söylenen metinle karşılaştırılıp eleniyor. Tek darbe veya tıkırtı yanıtı kesmiyor.
  - Ses: Supertonic 3, yerel, Türkçe ve İngilizce. Üç erkek ses var, varsayılan "Derin". Ayarlar → Mikrofon'dan değişiyor. Yanıt yazılırken konuşmaya başlıyor.
  - Tanıma: Türkçe için ufakzeka-kulak, İngilizce için Nemotron 3.5. Whisper artık kullanılmıyor.
  - 40 gerçek Türkçe ve 20 gerçek İngilizce kayıtta yanlış sözcük oranı: Türkçe 32,4'ten 14,3'e, İngilizce yaklaşık 50'den 6,8'e indi (yüzde). Cümle başına tanıma 5,8 saniyeden 1 saniyenin altına indi.
  - Uçtan uca, kayıtlı sesle: son sözcükten sesli yanıta 2,2–3,7 saniye, araya girince susma 0,5–0,6 saniye.
  - Dikte artık konuşurken yazıyor, durdurunca 0,14 saniyede bitiyor, 10 dakikaya kadar sürüyor.
  - Bluetooth kulaklık varsayılansa ve başka mikrofon varsa o mikrofon kullanılıyor, kulaklığın sesi bozulmuyor.
  - Kalan: kullanıcının kendi sesi ve mikrofonuyla deneme.
- [x] 4.7 **[O]** (Ses ve belge için ayrı birer yardımcı var, ikisi de 5 dakika boşta kalınca kapanıyor.) Her belge sorusu ve dikte modeli baştan yüklüyor. Boşta kapanan tek bir medya işçisi kullan. `desktop/media.rs`
- [ ] Fiziksel mikrofon, hoparlör yankısı ve gerçek ağda AFAD doğrulaması.

**Paket 5 — Kurulum ve otomatik test**
- [ ] 5.1 **[D]** README'nin ilk adımı numpy kurmuyor, bu durumda resim ekleri "geçersiz dosya" oluyor. `visual_reader.py`
- [ ] 5.2 Python bağımlılıklarını sürümleriyle tek dosyada topla ve proje içi ortam kullan. İşçi şu an PATH üzerindeki `python` komutuna bağlı.
- [x] 5.3 GPU gerektirmeyen testler ve MERGEN.exe paketlemesi GitHub Actions üzerinde, `.github/workflows/check.yml`.

---

**11. Mobil erişim ve bildirimler**

**11.1 Arka plan çekirdeği**
- [x] Görevleri localStorage'dan ayrı bir `tasks.sqlite3` dosyasına taşı (WAL, sürümlü şema, UTC zaman). Mevcut kayıtları bir kez aktar.
- [x] Zamanlayıcıyı React'ten çıkar ve sohbet işçisinden ayır. İşçi tek istek işliyor ve boşta kapanıyor. Model yüklü olmadan çalışabilsin.
- [x] Bugünkü kayıp yollarını kapat **[O]**: kapatılmayan hatırlatma sonrakileri durduruyor, taslak metin veya açık panel hatırlatmayı susturuyor, tek seferlik hatırlatma gösterilmeden siliniyor, işlem hatası başarı sayılıyor. `Routines.tsx`
- [x] Bekliyor, tetiklendi ve görüldü durumları, kaçırılan görev, tekrar deneme ve sonuç kaydı.
- [x] Kapatınca tepsiye inme, tepside Çıkış seçeneği, isteğe bağlı Windows ile başlatma.
- [x] "Beni 5 dakika sonra uyar" cümlesiyle hatırlatma oluşturma.
- Bitti sayılır: pencere gizli ve model işçisi kapalıyken görev zamanında tetiklenir, uygulama yeniden açıldığında kaçırılan görev görünür.

**11.2 Bildirimler**
- [x] Önce Windows bildirimi. Görev zamanı, uzun analiz bitişi ve onay bekleyen işlem.
- [x] Sessiz saatler ve gizli sohbetten bildirim üretmeme.

**11.3 Telefondan erişim**
- [ ] Uzak kanal için ayrı ve dar bir işlem listesi. `setPermission`, ekran, terminal ve dosya yazma kapalı başlar. Mevcut işçi borudan gelen her isteği yerel arayüz sayar, doğrudan ağa açılmaz.
- [ ] İzin kaydına istek kaynağı (arayüz, zamanlayıcı, telefon) ekle. Tanınmayan işlem reddedilsin. `permissions.rs`
- [ ] QR ile cihaz eşleştirme, cihaz başına iptal edilebilir anahtar, uzak işlemler için ayrı kayıt.
- [ ] İstek kuyruğu ve istemci başına oturum. `Gate.pending` tek onay tutar ve araya giren her istek onu siler. Etkin sohbet seçimi veritabanında ortak tek satır.
- [ ] Telefon arayüzü: sohbet, geçmiş, görev listesi, hatırlatma ekleme.
- Bitti sayılır: eşleşmemiş cihaz ve listede olmayan işlem reddedilir, iptal edilen cihaz hemen düşer, acil durdurma uzak kanalı da keser.

**11.4 Telefon bildirimi ve uzaktan onay**
- [ ] Telefona bildirim. İçerikte varsayılan olarak ayrıntı gösterme.
- [ ] Belirli bir işleme bağlı, süreli ve tek kullanımlık uzaktan onay. Kapatma ve silme gibi işlemler ilk sürümde yalnızca bilgisayardan onaylanır.

**12. Proaktif asistan** (Paket 1 ve 2 bitmeden başlama, öneriler yanlış hafızaya dayanır)
- [ ] 12.1 Sabah özeti. Görevler, hava, seçilen haber konuları. Yalnızca okuma. Hava kaynağı hazır (Open-Meteo).
- [ ] 12.2 Tetikleyiciler. İzlenen klasöre yeni belge, AFAD kaydı, uzun işin bitişi. Her biri ayrı izinle, varsayılan kapalı.
- [ ] 12.3 Hafızadaki hedef ve alışkanlıklardan öneri. Önerinin nedeni gösterilir, reddedilen öneri azalır, günlük üst sınır bulunur.
- [ ] 12.4 Takvim ve e-posta. Önce salt okunur.

**Sıradan bağımsız eksikler**
- [ ] 5. aşama: görseller dizine yalnızca OCR metniyle giriyor. Yazısız görselleri aramak için görsel anlam vektörü gerekir.
- [ ] AFAD sorgusu "Maraş" gibi kısa adları ve il belirtilmeyen "son depremler" sorusunu karşılamıyor **[D]**.
- [ ] İki Instagram referansını izleyip istenen davranışları ilgili aşamaya yaz.

**Karar bekleyenler**
- Telefon bağlantı yöntemi (öneri: Tailscale üzerinden web uygulaması) ve telefon türü. 11.3'ten önce.
- `history.sqlite3` şifresiz. Yedekleme ve şifreleme kararı, 11.3'ten önce.

**Doğrulama kaydı**
- Kod incelemesi, Linux kopyasında: 75 Rust testi geçti, 2 atlandı. fmt, tsc, `test-intent.mjs` ve Chromium ile `test.mjs` geçti. Python'da 65 testin 41'i geçti, 24'ü atlandı (çoğu derlenmiş CLI olmadığı için).
- Bu incelemede çalıştırılmayanlar: MERGEN.exe, gerçek modeller, Whisper, Windows OCR, gerçek web araması, `test-desktop.mjs`, `test-assistant.mjs` ve `check_*` betikleri.
- Aynı günkü önceki kayıt: 75 Rust ve 60 Python testi geçti, sırasıyla 2 ve 5 atlandı. fmt, clippy, tsc, `test-intent.mjs`, `test.mjs` ve gerçek işçiyle `test-desktop.mjs` geçti.

### 21 Aralık 2026 — Kullanıcı geri bildirimi sonrası doğruluk ve arayüz

- Bugün ve dün sorularında Türkiye tarihi kullanılır. Güncel haberlerde tarihsiz ve tarih aralığı dışındaki sonuçlar elenir. Tek il için güncel deprem sorgusu AFAD’ın son 100 deprem tablosuna gider. Uygun kayıtlar saat, büyüklük ve derinlikle doğrudan gösterilir. Eksik kapsam ve bağlantı hatası ayrı bildirilir. Eski sonuçtan bugün deprem olmadığı çıkarımı yapılmaz. Kısa takip soruları aynı sohbet içindeki AFAD yanıtından il adını alabilir. Bu özellik genel amaçlı olay doğrulama değildir.
- Gerçek AFAD sayfasında 21 Aralık Muradiye kayıtları tarayıcı arama hizmetiyle görüldü. Windows test sürecinde doğrudan istek zaman aşımı verdi. Paket işçisi bu durumda doğrulayamadığını söyledi. Başarı, eksik kapsam, eski kayıt ve kesinti dalları örnek tablo ile sınandı. Gerçek ağda başarılı veri alımını ayrıca doğrula.
- Ses girişinde gürültü, tekrarlanan sözler, yankı ve düşük güven kontrolleri eklendi. Belirsiz metinler düzenleme veya iptal bekler. Kullanıcı tüm mesajları önce görmeyi seçebilir. Bu tercih yerel profilde tutulur. Fiziksel mikrofon ve hoparlör yankısı doğrulanmadı. Sesli sohbet ve Sesli oku aynı yerel erkek sesini kullanır. Türkçe Microsoft Tolga ile deneme cümlesinde orta perde 165 Hz’den 124 Hz’e indi. Uzun duraklamalar kısaltıldı. Ek ses modeli indirilmedi.
- Soldaki Araçlar menüsü, sohbet sabitleme ve yeniden adlandırma, doğrudan projede yeni sohbet, sade mesaj kutusu, dikte dalga görünümü, ayrı sesli görüşme ve kaynaklı yanıtların liste ve tablo görünümü eklendi. Projeler sohbetleri gruplar ve kısa metin bağlamı sağlar. Belge dizini ve hafıza ortaktır.
- Son birim testleri 75 Rust ve 60 Python başarılı, sırasıyla 2 ve 5 atlandı. Türkçe ve İngilizce örneklerle dikte, sesli sohbet, iptal, belirsiz metni silme, web takip sorusu, kaynak açma ve proje sohbeti testleri yapıldı. Son paketli MERGEN.exe ayrı WebView2 profilinde açıldı. Yeni araç düğmeleri, uygulama açma simülasyonu, boş dosya, dar görünüm, 40 MiB belgenin analizini iptal etme ve yeniden çalıştırma testi geçti. Beklenen Ankara yanıtı alındı. Önceki bölümlerdeki ses ve ekran bilgileri eski sürümlerin ölçümleridir.

### 21 Aralık 2026 - Hermes, ekran yardımı ve karşılıklı sesli iletişim

- Otomatik model seçimi ve açılışta qwen-fast hazırlığı korunuyor. 4 GB VRAM nedeniyle modeller sırayla yüklenir. Görüntü, karmaşık sohbet ve tekrar hızlı modele geçişte bekleme olabilir.
- Hermes artık kullanıcının adını belirttiği uygulamayı açmayı veya kapatmayı da önerebilir. Ekran görevinde izinli pencerenin erişilebilir öğelerinden hedef seçer. Model komut çalıştırmaz. Rust izinleri, en fazla altı adım, plan incelemesi ve eyleme özel onay korunur. Serbest kabuk ve denetimsiz ajan modu kapalı.
- Görevler paneli desteklenen başarılı Windows adımlarını kullanıcının seçimiyle yerel WebView2 profiline kaydeder. Örnek komut `Ders görevini çalıştır`. Tek seferlik ve günlük hatırlatma MERGEN açıkken çalışır. Yalnızca uygulama açan adımlar önceden açıkça seçilirse zamanında başlatılabilir. Gizli sohbette görevler kapalı. Bu özellik MERGEN katmanında, Hermes'in kendi kalıcı beceri ve cron ortamı kullanılmıyor.
- Ekran paneli seçilen görünür pencereyi PrintWindow ve UI Automation ile okur. Hedefi vurgulama, büyütme, periyodik yenileme, görsele soru, öğeye tıklama, değer değiştirme, kaydırma, imleç ve nokta seçimi var. Her eylemde onay ve yeniden gözlem var. İşlem kimliği, başlangıç zamanı, pencere başlığı ve öğe kimliği denetlenir. Nokta işlemi eski görüntüyü reddeder. Görüntüler sohbet geçmişine eklenmez. Parola öğeleri atlanır, görüntü pikselleri sansürlenmez.
- Sesli sohbet ve pencereye sesli yönlendirme için mikrofon açma, duraklama algılama, yerel Whisper, Windows TR/EN sesleri, yanıtı kesme, susturma ve kapatma eklendi. Canlı oturumda model bir kez hazırlanır, kapatınca bırakılır. Ctrl + Shift + X araçları durdurur.
- Yapay Türkçe örnekte Whisper base bir sözcüğü yanlış tanıdı. Canlı kullanımda kuruluysa small öncelikli. İki örnekte small ile yazıya çeviri 6,89 ve 6,00 saniye sürdü. Bunlar yalnızca iki yerel ölçüm ve yanıt üretimi hariç. Fiziksel mikrofon, yankı, farklı aksanlar ve tüm uygulamalarda erişilebilirlik doğrulanmadı. Özel çizimli, simge durumundaki, korumalı veya başlığı değişen pencerelerde yeniden seçim gerekebilir. Serbest biçimli sınırsız masaüstü otomasyonu ve uygulama kapalıyken görevler kapsam dışında.
- Doğrulama için `python/check_assistant.py`, `python/check_permissions.py`, `ui/test-assistant.mjs --model`, `ui/test-desktop.mjs --hermes` ve paketli Windows testi kullanılabilir. Aynı GPU'yu kullanan testleri sırayla çalıştır.
- 21 Aralık yerel doğrulaması. 75 Rust testi geçti, 2 isteğe bağlı test atlandı. Python birim testlerinde 56 geçti, 5 atlandı. İzin ve pencere köprüsü, TR/EN web arayüzü, komut ayrıştırma ve gerçek modellerle asistan testi geçti. Geçici Windows formunda ret ve kabul, alana 42 yazma, düğmeye basma, sonuç değişimini okuma, eski görüntüyü reddetme, Hermes ile hedef seçimi ve görsel analiz doğrulandı. 1360, 1140 ve 470 pikselde üst çubuk taşmadı. Kayıtlı görevi adla başlatma, günlük hatırlatma, zamanlı açma, üretilmiş sesle konuşma, araya girme ve mikrofonu bırakma doğrulandı. Uygulama başlatma ve mikrofon girişi testte simüle edildi. Masaüstü panel testinde otomatik Hermes yönlendirmesi ve planın eylem yapılmadan iptali de geçti.
- MERGEN.exe yeniden paketlendi. Ayrı profilde gerçek WebView2 testi yardımcı programın çıkarılmasını, üç yeni düğmeyi, TR/EN geçişini, boş dosya oluşturmayı, küçük görünümü ve büyük dosya analizinin iptal edilip yeniden başlatılmasını doğruladı. Yanıt Ankara oldu. Kullanıcının açık uygulamalarında işlem denenmedi.

### 21 Aralık 2026 — Göreve göre model seçimi ve Hermes

- Kullanıcı model veya ajan seçmek istemiyor. MERGEN.exe başlangıçta qwen-fast modelini arka planda hazırlar. Kısa sohbetler ve belirgin görevler doğrudan yönlendirilir. Belirsiz metinlerde yerel model zorluğu sınıflandırır. Gerektiğinde qwen-chat, görsellerde qwen-vision kullanılır. Eski masaüstü mod tercihleri yok sayılır. CLI ayrı kalır.
- 4 GB VRAM üzerinde qwen-fast yaklaşık 2,8 GB kullandı. Aynı anda tek model yüklenir. İşçi 15 dakika boş kaldığında kapanır. Yeniden başlatma ve model değişiminde bekleme olabilir. İlk iki ön yükleme ölçümü 10,75 ve 31,14 saniye. Bunlar sabit performans garantisi değildir.
- NousResearch Hermes Agent 0.19.0 proje içindeki .tools/hermes ortamında. Kurulum scripts/setup_hermes.py ile tekrarlanabilir. Tek yerel istek, geçici profil, kendi araçları kapalı. Tanınan Windows komutları mevcut hızlı yoldan gider. Belirsiz ve desteklenen görevlerde Hermes plan önerir. Rust doğrulaması ve plan incelemesi sonrasında her adım mevcut araç izinlerine tabidir.
- Deneme kapsamı Not Defteri, Paint ve Hesap Makinesi açma, masaüstü listeleme, adlı klasör veya boş TXT oluşturma, hostname ve whoami. En çok altı adım. Plan eksik veya hatalı olabilir, kullanıcı incelemesi korunmalı. Serbest kabuk, silme ve kapatma ilk denemede Hermes'e açılmadı.
- python/check_hermes.py geçici profilde iki Türkçe plan, engelleme, durdurma, klasör oluşturma reddi ve kabulü ile kısa İngilizce yanıt ve denklem için otomatik model seçimini sınar.
- 75 Rust testi geçti, iki isteğe bağlı test atlandı. ui/test-intent.mjs, ui/test.mjs ve ui/test-desktop.mjs --hermes geçti. Gerçek modelle otomatik plan ve iptal doğrulandı. Hermes isteklerinde Ollama yerel API ile aynı GPU ve bağlam ayarlarını koruyor. Son arayüz testinde tek yükleme ve 20,5 saniyelik plan çıkarımı görüldü. İlk yükleme, Python başlatma ve model değiştirme gecikmeleri ayrıca sürüyor.
- MERGEN.exe yeniden paketlendi. --smoke-test uygulama dosyalarını target/smoke-profile altında açar. Gerçek WebView2 ile TR/EN, boş dosya, simüle uygulama açma, belge analizini iptal edip tekrar başlatma ve Ankara yanıtı doğrulandı. Normal kullanıcı profili değiştirilmedi.
- Kullanıcının uzun vadeli hedefi ekranı görüp adım adım ilerleyen bir akış. 9. aşamada izinli ekran algısı, hedef pencere, eylem sonucunu tekrar gözlemleme, anlık durdurma ve yön değiştirme. 10. aşamada sesle kesme ve yönlendirme. İlk yerel uygulama yukarıdaki 8–10 notlarında.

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
8. Hermes Agent entegrasyon testi — tamamlandı.
9. Ekran algılama ve kontrol - seçilen pencere için yerel sürüm tamamlandı.
10. Sesli iletişim - yerel TR/EN sürümü tamamlandı.
11. **Mobil erişim ve bildirimler - sıradaki aşama.** Önce sağlamlaştırma paketleri 0–5.
12. Proaktif kişisel asistan.

## Devralma notları

Fotoğrafta ilk dört aşama işaretli. Beşinci aşamayla ilgili mevcut özellikler yukarıda ayrıca belirtildi. Dikte ve karşılıklı sesli iletişim ayrı seçenekler. Yüklenen görselleri inceleme ile canlı ekran kontrolü ayrı işlevler.

Önceki ara geliştirmelerden biri web entegrasyonuydu. Masaüstünde Web varsayılan olarak Otomatik. Kullanıcı çevrimiçi çalışmaya izin veriyor. Kaynak sayfası okuma, alıntılar, haber başlıkları ve kısa süreli önbellek eklendi. MERGEN.exe yeniden derlendi ve Windows testi geçti. Yerel çalışma ağacında henüz commit edilmemiş değişiklikler var.

<div align="center">
  <img src="../ui/mark.svg" width="72" alt="">
  <h1>MERGEN</h1>
  <p><strong>Türkçe ve İngilizce konuşan, bilgisayarında çalışan Windows asistanı.</strong><br>
  Dosyaların hakkında soru sor, mesajını dikte et veya önceki bir sohbete kaldığın yerden devam et.</p>
  <p><a href="../README.md">English</a> &nbsp;·&nbsp; <strong>Türkçe</strong></p>
  <p><a href="#ilk-sohbet">İlk sohbet</a> &nbsp;·&nbsp; <a href="#kurulum">Kurulum</a> &nbsp;·&nbsp; <a href="#gizlilik">Gizlilik</a> &nbsp;·&nbsp; <a href="#geliştirme">Geliştirme</a></p>
</div>

![MERGEN’in Türkçe ana ekranı ve sohbet araçları](images/home-tr.png)

MERGEN, **Qwen3 4B Instruct** modelini bilgisayarında Ollama ile çalıştırır. Gerekli modelleri kurduktan sonra Web’i kapatarak çevrimdışı çalışabilirsin. **TR / EN** düğmeleri menülerin dilini değiştirir. MERGEN her mesajın dilini ayrı değerlendirir.

Masaüstünde **Web · Otomatik** varsayılan olarak açıktır. MERGEN bilgi ve güncellik gerektiren soruları yerel kurallarla belirler. Takip soruları, kişisel sorular, kod ve metin düzenleme yerel modelde kalır. Web sonuç vermezse yerel model yanıtlar ve yanıt doğrulanmadı olarak işaretlenir. Güncel bilgi gereken sorularda tahmin yürütülmez. Arama sırasında mevcut soru DuckDuckGo, Bing, Wikipedia veya Google Haberler’e gönderilebilir. Sohbet geçmişi, hafıza ve dosyalar gönderilmez. “Bunu araştır” dersen bir önceki sorun aranır. Gizli sohbetlerde ve ekli mesajlarda arama yapılmaz. Uygun kısa sorularda aramayı zorlamak için **Web · Her zaman**, hassas bilgi paylaşmadan önce **Web · Kapalı** seçeneğini kullan. Yanıtın altındaki kaynakları açıp alıntıları ve bağlantıları inceleyebilirsin. MERGEN en fazla beş herkese açık HTTPS sayfasına paralel bağlanıp ilgili bölümleri seçer. Yerel model en fazla üç kaynağı karşılaştırır. Yanıttaki numaraya tıklayarak alıntıyı inceleyebilirsin. Betik, üyelik veya oturum gerektiren sitelerde yalnızca arama özeti bulunabilir. Bu durumda kaynak ayrıca etiketlenir. Sayfa metni içeren ve anlık veri gerektirmeyen son arama üç dakika bellekte tutulabilir. Yeniden yanıt istediğinde arama yenilenir.

## İlk sohbet

Kurulum hazırsa proje klasöründeki **`MERGEN.exe`** dosyasına çift tıkla. Kaynak kodunu yeni indirdiysen önce [kurulum adımlarını](#kurulum) tamamla.

1. Proje notlarını sohbet kutusuna sürükle veya ataç simgesiyle seç.
2. **“Proje kodu nedir?”** diye sor. Yanıttaki **Kaynaklar** bölümünü açarak ilgili metni kontrol et.
3. Aynı sohbette **“When is the project due?”** diye sor. MERGEN dosyayı yeniden yüklemeni istemeden İngilizce yanıt verir.

<details>
<summary><strong>Yanıtı ve kullanılan kaynağı gör</strong></summary>

![Proje kodunu gösteren Türkçe yanıt ve dosyadan alınan metin](images/sources.png)

</details>

| İşlem | Nasıl yapılır? |
| --- | --- |
| Teklif veya sürüm karşılaştırma | İki ila dört belge ekle ve **Karşılaştır** seçeneğini aç. Aynı, farklı ve tek belgede bulunan değerleri filtrele. Kaynağı görmek için hücreye tıkla. |
| Belgenin tamamını inceleme | Dosya ekleyip **Tam belge analizi** veya **Özetle** seçeneğini kullan. MERGEN çıkarılan metnin tamamını tarar ve seçilen bölümleri birleştirir. Numaralı kaynakları açarak ayrıntıları kontrol edebilir, **Esc** ile işlemi iptal edebilirsin. |
| Dikte | **Ayarlar → Mikrofon** bölümünden aygıtını seç ve dene. Sohbette mikrofon simgesine bas. 60 saniyeye kadar konuşabilir, ardından metni düzenleyip gönderebilirsin. |
| Birden fazla dosya ekleme | Her biri en fazla 40 MiB olan dört TXT, MD, CSV, DOCX, PDF, PNG, JPEG, WebP veya BMP ekleyebilirsin. Kayıtlı sohbetler kendi arama dizinlerini tekrar kullanır. Sohbeti sildiğinde dizin de silinir. |
| Tarama ve grafik okuma | MERGEN taranmış PDF ve ekran görüntülerini Windows'ta kurulu Türkçe ve İngilizce metin tanıma desteğiyle okur. Görsel dosyalarındaki basit renkli dikey sütunların boy sırasını tahmin eder. Etiketleri ve sayıları özgün görselden doğrula. Qwen3-VL kuruluysa resim ekleri otomatik olarak Görsel modunda incelenir. |
| Eski sohbetleri bulma | **Ctrl + K** ile ara. İlgili sohbetleri **Projeler** altında grupla. |
| Hafızayı yönetme | **Kişisel hafıza** bölümünde kayıtları incele, düzenle veya sil. Otomatik öğrenmeyi buradan kapatabilirsin. |
| Küçük pencere | Ayarlarda **Hızlı erişim** seçeneğini etkinleştir. MERGEN çalışırken **Ctrl + Alt + M** tuşlarına bas. |
| Performansı izleme | **Model yöneticisi** donanım kullanımını ve yanıt sürelerini gösterir. Model yüklenirken NVIDIA kartında 2.900 MiB’den az boş bellek varsa sohbet işlemciyi kullanır. |

## Sohbet denetimleri

- **Otomatik model seçimi** açılışta qwen-fast modelini arka planda hazırlar. Belirsiz metin görevlerinin zorluğunu yerel model değerlendirir. Karmaşık sorularda kuruluysa qwen-chat, görsellerde qwen-vision kullanılır. Aynı anda bir model bellekte tutulur.
- **Hermes Agent** için proje kökünde bir kez `python scripts/setup_hermes.py` çalıştır. “Bilgisayar adımı ve kullanıcı adımı birlikte göster” gibi görevlerde MERGEN kendiliğinden bir plan sunar. Planı inceleyip iptal edebilir veya uygulayabilirsin. Araç izinleri ayrıca kontrol edilir.
- Kayıtlı bir yanıtın altındaki **Düzenle ve dallandır**, **Yeniden yanıtla** ve **Buradan dallandır** seçenekleri özgün sohbeti korur. Önce taslağını gönder veya temizle.
- **Kişisel hafıza** bölümünde tercihleri, ilişkileri ve hedefleri yönetebilirsin. **Projeler** bölümündeki kısa notlar o projedeki normal metin sohbetlerine eklenir. Gizli sohbetlerde kişisel hafıza ve proje notları kullanılmaz.
- **Kaynaklar** içinde alıntılarda arama yapabilirsin. Dikte, Whisper Small kuruluysa onu, yoksa Base modelini kullanır.

## Sohbet ve doğrulama

Sol menüde sohbetin yanındaki üç noktadan sabitleme ve yeniden adlandırma seçeneklerine ulaşabilirsin. Araçlar menüsünde belgeler, dosya yöneticisi, hafıza, model bilgileri ve istem kitaplığı var. Projeler içinden sohbet başlattığında kaydedilen sohbet projeye bağlanır.

Mesaj kutusundaki mikrofon dikteyi, yanındaki ses dalgası karşılıklı konuşmayı açar. Sesli görüşmede **Her mesajı göndermeden önce göster** seçeneğiyle metni düzenleyebilir veya silebilirsin. Düşük güvenli sonuçlar ayrıca inceleme bekler. Sesli okuma ve sesli sohbet aynı Windows sesini kullanır.

Güncel deprem sorgusunda il adını yaz. MERGEN, AFAD’ın son 100 kaydını Türkiye saatine göre kontrol eder. Eşleşme olmaması tüm güne dair sonuç vermez. Bağlantı kesilirse [AFAD son depremler](https://deprem.afad.gov.tr/last-earthquakes.html) bağlantısını doğrudan açabilirsin.

## Ekran, ses ve görevler

- **Ekran** bölümünden açık bir pencere seç. **Bana göster** uygun öğeyi işaretler. **Görsele sor** o anki görüntüyü yerel görsel modele gönderir. **Canlı izle** açıkken MERGEN yaklaşık üç saniye arayla yeni görüntü ister. Öğeyi seçince izleme durur. Hassas içeriği önce gizle. Ekran görüntüsünde görünen bilgiler otomatik sansürlenmez.
- **Uygula** ile örneğin `Arama alanına "Ankara" yaz ve Ara düğmesine tıkla` diyebilirsin. Penceredeki adları kullan. En fazla altı adım çalışır. Her işlem için hedefi ve yazılacak metni inceleyip onayla. Bir alanı değiştirmek içeriğini değiştirir. Bir öğe erişilebilir değilse genişletilmiş önizlemede Shift ile tıklayarak bir nokta seçebilirsin. Pencere değişince tekrar seçmen gerekebilir.
- **Sesli sohbet** mikrofonu açar. Cümle sonunda kısa bir süre durakla. Sesli yanıtı konuşarak veya kesme düğmesiyle durdurabilirsin. **Ekran** panelindeki ses düğmesi aynı konuşma akışını seçilen pencereye bağlar. Mikrofon, Windows sesleri ve yerel Whisper ağırlıkları gerekir. Kulaklık hoparlör yankısını azaltır.
- **Görevler** bölümünde bir istek yaz veya uygun bir Windows işleminden sonra **Başarılı adımları kullan** seçeneğini kullan. Örneğin görevi **Ders** adıyla kaydet ve `Ders görevini çalıştır` yaz veya söyle. Adla çağrılan planı inceleyip onayla. Kayıtlar WebView2 profilinde açık metin olarak tutulur. Parola kaydetme. Gizli sohbette görevler kullanılamaz.
- Tek seferlik veya günlük zamanlama MERGEN açıkken çalışır. Otomatik başlatmayı yalnızca uygulama açan kayıtlı adımlar için ayrıca seçebilirsin. İki dakika ve üzeri gecikmede yalnızca hatırlatma gösterilir. Diğer görevler başlatmanı bekler.
- **Ctrl + Shift + X** araçları durdurur. Yeniden açmak için Ayarlar → Araçlar ve Yetkiler bölümünü kullan. Tamamlanmış işlemler kendiliğinden geri alınmaz.

## Araç izinleri

**Ayarlar → Araçlar ve Yetkiler** bölümünde web, dosyalar, mikrofon, pano, uygulamalar, terminal, Hermes ve ekran için bir izin seç. “Her seferinde sor” seçeneği yalnızca ekrandaki isteğe izin verir. Onay iki dakika içinde verilmezse istek iptal edilir. Dizinden kaldırma daima onay ister ve kaynak dosyayı silmez.

- **Klasör seç** yeni belgeleri, ekleri ve yeniden dizinlemeyi o klasör ve alt klasörleriyle sınırlar. Ekleri **Dosya ekle** ile seç. Daha önce kaydedilmiş kopyalar ve model dosyaları bu sınırın dışındadır.
- **Ctrl+Shift+X** veya üst çubuktaki kalkan etkin yanıtı, yardımcı işlemleri ve kaydı durdurur. Durdurma uygulama yeniden açıldığında da geçerlidir. Ayarlardan **Araçları etkinleştir** ile devam et. İzinleri sıfırlamak klasör sınırını kaldırır ve durdurmayı korur.
- **İşlem geçmişi** en son 20 kararı ve sonuçları gösterir. Profilde en fazla 100 kayıt saklanır. Bu kayıtlarda dosya yolu, soru veya pano içeriği bulunmaz. Gizli sohbetlerde yeni işlem kaydı tutulmaz.

Bu ayarlar MERGEN masaüstüne uygulanır. Komut satırı ayrı çalışır. Uygulamalar varsayılan olarak onay sormadan açılır. Açıkça engellenmiş veya durdurulmuş araçlar çalışmaz. Pencere kapatma, dosya yazma, geri dönüşüme taşıma ve terminal işlemleri onay ister.

## Windows ile doğal dilde çalışma

Normal veya gizli sohbette, dosya eklemeden isteğini doğrudan yaz. Özel bir komut gerekmez.

- “Masaüstünde Projeler adında bir klasör oluştur ve Not Defteri’ni aç.”
- “Spotify’ı aç ve Visual Studio Code’u kapat.”
- “Masaüstünde Plan adında bir metin dosyası oluştur.”
- Masaüstünde Plan.txt dosyasına “Toplantı saat 14.00” yaz.
- “Masaüstüne boş dosya aç.” Ardından “Az önce oluşturduğun dosyayı sil.”
- “Plan.txt dosyasını Arşiv klasörüne taşı.”
- “Bilgisayarımın adını göster.”

İstekler Türkçe ve İngilizce cümle kalıplarıyla eşleştirilir. Tek iletide en fazla altı işlem çalışır. Adımlar sırayla onaylanır. Ret veya hata sonraki adımları durdurur. Önceden biten işlemler geri alınmaz. Bir mesajdaki model yanıtları, web sonuçları ve belge içerikleri işlem başlatamaz.

Windows uygulama kataloğu, kayıtlı program yolları, yerel kısayollar ve yaygın kurulum dizinleri taranır. Açarken EXE seçimi gerekmez. Tek bir güvenilir eşleşme bulunamazsa uygulama açılmaz. “Microsoft Edge i kapat” ve “Epic Gamesi kapat” gibi isteklerde Türkçe ekler de tanınır. MERGEN kapatma isteğinden sonra pencerenin durumunu kontrol eder. Kaydetme sorularını kullanıcıya bırakır. Epic Games Launcher yalnızca arka planda kalırsa zorla kapatmadan önce ayrı onay ister. Bu işlem indirmeleri veya güncellemeleri kesebilir. Varsayılan yanıt Hayır’dır. Terminal yalnızca hostname ve whoami çalıştırır.

İsimsiz boş metin dosyasının adı Yeni Dosya.txt olur. Ad doluysa Yeni Dosya (2).txt gibi boşta olan bir ad seçilir. Tek dosya oluşturduktan hemen sonra aynı sohbette “onu sil” diyebilirsin. Silme onay kartında dosyanın adını kontrol et.

Masaüstü açıkça belirtilmişse Windows’un Masaüstü konumu kullanılır. Seçili klasör bu konumu kapsamıyorsa istek reddedilir. Konum belirtmediğinde izinli klasör kullanılır. Dosya okuma, düzenleme, listeleme ve terminal sonuçları sohbet geçmişine yazılmaz. Diğer isteklerin metni ve sonuçları normal sohbette geçmişe kaydedilir.

## Windows dosya yöneticisi

**Ayarlar → Araçlar ve Yetkiler → Klasör seç** ile çalışma klasörünü belirle. Ardından kenar çubuğundan **Dosya yöneticisi** bölümünü aç. **Belgeler** arama dizinini yönetir. Dosya yöneticisindeki işlemler doğrudan diske uygulanır.

- Seçili klasörde ve alt klasörlerde desteklenen belgeleri ada göre filtreleyebilirsin. UTF-8 TXT, MD ve CSV dosyalarını önizleme ve oluşturma sınırı 256 KiB.
- Bir belgeyi seçip **Kopyala** veya **Taşı veya adlandır** ile hedefi izinli klasöre göre yaz. Örneğin `Arşiv/Notlar.txt` için önce Arşiv klasörünü oluştur. Uzantıyı koru. Kopyalama sınırı 40 MiB.
- Yazma işlemleri her seferinde onay ister. Oluşturma, taşıma ve kopyalama var olan bir hedefin üzerine yazmaz. Önizle → Düzenle ile metni değiştirebilirsin. Dosya bu sırada değişirse işlem iptal edilir. Geri dönüşüme taşı seçeneği yerel sabit disklerdeki desteklenen belgeler içindir. Bağlantılar ve klasör dışı yollar desteklenmez. Gizli sohbette onayladığın disk değişiklikleri kalıcıdır.

## Gizlilik

> [!IMPORTANT]
> Normal sohbetler, küçültülmüş resimler, eklerden çıkarılan metinler, kişisel hafıza ve ortak belge dizini varsayılan olarak `data/sohbetler/` klasöründe **şifresiz** saklanır. Görüşmenin geçmişe ve hafızaya eklenmemesi için **Gizli sohbet** seçeneğini kullan.

- **Ekler** kayıtlı sohbete bağlıdır. Eki yazı kutusundan kaldırınca sonraki sorularda kullanılmaz. Sohbeti silince saklanan görseller, dosya metni ve kaynaklar da silinir. Dallar kendi kopyalarını korur.
- **Belgeler** ayrı bir ortak dizin kullanır. Buraya eklenen dosyaları aynı panelden kaldırabilirsin. Sohbeti silmek **Kişisel hafıza** kayıtlarını da silmez.
- **Gizli sohbet** kayıtlı geçmişe, kişisel hafızaya ve ortak belge dizinine erişmez. Doğrudan eklediğin dosyalar oturumda kalır. Dikte sesi bilgisayarında işlenir.
- **Tercihler ve projeler** `%LOCALAPPDATA%\MERGEN\profile` klasöründe tutulur. Projeler aynı hafızayı paylaşır.

## Kurulum

GitHub deposu kaynak kodunu içerir. EXE, model dosyaları ve kişisel veriler Git dışında tutulur. İlk kurulumda bağımlılıklar, WebView2 SDK, Ollama ve model için internet gerekir. Motor ve sohbet modeli toplam **yaklaşık 4 GB** indirme gerektirir. Dosyaların açılması için ek disk alanı ayır.

**Windows x64** üzerinde Git, Rust 1.89+ (MSVC), Visual Studio C++ Build Tools, Windows SDK, pip ile Python 3.11+, npm ile Node.js, `curl.exe`, .NET Framework 4.8 ve WebView2 Runtime gerekir. Aşağıdaki komutları `python` komutunun çalıştığı bir Developer PowerShell penceresinde çalıştır.

### 1. Uygulamayı derle ve modeli indir

```powershell
git clone https://github.com/canaslann/MERGEN.git
Set-Location MERGEN
python -m pip install Pillow
cargo build --release --locked -p mergen-cli
cargo build --release --locked -p mergen-cli --example desktop_worker
npm.cmd --prefix ui ci
npm.cmd --prefix ui run build
python scripts/setup_engine.py --with-instruct
python ui/windows/build.py
```

### 2. Modeli bir kez kaydet ve uygulamayı aç

Masaüstü uygulaması `data/engine-test` klasöründeki model kayıtlarını okur. Aşağıdaki komutlar indirdiğin modeli `qwen-fast` adıyla kaydeder.

```powershell
$env:MERGEN_HOME = Join-Path $PWD 'data\engine-test'
$model = Get-Content .tools\ollama\instruct-model.json -Raw -Encoding UTF8 | ConvertFrom-Json
.\target\release\mergen.exe model add qwen-fast "$($model.path)"
.\MERGEN.exe
```

Sonraki açılışlarda proje klasöründeki `MERGEN.exe` dosyasına çift tıklaman yeterli. `.tools` ve `data` klasörlerini yanında tut. `target/release` altındaki program komut satırı sürümüdür.

### 3. İsteğe bağlı özellikleri kur

İhtiyacın olan komut gruplarını uygulamanın kullandığı Python ile çalıştır. MERGEN, Python’u yalıtılmış modda başlatır. Yalnızca kullanıcı hesabına kurulan paketlere erişemez.

```powershell
# Thinking + Vision / Düşünme ve Görsel
$env:MERGEN_HOME = Join-Path $PWD 'data\engine-test'
python scripts/setup_engine.py --with-chat
$chat = Get-Content .tools\ollama\chat-model.json -Raw -Encoding UTF8 | ConvertFrom-Json
.\target\release\mergen.exe model add qwen-chat "$($chat.path)"
python -m pip install numpy Pillow
python scripts/setup_vision.py
$vision = Get-Content .tools\ollama\vision-model.json -Raw -Encoding UTF8 | ConvertFrom-Json
.\target\release\mergen.exe model add qwen-vision "$($vision.path)"

# PDF
python -m pip install --target .tools/documents pypdf==7.4.2

# Dictation / Dikte
python -m pip install numpy requests tqdm platformdirs
python scripts/setup_voice.py

# Semantic search / Anlamsal arama
python -m pip install numpy onnxruntime tokenizers
python scripts/setup_recall.py
```

## Geliştirme

[Masaüstü uygulaması](../ui/README.md) · [Komut satırı](cli.md) · [Model motoru](engine.md) · [Hafıza ve arama](memory.md)

Proje klasöründen aşağıdaki testleri çalıştırabilirsin.

```powershell
cargo build --workspace --locked
cargo test --workspace --locked
python -X utf8 -m unittest discover -s python/tests
```

Masaüstü testini çalıştırmadan önce açık MERGEN oturumlarını kapat. `python -X utf8 python/check_desktop.py` komutu kurulu modeli ve geçici bir sohbet klasörünü kullanır.

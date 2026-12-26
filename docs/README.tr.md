<div align="center">
  <img src="../ui/mark.svg" width="72" alt="">
  <h1>MERGEN</h1>
  <p><strong>Türkçe ve İngilizce konuşan, bilgisayarında çalışan Windows asistanı.</strong><br>
  Dosyaların hakkında soru sor, mesajını dikte et veya önceki bir sohbete kaldığın yerden devam et.</p>
  <p><a href="../README.md">English</a> &nbsp;·&nbsp; <strong>Türkçe</strong></p>
  <p><a href="#ilk-sohbet">İlk sohbet</a> &nbsp;·&nbsp; <a href="#kurulum">Kurulum</a> &nbsp;·&nbsp; <a href="#gizlilik">Gizlilik</a> &nbsp;·&nbsp; <a href="#geliştirme">Geliştirme</a></p>
</div>

![MERGEN’in Türkçe ana ekranı, mesaj kutusu, ses düğmesi, Ekran ve Görevler](images/home-tr.png)

MERGEN modeli bilgisayarında kendi Ollama kurulumuyla çalıştırır. `qwen-main` adıyla kayıtlıysa **Qwen3.5 4B**, değilse **Qwen3 4B Instruct** kullanılır. Gerekli modelleri kurduktan sonra Web’i kapatarak çevrimdışı çalışabilirsin. Menü dilini ve dört temadan birini (Siyah, Grafit, Petrol, Gündüz) **Ayarlar** bölümünden seçebilirsin. MERGEN her mesajın dilini ayrı değerlendirir.

Masaüstünde **Web · Otomatik** varsayılan olarak açıktır. MERGEN bilgi ve güncellik gerektiren soruları yerel kurallarla belirler. Takip soruları, kişisel sorular, kod ve metin düzenleme yerel modelde kalır. Web sonuç vermezse yerel model yanıtlar ve yanıt doğrulanmadı olarak işaretlenir. Güncel bilgi gereken sorularda tahmin yürütülmez. Arama sırasında mevcut soru DuckDuckGo, Bing, Wikipedia veya Google Haberler’e gönderilebilir. Döviz kuru Merkez Bankası’ndan, o yavaşsa [Frankfurter](https://frankfurter.dev/) üzerinden Avrupa Merkez Bankası’ndan, hava durumu [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) kaynağından, yazılım sürümleri [endoflife.date](https://endoflife.date/) adresinden alınır. Bu kaynaklara yalnızca şehir veya ürün adı gider. Sohbet geçmişi, hafıza ve dosyalar gönderilmez. “Bunu araştır” dersen bir önceki sorun aranır. Gizli sohbetlerde ve ekli mesajlarda arama yapılmaz. Uygun kısa sorularda aramayı zorlamak için **Web · Her zaman**, hassas bilgi paylaşmadan önce **Web · Kapalı** seçeneğini kullan. Yanıtın altındaki kaynakları açıp alıntıları ve bağlantıları inceleyebilirsin. MERGEN en fazla beş herkese açık HTTPS sayfasına paralel bağlanıp ilgili bölümleri seçer. Yerel model en fazla üç kaynağı karşılaştırır. Yanıttaki numaraya tıklayarak alıntıyı inceleyebilirsin. Betik, üyelik veya oturum gerektiren sitelerde yalnızca arama özeti bulunabilir. Bu durumda kaynak ayrıca etiketlenir. Sayfa metni içeren ve anlık veri gerektirmeyen son arama üç dakika bellekte tutulabilir. Yeniden yanıt istediğinde arama yenilenir.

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
| Dikte | **Ayarlar → Mikrofon** bölümünden aygıtını seç ve dene. Sohbette mikrofon simgesine bas. Sözlerin konuşurken ekrana yazılır. 10 dakikaya kadar konuşabilir, ardından metni düzenleyip gönderebilirsin. |
| Birden fazla dosya ekleme | Her biri en fazla 40 MiB olan dört TXT, MD, CSV, DOCX, PDF, PNG, JPEG, WebP veya BMP ekleyebilirsin. Kayıtlı sohbetler kendi arama dizinlerini tekrar kullanır. Sohbeti sildiğinde dizin de silinir. |
| Tarama ve grafik okuma | MERGEN taranmış PDF ve ekran görüntülerini Windows'ta kurulu Türkçe ve İngilizce metin tanıma desteğiyle okur. Görsel dosyalarındaki basit renkli dikey sütunların boy sırasını tahmin eder. Etiketleri ve sayıları özgün görselden doğrula. Qwen3-VL kuruluysa resim ekleri otomatik olarak Görsel modunda incelenir. |
| Özellikleri öğrenme | **“Neler yapabiliyorsun?”** diye sor. Yanıt gerçek özellikleri o anki izinlerine göre anlatır. “Dosyalarla neler yapabiliyorsun?” gibi tek bir konu da sorabilirsin. |
| Müzik çalma | **“Spotify’dan Motive Exorcist şarkısını aç”** de. MERGEN, Spotify uygulamasında ilk sonucu başlatır ve çaldığını kontrol eder. Çalma listesi ve albümlerde sonuçları açar, seçimi sana bırakır. |
| Eski sohbetleri bulma | **Ctrl + K** sohbetleri, araçları ve komutları arar. İlgili sohbetleri **Projeler** altında grupla. |
| Hafızayı yönetme | **Kişisel hafıza** bölümünde kayıtları incele, düzenle veya sil. Otomatik öğrenmeyi buradan kapatabilirsin. |
| Küçük pencere | Ayarlarda **Hızlı erişim** seçeneğini etkinleştir. MERGEN çalışırken **Ctrl + Alt + M** tuşlarına bas. |
| Performansı izleme | **Model yöneticisi** donanım kullanımını ve yanıt sürelerini gösterir. Model yüklenirken NVIDIA kartında 2.900 MiB’den az boş bellek varsa sohbet işlemciyi kullanır. |

## Sohbet denetimleri

- **Otomatik model seçimi** açılışta qwen-fast modelini arka planda hazırlar. Belirsiz metin görevlerinin zorluğunu yerel model değerlendirir. Karmaşık sorularda kuruluysa qwen-chat, görsellerde qwen-vision kullanılır. Aynı anda bir model bellekte tutulur. `qwen-main` kayıtlıysa Qwen3.5 üç işi de yeniden yüklenmeden yapar. Yüklenemezse MERGEN ayrı modellere döner.
- **Günlük dille istekler:** Hazır kurallara uymayan istekleri yerel model okur. Masaüstü, Belgeler, İndirilenler, Resimler, Müzik ve Videolar klasörlerindeki adları ve MERGEN’in son yaptıklarını görerek adım önerir. MERGEN her adımı denetler ve hedefi sen söylediysen çalıştırır. Tahmin etmesi gerekiyorsa önce sorar, “evet” deyince yapar. Dosya içerikleri buna dahil değildir.
- **Ekran paneli** öğeleri yüklü modelle seçer. Hedefini yazıp **Uygula** dersen MERGEN pencereye bakar, bir adım atar ve yeniden bakar, en fazla 8 adım. İsteğinde yoksa silme, gönderme ve ödeme gibi düğmelerden önce durur.
- Kayıtlı bir yanıtın altındaki **Düzenle ve dallandır**, **Yeniden yanıtla** ve **Buradan dallandır** seçenekleri özgün sohbeti korur. Önce taslağını gönder veya temizle.
- **Kişisel hafıza** bölümünde tercihleri, ilişkileri ve hedefleri yönetebilirsin. **Projeler** bölümündeki kısa notlar o projedeki normal metin sohbetlerine eklenir. Gizli sohbetlerde kişisel hafıza ve proje notları kullanılmaz.
- **Kaynaklar** içinde alıntılarda arama yapabilirsin. Konuşma tanıma bilgisayarında çalışır. Türkçeyi [ufakzeka-kulak](https://huggingface.co/veripazari/ufakzeka-kulak) (Apache-2.0), İngilizceyi [Nemotron 3.5 ASR](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b) (OpenMDW-1.1) tanır.

## Sohbet ve doğrulama

Sol menüde sohbetin yanındaki üç noktadan sabitleme ve yeniden adlandırma seçeneklerine ulaşabilirsin. Araçlar menüsünde belgeler, dosya yöneticisi, hafıza, model bilgileri ve istem kitaplığı var. Projeler içinden sohbet başlattığında kaydedilen sohbet projeye bağlanır.

Mesaj kutusundaki mikrofon dikteyi, yanındaki ses dalgası karşılıklı konuşmayı açar. Sesli görüşmede **Her mesajı göndermeden önce göster** seçeneğiyle metni düzenleyebilir veya silebilirsin. Sesli okuma ve sesli sohbet aynı sesi kullanır.

Güncel deprem sorgusunda il adını yaz. MERGEN, AFAD’ın son 100 kaydını Türkiye saatine göre kontrol eder. Eşleşme olmaması tüm güne dair sonuç vermez. Bağlantı kesilirse [AFAD son depremler](https://deprem.afad.gov.tr/last-earthquakes.html) bağlantısını doğrudan açabilirsin.

## Ekran, ses ve görevler

- **Ekran** bölümünden açık bir pencere seç. **Bana göster** uygun öğeyi işaretler. **Görsele sor** o anki görüntüyü yerel görsel modele gönderir. **Canlı izle** açıkken MERGEN yaklaşık üç saniye arayla yeni görüntü ister. Öğeyi seçince izleme durur. Hassas içeriği önce gizle. Ekran görüntüsünde görünen bilgiler otomatik sansürlenmez.
- **Uygula** ile örneğin `Arama alanına "Ankara" yaz ve Ara düğmesine tıkla` diyebilirsin. Penceredeki adları kullan. En fazla altı adım çalışır. **Doğrudan yap** açıkken adımlar sormadan uygulanır. Bir alanı değiştirmek içeriğini değiştirir. Bir öğe erişilebilir değilse genişletilmiş önizlemede Shift ile tıklayarak bir nokta seçebilirsin. Pencere değişince tekrar seçmen gerekebilir.
- **Sesli sohbet** Türkçe ve İngilizce dinler ve konuşur. MERGEN yanıtın ilk cümlesi hazır olunca konuşmaya başlar. İstediğin an konuşarak sözünü kesebilirsin, öksürük veya kendi yankısı onu durdurmaz. Sesi [Supertonic 3](https://github.com/supertone-inc/supertonic) (OpenRAIL-M) üretir. **Ayarlar → Mikrofon** altında üç erkek sesi var. Yerel ses kurulu değilse Windows sesi kullanılır. **Ekran** panelindeki ses düğmesi aynı konuşma akışını seçilen pencereye bağlar. Bluetooth kulaklığın mikrofonu açılınca Windows sesi telefon kalitesine düşürür. Bu yüzden sen bir mikrofon seçmediysen MERGEN başka bir mikrofonu tercih eder.
- **Görevler** bölümünde bir istek yaz veya uygun bir Windows işleminden sonra **Başarılı adımları kullan** seçeneğini kullan. Örneğin görevi **Ders** adıyla kaydet ve `Ders görevini çalıştır` yaz veya söyle. Kayıtlar WebView2 profilinde açık metin olarak tutulur. Parola kaydetme. Gizli sohbette görevler kullanılamaz.
- Sohbete `10 dakika sonra su içmemi hatırlat` veya `her gün saat 9'da ilacımı almamı hatırlat` yazınca hatırlatma kurulur. Pencereyi kapatınca MERGEN tepside bekler ve hatırlatmalar gelmeye devam eder. Pencere önde değilken Windows bildirimi zamanı gelen hatırlatmayı, biten analiz ve uzun yanıtı, onay bekleyen işlemi haber verir. Bildirimde sorun yazmaz, gizli sohbet bildirim göndermez. Ayarlar’daki **Sessiz saatler** bildirimleri bitiş saatine kadar bekletir. Onay isteği beklemez, iki dakikada geçersiz olur. Çıkmak için simgeye sağ tıkla. Bu davranışı ve isteğe bağlı **Windows ile başlat** seçeneğini Ayarlar'dan değiştirebilirsin. Otomatik başlatmayı yalnızca uygulama açan kayıtlı adımlar için ayrıca seçebilirsin. İki dakika ve üzeri gecikmede yalnızca hatırlatma gösterilir. Diğer görevler başlatmanı bekler.
- **Ctrl + Shift + X** araçları durdurur. Her programda çalışır, Ayarlar'dan değiştirebilirsin. Yeniden açmak için **Araçları aç** düğmesini kullan. Tamamlanmış işlemler kendiliğinden geri alınmaz.

## Araç izinleri

MERGEN istediğin işlemi varsayılan olarak sormadan yapar. **Ayarlar → İzinler** bölümünde **Doğrudan yap** ve **Önce sor** arasında geçebilir, her aracı açık, her seferinde sor veya kapalı yapabilirsin. Doğrudan modda silinen dosyalar Geri Dönüşüm Kutusu’na gider, düzenlenen dosyalar `data/sohbetler/yedekler` klasörüne yedeklenir, var olan dosyaların üzerine yazılmaz ve “geri al” son işlemi geri alır. Yedekler şifresizdir ve sohbet silinince kalır.

- **Tek klasörle sınırla** yeni belgeleri, ekleri ve yeniden dizinlemeyi o klasör ve alt klasörleriyle sınırlar. Ekleri **Dosya ekle** ile seç. Daha önce kaydedilmiş kopyalar ve model dosyaları bu sınırın dışındadır.
- **Ctrl+Shift+X** veya üst çubuktaki durdurma düğmesi etkin yanıtı, yardımcı işlemleri ve kaydı durdurur. Durdurma uygulama yeniden açıldığında da geçerlidir. **Araçları aç** ile devam et. İzinleri sıfırlamak klasör sınırını kaldırır ve durdurmayı korur.
- **Son işlemler** en son 20 kararı ve sonuçları gösterir. Profilde en fazla 100 kayıt saklanır. Bu kayıtlarda dosya yolu, soru veya pano içeriği bulunmaz. Gizli sohbetlerde yeni işlem kaydı tutulmaz.

Bu ayarlar MERGEN masaüstüne uygulanır. Komut satırı ayrı çalışır. Kapalı veya durdurulmuş araçlar çalışmaz. **Önce sor** seçiliyse pencere kapatma, dosya yazma, geri dönüşüme taşıma ve terminal işlemleri onay ister.

## Windows ile doğal dilde çalışma

Normal veya gizli sohbette, dosya eklemeden isteğini doğrudan yaz. Özel bir komut gerekmez.

- “Masaüstünde Projeler adında bir klasör oluştur ve Not Defteri’ni aç.”
- “Spotify’ı aç ve Visual Studio Code’u kapat.”
- “Masaüstünde Plan adında bir metin dosyası oluştur.”
- Masaüstünde Plan.txt dosyasına “Toplantı saat 14.00” yaz.
- “Masaüstüne boş dosya aç.” Ardından “Az önce oluşturduğun dosyayı sil.”
- “Plan.txt dosyasını Arşiv klasörüne taşı.”
- “Bilgisayarımın adını göster.”
- “Sesi yüzde 40 yap”, “YouTube’da lofi ara”, “İndirilenler’i aç”, “ekran görüntüsü al”, “geri al”, “geri dönüşüm kutusunu aç”

İstekler Türkçe ve İngilizce cümle kalıplarıyla eşleştirilir. Tek iletide en fazla altı işlem çalışır. Türkçe karakter kullanmadan da yazabilirsin. Adımlar sırayla çalışır. Hata sonraki adımları durdurur. Önceden biten adımlar korunur. Bir mesajdaki model yanıtları, web sonuçları ve belge içerikleri işlem başlatamaz.

Windows uygulama kataloğu, kayıtlı program yolları, yerel kısayollar ve yaygın kurulum dizinleri taranır. Açarken EXE seçimi gerekmez. Küçük yazım hataları tek bir uygulamaya uyuyorsa tanınır, yoksa benzer adlar önerilir. “Microsoft Edge i kapat” ve “Epic Gamesi kapat” gibi isteklerde Türkçe ekler de tanınır. MERGEN kapatma isteğinden sonra pencerenin durumunu kontrol eder. Kaydetme sorularını kullanıcıya bırakır. Penceresi kalmayan uygulamanın arka plandaki işlemi de sonlandırılır. Bu, devam eden bir indirmeyi kesebilir. Terminal yalnızca hostname ve whoami çalıştırır.

İsimsiz boş metin dosyasının adı Yeni Dosya.txt olur. Ad doluysa Yeni Dosya (2).txt gibi boşta olan bir ad seçilir. Tek dosya oluşturduktan hemen sonra aynı sohbette “onu sil” diyebilirsin.

Masaüstü açıkça belirtilmişse Windows’un Masaüstü konumu kullanılır. Seçili klasör bu konumu kapsamıyorsa istek reddedilir. Belgeler, İndirilenler, Resimler, Müzik ve Videolar da aynı şekilde kullanılabilir. Dosya okuma, düzenleme, listeleme ve terminal sonuçları sohbet geçmişine yazılmaz. Diğer isteklerin metni ve sonuçları normal sohbette geçmişe kaydedilir.

## Windows dosya yöneticisi

Kenar çubuğundan **Dosyalar** bölümünü aç ve Masaüstü, Belgeler, İndirilenler gibi bir konum seç. İzinlerde tek klasör sınırı varsa yalnızca o klasör görünür. **Belgeler** arama dizinini yönetir. Dosya yöneticisindeki işlemler doğrudan diske uygulanır.

- Seçili klasörde ve alt klasörlerde desteklenen belgeleri ada göre filtreleyebilirsin. UTF-8 TXT, MD ve CSV dosyalarını önizleme ve oluşturma sınırı 256 KiB.
- Bir belgeyi seçip **Kopyala** veya **Taşı veya adlandır** ile hedefi izinli klasöre göre yaz. Örneğin `Arşiv/Notlar.txt` için önce Arşiv klasörünü oluştur. Uzantıyı koru. Kopyalama sınırı 40 MiB.
- **Önce sor** seçili değilse yazma işlemleri doğrudan uygulanır. Oluşturma, taşıma ve kopyalama var olan bir hedefin üzerine yazmaz. Önizle → Düzenle ile metni değiştirebilirsin. Dosya bu sırada değişirse işlem iptal edilir. Geri dönüşüme taşı seçeneği yerel sabit disklerdeki desteklenen belgeler içindir. Bağlantılar ve klasör dışı yollar desteklenmez. Gizli sohbette onayladığın disk değişiklikleri kalıcıdır.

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
cargo build --release --locked -p mergen-cli --bin desktop_worker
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
# Qwen3.5: chat, thinking and images in one model / Sohbet, düşünme ve görsel tek modelde (3.3 GB)
$env:MERGEN_HOME = Join-Path $PWD 'data\engine-test'
python scripts/setup_engine.py --with-main
$main = Get-Content .tools\ollama\qwen35-model.json -Raw -Encoding UTF8 | ConvertFrom-Json
.\target\release\mergen.exe model add qwen-main "$($main.path)"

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

# Voice and dictation, 670 MB download / Ses ve dikte, 670 MB indirme
python -m pip install numpy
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

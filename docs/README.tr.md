<div align="center">
  <img src="../ui/mark.svg" width="72" alt="">
  <h1>MERGEN</h1>
  <p><strong>Türkçe ve İngilizce konuşan, bilgisayarında çalışan Windows asistanı.</strong><br>
  Dosyaların hakkında soru sor, mesajını dikte et veya önceki bir sohbete kaldığın yerden devam et.</p>
  <p><a href="../README.md">English</a> &nbsp;·&nbsp; <strong>Türkçe</strong></p>
  <p><a href="#ilk-sohbet">İlk sohbet</a> &nbsp;·&nbsp; <a href="#kurulum">Kurulum</a> &nbsp;·&nbsp; <a href="#gizlilik">Gizlilik</a> &nbsp;·&nbsp; <a href="#geliştirme">Geliştirme</a></p>
</div>

![MERGEN’in Türkçe ana ekranı ve sohbet araçları](images/home-tr.png)

MERGEN, **Qwen3 4B Instruct** modelini bilgisayarında Ollama ile çalıştırır. Gerekli modelleri kurduktan sonra sohbet, dosya inceleme ve dikte için internet gerekmez. **TR / EN** düğmeleri menülerin dilini değiştirir. MERGEN her mesajın dilini ayrı değerlendirir.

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
| Dikte | **Ayarlar → Mikrofon** bölümünden aygıtını seç ve dene. Sohbette mikrofon simgesine bas. 60 saniyeye kadar konuşabilir, ardından metni düzenleyip gönderebilirsin. |
| Birden fazla dosya ekleme | Her biri en fazla 40 MiB olan dört TXT, MD, CSV, DOCX veya metin tabanlı PDF ekleyebilirsin. Uzun belgelerde seçilen bölümler kullanılır. Taranmış sayfalar için önce OCR gerekir. |
| Eski sohbetleri bulma | **Ctrl + K** ile ara. İlgili sohbetleri **Projeler** altında grupla. |
| Hafızayı yönetme | **Kişisel hafıza** bölümünde kayıtları incele, düzenle veya sil. Otomatik öğrenmeyi buradan kapatabilirsin. |
| Küçük pencere | Ayarlarda **Hızlı erişim** seçeneğini etkinleştir. MERGEN çalışırken **Ctrl + Alt + M** tuşlarına bas. |
| Performansı izleme | **Model yöneticisi** donanım kullanımını ve yanıt sürelerini gösterir. Model yüklenirken NVIDIA kartında 2.900 MiB’den az boş bellek varsa sohbet işlemciyi kullanır. |

## Gizlilik

> [!IMPORTANT]
> Normal sohbetler, eklerden çıkarılan metinler, kişisel hafıza ve ortak belge dizini varsayılan olarak `data/sohbetler/` klasöründe **şifresiz** saklanır. Görüşmenin geçmişe ve hafızaya eklenmemesi için **Gizli sohbet** seçeneğini kullan.

- **Ekler** kayıtlı sohbete bağlıdır. Eki yazı kutusundan kaldırınca sonraki sorularda kullanılmaz. Sohbeti silince saklanan dosya metni ve kaynaklar da silinir.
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

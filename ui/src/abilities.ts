import {plain} from './intent.ts'

// "Neler yapabiliyorsun?" has one true answer. It is written here and follows
// the current permissions, so the model never has to guess its own features.
export type Topic='pc'|'music'|'files'|'screen'|'web'|'memory'|'documents'|'voice'|'tasks'|'chat'
export type State={paused?:boolean,confirm?:string,web?:string,files?:string,microphone?:string,apps?:string,screen?:string,terminal?:string,hermes?:string,root?:string,
  webMode?:string,private?:boolean,memory?:boolean,stopKey?:string}

const ask=[
  /\b(?:ne|neler|neleri|hangi (?:isleri|seyleri|islemleri|gorevleri|komutlari)|ne gibi (?:seyler|isler)) (?:(?:seyler|is|isler) )?(?:yap(?:abil(?:iyorsun(?:uz)?|irsin(?:iz)?|ecegini|digini|diklerini)|iyorsun|arsin)|yapmayi biliyorsun)\b/,
  /\byapabil(?:diklerin(?:i|den)?|diginiz? (?:seyler|isler)i?|digin (?:seyler|isler)i?)(?: (?:ne|neler))?\b/,
  /\b(?:yetenek|ozellik|beceri|fonksiyon|kabiliyet)lerin(?:i|iz|izi|den)?(?: (?:ne|neler|nelerdir))?\b/,
  /\bhangi komutlari (?:anliyorsun|biliyorsun|destekliyorsun|calistirabiliyorsun)\b/,
  /\b(?:nasil|ne konuda|hangi konularda|nelerde|neyde|ne sekilde) yardim(?:ci)? (?:olabilirsin|olabiliyorsun|edebilirsin|edebiliyorsun)\b/,
  /\b(?:kontrol|idare|kumanda) ed(?:ebil(?:iyor|ir) ?m[iu]s[iu]n(?:[iu]z)?|er m[iu]s[iu]n)\b/,/\bcan you control\b/,
  /\bne ise yar(?:iyorsun|arsin)\b/,
  /\bwhat (?:all )?(?:can|do) you (?:do|help (?:me )?with|support)\b/,
  /\bwhat (?:are|r) (?:you|your|all your) (?:able to do|capable of|capabilities|abilities|features|skills)\b/,
  /\bwhat commands (?:can|do) (?:you|i) (?:understand|know|support|use)\b/,
  /\bhow can you help(?: me)?\b/,/\b(?:list|show|explain|describe|tell me) (?:all )?(?:of )?your (?:capabilities|abilities|features|skills)\b/,
]
const filler=new Set(('mergen hey selam merhaba dostum kanka kardesim bro abi hocam efendim peki ya yani acaba bana bir sen senin sana su an anda suan simdi aktif aktiflik '+
  'olarak olarka tam tum butun hepsi hepsini detayli detaylica ayrintili ayrintilariyla kisaca uzun sistem sisteminin sistemin genel genelde anlat anlatir anlatsana acikla aciklar aciklasana '+
  'soyle soyler soylesene listele listeler goster gosterir misin musun mi mu ile hakkinda bilgi ver verir lutfen da de baska tane tek teker seyler seyleri isler icin konusunda ve '+
  'hello hi please right now currently exactly in detail and can you tell me all of the for with my on about to').split(' '))
const topics:[Topic,RegExp][]=[
  ['music',/^(?:s(?:po|ipo|por)tif|muzik|muzig|sarki|music$|songs?$)/],
  ['files',/^(?:dosya|klasor|files?$|folders?$)/],['documents',/^(?:belge|dokuman|pdf|gorsel|resim|documents?$|images?$)/],['screen',/^(?:ekran|pencere|screen|windows?$)/],
  ['pc',/^(?:bilgisayar|uygulama|program|pc|computer|apps?$)/],['web',/^(?:web|internet|online$)/],['memory',/^(?:hafiza|bellek|memory)/],
  ['voice',/^(?:ses|sesli|konusma|voice|speech)/],['tasks',/^(?:gorev|hatirlat|zamanla|tasks?$|remind)/],['chat',/^(?:sohbet|chat)/]]

/** The part of MERGEN a question is about, or nothing when it asks something else. */
export function asksAbilities(prompt:string):Topic|'all'|undefined{
  if(prompt.length>200)return
  const text=plain(prompt).replace(/['’](?:n?in|n?un|yi|i|de|da|e|a|s)\b/g,' ').replace(/[^\p{L}\p{N}\s]/gu,' ').replace(/\s+/g,' ').trim()
  const found=ask.map(re=>text.match(re)?.[0]).find(Boolean)
  if(!found)return
  let topic:Topic|undefined
  for(const word of text.replace(found,' ').split(' ')){
    if(!word||filler.has(word))continue
    const hit=topics.find(([,re])=>re.test(word))?.[0]
    if(!hit)return
    topic??=hit
  }
  return topic||'all'
}

type Part={title:[string,string],tool?:keyof State,lines:[string,string][]}
const parts:Record<Topic,Part>={
  pc:{title:['Bilgisayarın','Your computer'],tool:'apps',lines:[
    ['**Uygulamalar:** Açarım, kapatırım, öne getiririm, küçültür veya büyütürüm. “Spotify’ı aç”, “Steam’i kapat”, “Chrome’u küçült”.','**Apps:** open, close, bring forward, minimize or maximize. “Open Spotify”, “Close Steam”.'],
    ['**Uygulamaya yazma:** “Not Defteri’ne merhaba dünya yaz”.','**Typing:** “Type hello world into Notepad”.'],
    ['**Ses ve medya:** “Sesi yüzde 40 yap”, “sesi kapat”, “sonraki şarkı”, “müziği duraklat”.','**Sound and media:** “Set the volume to 40%”, “mute”, “next song”, “pause the music”.'],
    ['**Siteler:** “YouTube’u aç”, “YouTube’da lofi ara”, “github.com aç”.','**Sites:** “Open YouTube”, “Search YouTube for lofi”, “Open github.com”.'],
    ['**Windows:** Ekran görüntüsü alırım, ekranı kilitlerim, masaüstünü gösteririm, ayar sayfalarını açarım. Saat, tarih ve pil durumunu söylerim.','**Windows:** take a screenshot, lock the PC, show the desktop, open settings pages. I also tell the time, date and battery level.'],
    ['**Parlaklık, tema ve güç:** “Parlaklığı 40 yap”, “karanlık moda geç”, “bilgisayarı kapat”, “yeniden başlat”, “uyku moduna al”. Kapatmadan önce 20 saniye beklerim, “vazgeç” dersen durdururum.','**Brightness, theme and power:** “Set brightness to 40%”, “dark mode”, “shut down the computer”. I wait 20 seconds first, say “cancel” to stop.'],
    ['Kalıp ezberlemen gerekmez, isteğini kendi cümlenle söyle. Tek mesajda en fazla altı işlemi sırayla yaparım: “Spotify’ı aç ve sesi yüzde 30 yap”.','Use your own words. Up to six steps in one message: “Open Spotify and set the volume to 30%”.']]},
  music:{title:['Müzik ve Spotify','Music and Spotify'],tool:'apps',lines:[
    ['**Çalma:** Spotify’da şarkıyı veya sanatçıyı arar, ilk sonucu başlatır ve gerçekten çaldığını kontrol ederim: “Spotify’dan Motive Exorcist şarkısını aç”. Bunun için Spotify kısa süre öne gelir.','**Play:** I search Spotify, start the top result and check that it really plays: “Play Bohemian Rhapsody on Spotify”. Spotify comes to the front for a moment.'],
    ['**Arama:** Yalnızca sonuçları açmamı istersen “Spotify’da lofi ara” de. Çalma listesi ve albümlerde sonuçları açarım, seçimi sen yaparsın.','**Search:** to only open the results, say “Search Spotify for lofi”. For playlists and albums I open the results and you pick.'],
    ['**Oynatıcı:** Çalan müziği duraklatır, devam ettirir ve parça değiştiririm: “müziği duraklat”, “sonraki şarkı”, “önceki şarkı”.','**Player:** pause, resume and change tracks: “pause the music”, “next song”.'],
    ['**Uygulama:** Spotify’ı açar, kapatır ve öne getiririm.','**App:** I open, close and bring Spotify forward.']]},
  files:{title:['Dosyaların','Your files'],tool:'files',lines:[
    ['Masaüstü, Belgeler, İndirilenler, Resimler, Müzik ve Videolar klasörlerinde çalışırım.','I work in Desktop, Documents, Downloads, Pictures, Music and Videos.'],
    ['**Oluşturma:** “Masaüstünde Dersler klasörü oluştur”, “Plan adında metin dosyası oluştur ve içine toplantı 14.00 yaz”.','**Create:** “Create a folder called Courses on my desktop”.'],
    ['**Senin için yazma:** “Masaüstüne haftalık spor programı yazıp kaydet”.','**Writing for you:** “Write a weekly workout plan and save it on my desktop”.'],
    ['**Düzenleme:** Metin dosyalarını okurum, yazarım, ekleme yaparım. Dosyaları kopyalar, taşır, yeniden adlandırır ve açarım: “İndirilenlerdeki pdfleri belgelere taşı”.','**Edit:** read, write and append to text files. Copy, move, rename and open files.'],
    ['**Silme:** Dosya ve klasörleri Geri Dönüşüm Kutusu’na gönderirim: “oluşturduğun dosyayı sil”, “masaüstündeki txt dosyalarını sil”. Neyi kastettiğinden emin değilsem önce sorarım.','**Delete:** files and folders go to the Recycle Bin: “delete the file you created”. If I am not sure what you mean, I ask first.'],
    ['**Geri alma:** “Geri al” dersen son işlemi geri alırım, sildiğimi de geri getiririm.','**Undo:** say “undo” to reverse the last action, including a delete.']]},
  screen:{title:['Ekran yardımı','Screen help'],tool:'screen',lines:[
    ['Seçtiğin pencereyi okurum, içindeki düğmeyi bulup gösteririm, tıklarım, yazarım ve kaydırırım.','I read the window you pick, point out controls, click, type and scroll.'],
    ['Panelde hedefini yazıp Uygula dersen pencereye bakarak en fazla 8 adım atarım. İsteğinde yoksa silme, gönderme ve ödeme düğmelerinden önce dururum.','Write a goal in the panel and press Run. I look at the window and take up to 8 steps. I stop before delete, send or pay buttons you did not ask for.'],
    ['“Ekranda arama alanına Ankara yaz ve enter’a bas” veya “ekranımı incele” diyebilirsin.','Try “On screen, type Ankara into Search and press Enter”.'],
    ['Görsel model kuruluysa pencerede ne göründüğünü de anlatırım.','With the vision model installed, I can also describe what a window shows.']]},
  web:{title:['Web araştırması','Web research'],tool:'web',lines:[
    ['Güncel konularda web’de arar, kaynaklarıyla yanıtlarım. “Bugün gündemde ne var?”','I search the web for current topics and show sources. “What is in the news today?”'],
    ['Döviz kurunu Merkez Bankası’ndan, havayı Open-Meteo’dan, son depremleri AFAD’dan alırım.','Exchange rates come from the Turkish central bank, weather from Open-Meteo, recent earthquakes in Türkiye from AFAD.']]},
  memory:{title:['Hafıza','Memory'],lines:[
    ['Sohbetlerimizden seninle ilgili kalıcı bilgileri öğrenirim ve sonraki sohbetlerde kullanırım.','I learn lasting facts about you from our chats and use them later.'],
    ['“Şunu hatırla: …”, “… unut”, “hakkımda ne biliyorsun?”, “dün sana ne sormuştum?” diyebilirsin.','Try “Remember that …”, “Forget …”, “What do you know about me?”.'],
    ['“Bunu kaydetme” dediğin mesajı saklamam. Gizli sohbette hiçbir şey kaydetmem.','I do not store a message with “don’t save this”. Private chats are never saved.']]},
  documents:{title:['Belgeler ve görseller','Documents and images'],tool:'files',lines:[
    ['PDF, Word, metin, CSV ve görselleri okurum, taranmış sayfalardaki yazıyı çıkarırım. Bir seferde dört dosya, her biri en fazla 40 MB.','I read PDF, Word, text, CSV and images, including scanned pages. Up to four files at a time, 40 MB each.'],
    ['Özetlerim, sorularını kaynak göstererek yanıtlarım, iki ila dört belgeyi tabloda karşılaştırırım.','I summarize, answer with sources and compare two to four documents in a table.'],
    ['Belgeler bölümüne eklediğin dosyalarda tüm sohbetlerden arama yapabilirsin.','Files added under Documents can be searched from any chat.']]},
  voice:{title:['Sesli kullanım','Voice'],tool:'microphone',lines:[
    ['Türkçe ve İngilizce sesli sohbet ederim. Konuşurken sözümü kesebilirsin.','I talk in Turkish and English, and you can interrupt me at any time.'],
    ['Dikte ettiğini yazıya çeviririm (Ctrl + Shift + Boşluk), yanıtları sesli okurum.','I write down what you dictate (Ctrl + Shift + Space) and read answers aloud.']]},
  tasks:{title:['Görevler','Tasks'],lines:[
    ['Sık yaptığın işlemleri **Görevler** panelinde adıyla kaydedebilirsin, sonra “Ders görevini çalıştır” demen yeter.','Save steps you repeat under a name in the **Tasks** panel, then just say “Run task Study”.'],
    ['“10 dakika sonra su içmemi hatırlat” veya “her gün saat 9’da ilacımı almamı hatırlat” dersen hatırlatma kurarım. Pencereyi kapatınca tepside bekler, zamanı gelince bildiririm.','Say “Remind me to drink water in 10 minutes” or “Remind me every day at 9am to take my vitamins”. When you close the window I wait in the tray and still notify you.'],
    ['Pencere önde değilken uzun bir analiz veya yanıt bitince ve onayın gerekince de Windows bildirimi gönderirim. Ayarlardan sessiz saatler seçebilirsin.','I also send a Windows notification when a long analysis or reply is done or needs your approval while the window is not in front. You can set quiet hours in the settings.']]},
  chat:{title:['Sohbet ve üretim','Chat and writing'],lines:[
    ['Soru yanıtlarım, kod ve metin yazarım, çeviri yaparım, fikir ve plan çıkarırım.','I answer questions, write code and text, translate, brainstorm and plan.'],
    ['Yanıtları bu bilgisayardaki model üretir. Yanılabilirim, önemli bilgileri kaynağından kontrol et.','Answers come from the model on this computer. I can be wrong, so check important facts.']]}
}
const order:Topic[]=['pc','music','files','screen','web','memory','documents','voice','tasks','chat']

export function abilities(topic:Topic|'all',state:State,tr:boolean,spoken=false):string{
  const t=(a:string,b:string)=>tr?a:b,k=tr?0:1,stop=state.stopKey||'Ctrl + Shift + X'
  const shut=(id:Topic)=>{
    const {tool}=parts[id]
    if(tool&&tool!=='web'&&state.paused)return t('Araçlar durdurulduğu için şu an kapalı.','Off right now because tools are paused.')
    if(tool&&state[tool]==='block')return t('İzinlerden kapattığın için şu an kapalı.','Off right now because you turned it off in Permissions.')
    if(id==='web'&&(state.paused||state.private||state.webMode==='off'))return state.private?t('Gizli sohbette kapalı.','Off in private chats.'):t('Şu an kapalı.','Off right now.')
    if(id==='memory'&&state.private)return t('Gizli sohbette kapalı.','Off in private chats.')
    if(id==='memory'&&state.memory===false)return t('Otomatik öğrenme şu an kapalı.','Automatic learning is off right now.')
    return ''
  }
  if(spoken){
    if(topic!=='all'){
      const off=shut(topic)
      return parts[topic].lines.slice(0,2).map(l=>l[k].replace(/\*\*/g,'')).join(' ')+(off?' '+off:'')
    }
    const off=order.filter(shut).map(id=>parts[id].title[k].toLocaleLowerCase(tr?'tr':'en'))
    return t('Uygulamaları açıp kapatırım, dosyalarını düzenlerim, sesi ve müziği yönetirim. Ekranındaki pencerelerde tıklayıp yazabilirim. Web’de araştırma yapar, belgelerini okur, seninle ilgili bilgileri hatırlarım. Hatırlatma da kurarım. Ayrıntısını istersen örneğin “dosyalarla neler yapabiliyorsun?” diye sor.',
      'I open and close apps, organize your files and control sound and music. I can click and type in your windows. I research on the web, read your documents and remember things about you. I also set reminders. For details, ask for example “what can you do with files?”')+
      (off.length?' '+t('Şu an kapalı olanlar: ','Off right now: ')+off.join(', ')+'.':'')
  }
  const section=(id:Topic)=>{
    const off=shut(id)
    return '### '+parts[id].title[k]+'\n'+(off?'> '+off+'\n':'')+parts[id].lines.map(l=>'- '+l[k]).join('\n')
  }
  if(topic!=='all')return section(topic)
  const way=state.confirm==='critical'?
    t('Şu an **Önce sor** açık: kapatma, silme ve değiştirme gibi işlemlerden önce onayını alırım.','**Ask first** is on: I confirm before closing, deleting or changing things.'):
    t('Şu an **Doğrudan yap** açık: istediğin işlemi sormadan yaparım.','**Act directly** is on: I do what you ask without a prompt.')
  return [t('Bu bilgisayarda çalışan kişisel asistanınım. Şu an yapabildiklerim:','I am your personal assistant on this computer. Here is what I can do right now:'),
    ...order.map(section),
    '### '+t('Nasıl çalışırım','How I work')+'\n- '+way+'\n- '+
      t('**'+stop+'** her şeyi durdurur. **Ctrl + K** ile araçlara ve sohbetlere ulaşırsın.','**'+stop+'** stops everything. **Ctrl + K** finds tools and chats.')+
      (state.root?'\n- '+t('Dosya işlemlerim seçtiğin klasörle sınırlı.','My file actions are limited to the folder you chose.'):''),
    '### '+t('Yapmadıklarım','What I do not do')+'\n- '+
      t('Dosyaları kalıcı silmem, yalnızca Geri Dönüşüm Kutusu’nu boşaltmamı istersen onayını alırım. Program kurmam veya kaldırmam.','I do not delete files permanently, except when you confirm emptying the Recycle Bin. I do not install or uninstall programs.')+'\n- '+
      t('Bluetooth ve Wi-Fi’yi kendim açıp kapatamam, yalnızca ayar sayfasını açarım.','I cannot switch Bluetooth or Wi-Fi myself, I only open their settings page.')+'\n- '+
      t('E-posta ve mesaj hesaplarına bağlı değilim.','I am not connected to your email or messaging accounts.'),
    t('Bir konunun ayrıntısı için “dosyalarla neler yapabiliyorsun?” gibi sorabilirsin.','For one area, ask for example “what can you do with files?”')].join('\n\n')
}

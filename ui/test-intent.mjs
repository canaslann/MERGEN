import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {plan,read,mayAct,looksLikeAction} from './src/intent.ts'
import {parseActions,controlList,mayPursue,checkStep,settle} from './src/screenPlan.ts'
import {abilities,asksAbilities} from './src/abilities.ts'
for(const {text,action} of JSON.parse(readFileSync(new URL('../tests/routing.json',import.meta.url),'utf8'))){
  const steps=plan(text),reading=read(text)
  assert.equal(steps?steps[0]?.op||'unclear':reading?.recall?'recall':reading?.undo?'undo':looksLikeAction(text)?'hint':'chat',action,text)
}
assert.deepEqual(plan("Masaüstünde Projeler adında bir klasör oluştur ve Not Defteri'ni aç"),[
  {op:'createFolder',path:'Projeler',desktop:true},{op:'openApp',app:'Not Defteri'}])
for(const [input,op,app] of [
  ["MERGEN, Discord'u açabilir misin?",'openApp','Discord'],
  ["Spotify'ı açmanı istiyorum",'openApp','Spotify'],
  ['Spotify uygulamasını aç','openApp','Spotify'],
  ['Visual Studio Code aç','openApp','Visual Studio Code'],
  ['microsoft edge i kapat','closeApp','microsoft edge'],
  ['Epic Gamesi kapat','closeApp','Epic Gamesi'],
  ['Epic gamesi kapat','closeApp','Epic gamesi'],
  ["Edge'i kapatır mısın?",'closeApp','Edge'],
  ['Edge tarayıcısını kapat','closeApp','Edge'],
  ['Google Chrome kapat','closeApp','Google Chrome'],
  ["Discord'u açar mısın?",'openApp','Discord'],
  ["Steam’i kapat",'closeApp','Steam'],
  ['Launch Adobe Photoshop','openApp','Adobe Photoshop'],
  ['Close Firefox','closeApp','Firefox'],
])assert.deepEqual(plan(input),[{op,app}],input)
for(const input of ['Chrome açma','Not Defteri nasıl açılır?', 'How to open Paint', 'Sakın Spotify aç', 'What is a folder?', '“Chrome aç”'])assert.equal(plan(input),undefined,input)
assert.deepEqual(plan('Not Defteri aç ve bilinmeyen bir iş yap'),[])
for (const [input,op] of [
  ['Create a folder called Plans on my desktop','createFolder'],
  ['notlar.txt dosyasına "Selam ve merhaba" yaz','editText'],
  ['Arşiv/not.txt dosyasını oku','readText'],
  ['not.txt dosyasını geri dönüşüm kutusuna gönder','recycleDocument'],
  ['dosyaları listele','listFolder'],['terminalde hostname çalıştır','terminalInfo'],
  ['not.txt dosyasını Arşiv klasörüne taşı','moveDocument']
])assert.equal(plan(input)?.[0]?.op,op,input)
assert.deepEqual(plan("Spotify'ı ve Discord'u aç")?.map(s=>s.app),['Spotify','Discord'])
assert.deepEqual(plan('Open Notepad and Calculator')?.map(s=>s.app),['Notepad','Calculator'])
assert.equal(plan('Masaüstümde Rapor adında bir metin dosyası oluştur')?.[0]?.path,'Rapor.txt')
for(const prompt of ['masaüstüne boş dosya aç','Masaüstüme yeni bir dosya oluştur','Masaüstünde boş bir metin belgesi oluşturur musun?', 'Masa üstüne bir tane boş dosya aç','create an empty file on my desktop','masaustune bos dosya ac','Boş dosya masaüstüne aç']){
  const step=plan(prompt)?.[0]
  assert.ok(step?.desktop && step.unnamed && step.op==='createText' && step.content==='',prompt)
}
assert.equal(plan('masaüstüne bir klasör aç')?.[0]?.op,'createFolder')
assert.equal(plan('Masaüstüne Deneme adında boş bir dosya aç')?.[0]?.path,'Deneme.txt')
assert.equal(plan("Masaüstünde Projeler/test.txt dosyasının adını Sunum yap")?.[0]?.to,"Projeler/Sunum.txt")
assert.equal(plan("rename Workshop/Old.txt to New.txt")?.[0]?.to,"Workshop/New.txt")
assert.equal(plan('Masaüstünde yeni bir dosya oluştur ve içine "Süt ve ekmek" yaz')?.[0]?.content,'Süt ve ekmek')
assert.equal(plan('Masaüstünde Örnek adında bir dosya oluştur ve içine "İlk not" yaz')?.[0]?.path,'Örnek.txt')
assert.deepEqual(plan('Masaüstümde Dersler isimli bir klasör hazırlayabilir misin?'),[{op:'createFolder',path:'Dersler',desktop:true}])

// Real failures from saved chats. Each line is what was typed or heard.
for(const [input,expected] of [
  ['Spotify uygulamasini ac',{op:'openApp',app:'Spotify'}],
  ['Steam uygulamasini ac',{op:'openApp',app:'Steam'}],
  ['Open Steam app',{op:'openApp',app:'Steam'}],
  ['Film uygulamasını açar mısın?',{op:'openApp',app:'Film'}],
  ['Masaüstüne boş bir dosya açmanı istiyorum.',{op:'createText',desktop:true,unnamed:true,english:false,path:'',content:''}],
  ['Tamam, şimdi boş bir, Foldra.',{op:'createFolder',unnamed:true,english:false,path:''}],
])assert.deepEqual(plan(input),[expected],input)
const spotify={recent:true,op:'openApp',app:'Spotify',apps:['Spotify','Discord']}
const film={recent:true,op:'openApp',app:'Film',failed:true,suggest:['Filmler ve TV','FilmoraGo']}
const file={recent:true,op:'createText',item:{kind:'file',path:'Yeni Dosya.txt',desktop:true}}
const folder={recent:true,op:'createFolder',item:{kind:'folder',path:'Yeni Klasör',desktop:true}}
const at={path:'Yeni Dosya.txt',desktop:true},dir={path:'Yeni Klasör',folder:true,desktop:true}
for(const [input,context,expected] of [
  ['Close',spotify,{op:'closeApp',app:'Spotify'}],
  ['uygulamayi da kapat',{...spotify,op:'closeApp'},{op:'closeApp',app:'Spotify'}],
  ['Kapat şunu',spotify,{op:'closeApp',app:'Spotify'}],
  ['onu kapatır mısın',spotify,{op:'closeApp',app:'Spotify'}],
  ['tekrar aç',{...spotify,op:'closeApp'},{op:'openApp',app:'Spotify'}],
  ['hâlâ açık',{...spotify,op:'closeApp'},{op:'closeApp',app:'Spotify'}],
  ['Pencereyi küçült',spotify,{op:'windowAction',command:'minimize',app:'Spotify'}],
  ['Open Steam app',{...spotify,op:'closeApp'},{op:'openApp',app:'Steam'}],
  ['Steam uygulaması',film,{op:'openApp',app:'Steam'}],
  ['evet',film,{op:'openApp',app:'Filmler ve TV'}],
  ['İkincisini',film,{op:'openApp',app:'FilmoraGo'}],
  ['onu sil',file,{op:'recycleDocument',...at}],
  ['az önce oluşturduğun boş dosyayı sil',file,{op:'recycleDocument',...at}],
  ['adını Notlar yap',file,{op:'moveDocument',...at,to:'Notlar.txt'}],
  ['içine süt al yaz',file,{op:'editText',...at,content:'süt al',append:true}],
  ['klasörü aç',folder,{op:'openFolder',...dir}],
  ['Klasörün adını Projeler yap',folder,{op:'moveDocument',...dir,to:'Projeler'}],
])assert.deepEqual(plan(input,context),[expected],input)
assert.deepEqual(plan('hepsini kapat',spotify)?.map(s=>s.app),['Spotify','Discord'])
// Praise before a request is not the name of an app.
for(const input of ["Süpersin, şimdi spotify'yi açmanı istiyorum.","Aferin, Spotify'ı aç","Great, open Spotify"])
  assert.deepEqual(plan(input)?.map(s=>[s.op,s.app.toLowerCase()]),[['openApp','spotify']],input)
// From a real chat: a close that worked was reported as failed.
const explorer={recent:true,op:'closeApp',app:'Dosya Gezgini',failed:true}
for(const input of ['tekrar dan dene','tekrardan dene','Tekrar dener misin?','bi daha dene','hadi bir daha dene','yeniden denesene','try it again'])
  assert.deepEqual(plan(input,explorer),[{op:'closeApp',app:'Dosya Gezgini'}],input)
for(const input of ['hayır kapattın dostum çalışt','Hayır, kapandı','kapattın işte','oldu','çalıştı aslında','no, it worked','it is closed','You closed it'])
  assert.equal(read(input,explorer)?.settled,'close',input)
assert.equal(read('açıldı aslında',{...explorer,op:'openApp'})?.settled,'open')
for(const input of ['hayır kapanmadı','kapatmadın','olmadı','kapattın mı?','oldu mu','kapandı ama yanlış pencere','neden kapattın','it did not work','it is not closed','kapattın, şimdi Spotify’ı aç','teşekkürler'])
  assert.equal(read(input,explorer)?.settled,undefined,input)
assert.equal(read('hayır kapattın dostum',{...explorer,failed:false})?.settled,undefined)
assert.equal(read('hayır kapattın dostum')?.settled,undefined)
for(const input of ['wezterne merhaba yazar mısın','Wezterm terminali şuan açık onu görüyorsun o terminele "merhaba" yazmanı istiyorum','terminale ls yaz',"PowerShell'e merhaba yaz",'type hello into the terminal'])
  assert.equal(read(input)?.reason,'console',input)
for(const input of ['terminale nasıl yazılır','terminalde çalışan bir script yaz','powershell scripti yaz','terminale veri basan bir kod yaz','write a script for the terminal','Terminal nedir?'])
  assert.notEqual(read(input)?.reason,'console',input)
assert.equal(mayAct('Wezterm terminali şuan açık onu görüyorsun o terminele "merhaba" yazmanı istiyorum'),true)
// Without an earlier action these words have no target.
for(const [input,reason] of [['Close','close'],['Kapat','close'],['uygulamayı kapat','close'],['onu sil','item'],
  ["Yarın saat 9'da Chrome'u aç",'later'],['5 dakika sonra sesi kapat','later'],["Word'e bir dilekçe yaz",'words']])assert.equal(read(input)?.reason,reason,input)
for(const input of ['Bunu aç','Steam uygulaması nedir?','Spotify','evet'])assert.equal(read(input),undefined,input)

for(const [input,...expected] of [
  ["YouTube'u aç",{op:'openApp',app:'YouTube',url:'https://www.youtube.com/',exact:true}],
  ['YouTube uygulamasını aç',{op:'openApp',app:'YouTube'}],
  ["github.com'u aç",{op:'webLink',url:'https://github.com/',label:'github.com'}],
  ["Google'da nasıl kilo verilir ara",{op:'webLink',url:'https://www.google.com/search?q=nas%C4%B1l%20kilo%20verilir',label:'nasıl kilo verilir',app:'Google'}],
  ['search lo-fi on youtube',{op:'webLink',url:'https://www.youtube.com/results?search_query=lo-fi',label:'lo-fi',app:'YouTube'}],
  ['Belgelerimi aç',{op:'openFolder',path:'',place:'documents'}],
  ['open downloads',{op:'openFolder',path:'',place:'downloads'}],
  ['Belgelerdeki Projeler klasörünü aç',{op:'openFolder',path:'Projeler',place:'documents'}],
  ['Projeler klasörünü sil',{op:'recycleDocument',path:'Projeler',folder:true}],
  ['İndirilenlerdeki rapor.pdf dosyasını masaüstüne taşı',{op:'moveDocument',path:'rapor.pdf',to:'rapor.pdf',toPlace:'desktop',place:'downloads'}],
  ['odev dosyasını belgelere kopyala',{op:'copyDocument',path:'odev',to:'odev',toPlace:'documents'}],
  ['Masaüstünde Notlar.txt dosyasını Projeler klasörüne kopyala',{op:'copyDocument',path:'Notlar.txt',to:'Projeler/Notlar.txt',desktop:true}],
  ['Bir klasör oluştur, adı Projeler olsun',{op:'createFolder',path:'Projeler'}],
  ["Bluetooth'u aç",{op:'openSettings',command:'bluetooth',label:'toggle'}],
  ['wifi ayarlarını aç',{op:'openSettings',command:'wifi'}],
  ['Sesi biraz kısar mısın',{op:'volume',command:'down'}],
  ['sesi yüzde elliye getir',{op:'volume',command:'set',value:50}],
  ['sesi 20 kıs',{op:'volume',command:'down',value:20}],
  ['mute',{op:'volume',command:'mute'}],
  ['sonraki şarkıya geç',{op:'media',command:'next'}],
  ['müziği durdur',{op:'media',command:'pause'}],
  ['show desktop',{op:'windowAction',command:'desktop'}],
  ["Chrome'u küçült",{op:'windowAction',command:'minimize',app:'Chrome'}],
  ["Spotify'a geç",{op:'windowAction',command:'focus',app:'Spotify'}],
  ['Bilgisayarı kilitle',{op:'lockScreen'}],['Ekran görüntüsü alır mısın?',{op:'screenshot'}],
  ['Saat kaç?',{op:'systemInfo',command:'time'}],['Şarjım ne kadar?',{op:'systemInfo',command:'battery'}],
  ["Not Defteri'ne süt ve ekmek yaz",{op:'typeText',app:'Not Defteri',content:'süt ve ekmek'}],
  ['open notepad and type hello world',{op:'openApp',app:'notepad'},{op:'typeText',app:'notepad',content:'hello world'}],
  ['Dosya gezginini aç',{op:'openApp',app:'Dosya Gezgini'}],
  ['Görev yöneticisini aç',{op:'openApp',app:'Görev yöneticisi'}],
  ["Chrome, Spotify ve Discord'u aç",{op:'openApp',app:'Chrome'},{op:'openApp',app:'Spotify'},{op:'openApp',app:'Discord'}],
  ["Spotify'ı aç ve sesi %40 yap",{op:'openApp',app:'Spotify'},{op:'volume',command:'set',value:40}],
])assert.deepEqual(plan(input),expected,input)
// No parsed value may leave its fixed list.
for(const input of ["C:/a.exe aç","http://user:pw@example.com aç",'notlar.exe aç','sesi %400 yap'])
  assert.ok(!plan(input)?.some(s=>s.op==='webLink'||s.op==='volume'),input)
{
  const all=['Neler yapabiliyorsun?','mergen olarak ne yapabiliyorsun suan aktif olarka','Peki ne yapabilirsin','sistemin neler yapabildigini detaylica acikla','Yeteneklerin neler?','Özelliklerini anlat',
    'Bana nasıl yardımcı olabilirsin?','hangi komutları anlıyorsun','Mergen, neler yapabilirsin dostum?','What can you do?','What are your capabilities?','How can you help me?']
  for(const q of all)assert.equal(asksAbilities(q),'all',q)
  for(const [q,topic] of [['Dosyalarla neler yapabiliyorsun?','files'],['bilgisayarımda ne yapabilirsin','pc'],['What can you do with files?','files'],['Ekranımda neler yapabilirsin?','screen'],['hafıza konusunda neler yapabiliyorsun','memory']])
    assert.equal(asksAbilities(q),topic,q)
  for(const q of ['Python ile neler yapabilirim?','Bu hafta sonu ne yapabiliriz?','Bu konuda ne yapabilirsin?','Hakkımda ne biliyorsun?','Ne yapıyorsun?'.replace('yapıyorsun','yapsam'),'What can you do in Paris?','Telefonumun özellikleri neler?','Neler yaptın?','Spotify\'ı aç'])
    assert.equal(asksAbilities(q),undefined,q)
  const text=abilities('all',{confirm:'direct',web:'allow',files:'block',webMode:'auto',memory:true},true)
  assert.match(text,/### Bilgisayarın/);assert.match(text,/Doğrudan yap/)
  assert.match(text,/### Dosyaların\n> İzinlerden kapattığın için/)
  assert.match(abilities('all',{confirm:'critical',paused:true},true),/Araçlar durdurulduğu için[\s\S]*Önce sor/)
  assert.ok(abilities('all',{},true,true).length<520)
  assert.doesNotMatch(abilities('all',{},false),/[ğışİ]/)
  // Every example the answer gives must really be understood.
  for(const q of ['Spotify’dan Motive Exorcist şarkısını aç','Search Spotify for lofi','Play Bohemian Rhapsody on Spotify','Spotify’da lofi ara','önceki şarkı','Spotify’ı aç','Steam’i kapat','Chrome’u küçült','Not Defteri’ne merhaba dünya yaz','Sesi yüzde 40 yap','sesi kapat','sonraki şarkı','müziği duraklat','YouTube’u aç','YouTube’da lofi ara','github.com aç',
    'Spotify’ı aç ve sesi yüzde 30 yap','Masaüstünde Dersler klasörü oluştur','Plan adında metin dosyası oluştur ve içine toplantı 14.00 yaz','ekran görüntüsü al','ekranı kilitle','masaüstünü göster',
    'Open Spotify','Close Steam','Type hello world into Notepad','Set the volume to 40%','mute','next song','pause the music','Open YouTube','Search YouTube for lofi','Open github.com','Open Spotify and set the volume to 30%','Create a folder called Courses on my desktop'])
    assert.ok(plan(q)?.length,'example not understood: '+q)
  assert.equal(read('Geri al')?.undo,true)
}
// 24 December: these typed into Spotify, or looked for an app called "KAOS playlisti".
const song=(content,command='play')=>({op:'musicSearch',command,app:'Spotify',content,url:'https://open.spotify.com/search/'+encodeURIComponent(content)})
for(const [input,...expected] of [
  ['Spotifydan Motive Exorcist sarkisini ac',song('Motive Exorcist')],
  ['spotify ekranindaki EXORCIST  sarkisini baslat',song('EXORCIST')],
  ['Spotifyi ac ve KAOS playlistini calistir',{...song('KAOS','search'),label:'list'}],
  ['bana spotifydan duman çal',song('duman')],
  ["Spotify'da lofi ara",song('lofi','search')],
  ["Tarkan'ı Spotify'da aç",song('Tarkan')],
  ['sportifydan Şımarık şarkısını çalar mısın?',song('Şımarık')],
  ['Duman albümünü aç',{...song('Duman','search'),label:'list'}],['Duman şarkısını aç',song('Duman')],
  ['Play Bohemian Rhapsody on Spotify',song('Bohemian Rhapsody')],
  ['Search Spotify for lofi',song('lofi','search')],
  ["Sesi %30 yap ve Spotify'dan Duman çal",{op:'volume',command:'set',value:30},song('Duman')],
  ["Spotify'ı aç ve sesi %40 yap",{op:'openApp',app:'Spotify'},{op:'volume',command:'set',value:40}],
  ['geri dönüşüm kutusunu aç',{op:'openBin'}],['çöp kutusunu göster',{op:'openBin'}],['Open the recycle bin',{op:'openBin'}],
])assert.deepEqual(plan(input),expected,input)
assert.equal(plan("YouTube'u aç ve Duman şarkısını çal")?.[1]?.op,'webLink')
assert.equal(plan("YouTube'dan lofi aç")?.[0]?.op,'webLink')
assert.deepEqual(plan('Aç.',{recent:true,op:'recycleDocument'}),[{op:'openBin'}])
for(const input of ['bu şarkıyı aç','sonraki şarkıyı aç','spotifydan müzik çal','masaüstündeki Duman şarkısını aç','Sakın Spotifydan Duman çal','Duman şarkısını açma','Spotifyı kapat','Duman şarkısının sözleri ne?'])
  assert.ok(!plan(input)?.some(s=>s.op==='musicSearch'),input)
for(const q of ['sportifyi kontrol edebiliyor musun','Spotify\'ı kontrol edebilir misin?','Can you control Spotify?'])assert.equal(asksAbilities(q),'music',q)
assert.equal(asksAbilities('Öfkemi kontrol edebiliyor musun'),undefined)
assert.match(abilities('music',{},true),/gerçekten çaldığını/)
console.log('Intent checks passed')

// Requests in everyday words. Either a rule reads them or the planner does.
const both={recent:true,op:'createFolder',item:folder.item,dir:folder.item,file:file.item}
for(const [input,expected] of [
  ['masaustunde olusturdugun dosyayi sil',{op:'recycleDocument',...at}],
  ['az önce oluşturduğun klasörü siler misin',{op:'recycleDocument',...dir}],
  ['olusturdugun klasoru kaldir',{op:'recycleDocument',...dir}],
  ['yeni klasörü sil',{op:'recycleDocument',...dir}],
  ['bunu sil',{op:'recycleDocument',...dir}],
  ["Yeni Klasör'ü sil",{op:'recycleDocument',path:'Yeni Klasör',any:true}],
  ['masaustundeki odev i sil',{op:'recycleDocument',path:'odev',any:true,desktop:true}],
  ['Projeler klasörünü içindekilerle birlikte sil',{op:'recycleDocument',path:'Projeler',folder:true}],
  ['bilgisayari yeniden baslat',{op:'power',command:'restart'}],['Bilgisayarı kapat',{op:'power',command:'shutdown'}],
  ['parlaklığı kıs',{op:'brightness',command:'down'}],['ekran parlakligini 50 yap',{op:'brightness',command:'set',value:50}],
  ['karanlık moda geç',{op:'darkMode',command:'on'}],['karanlık modu kapat',{op:'darkMode',command:'off'}],['masaüstündeki MERGEN klasörünü aç',{op:'openFolder',path:'MERGEN',desktop:true}],['masaustune mergen deneme adinda bir klasor olustur',{op:'createFolder',path:'mergen deneme',desktop:true}],['muzigi biraz kis',{op:'volume',command:'down'}],
])assert.deepEqual(plan(input,both),[expected],input)
assert.equal(read('sildigini geri getir')?.undo,true)
assert.deepEqual(read('çöp kutusunu boşalt'),{offer:[{op:'emptyBin'}]})
assert.deepEqual(plan('vazgeç',{recent:true,op:'power'}),[{op:'power',command:'cancel'}])
const offer=[{op:'emptyBin'}]
for(const yes of ['evet','Evet, sil','tamam yap','olur','yes'])assert.deepEqual(plan(yes,{offer}),offer,yes)
assert.equal(read('hayır',{offer})?.reason,'no')
assert.equal(read('evet ama önce bir şey soracağım',{offer}),undefined)
// The item is somewhere else, or there is none: the planner looks.
assert.equal(read('masaüstünde oluşturduğun dosyayı sil',{item:{kind:'file',path:'a.txt',place:'documents'}})?.reason,'item')
for(const input of ['masaüstündeki tüm txt dosyalarını sil','masaüstündeki resimleri resimler klasörüne taşı','son indirdiğim dosyayı aç','hesap makinesi lazım',
  'steam i kapat arkada da calismasin','acik olan tum uygulamalari kapat','sesi yariya indir','discorda gir','spotifydan müzik çal','masaüstüne alışveriş listesi hazırla','hangi dosyalar var masaüstünde','close everything on my desktop']){
  assert.ok(!plan(input)?.length,input)
  assert.equal(mayAct(input),true,input)
}
for(const input of ['Masaüstünde nasıl klasör oluştururum?','Explain how to open Notepad','Do not open Paint','Merhaba nasılsın','bana bir siir yaz','python nedir','adımı unut','bu sohbeti sil','yarın hava nasıl olacak','rust ile go arasındaki fark'])
  assert.equal(mayAct(input),false,input)

// Requests for one window: with or without quotes, accents and apostrophes.
for(const [input,...expected] of [
  ['Arama alanına "Elma ve Armut" yaz ve Ara düğmesine tıkla',{kind:'fill',label:'arama',text:'Elma ve Armut'},{kind:'click',label:'ara'}],
  ['arama kutusuna Çiçek yaz ve enter a bas',{kind:'fill',label:'arama',text:'Çiçek'},{kind:'enter',label:''}],
  ["Ankara hava durumu yaz ve enter'a bas",{kind:'fill',label:'',text:'Ankara hava durumu'},{kind:'enter',label:''}],
  ["Kaydet'e tıkla",{kind:'click',label:'kaydet'}],['Kaydet butonuna tiklar misin?',{kind:'click',label:'kaydet'}],
  ['Lütfen Gönder düğmesine basar mısın',{kind:'click',label:'gonder'}],
  ['Click the Next button',{kind:'click',label:'next'}],['type New York and press enter',{kind:'fill',label:'',text:'New York'},{kind:'enter',label:''}],
  ['Type New York into Search.',{kind:'fill',label:'search',text:'New York'}],
  ['Sayfayı aşağı kaydır',{kind:'down',label:''}],['biraz yukari kaydirir misin',{kind:'up',label:''}],
])assert.deepEqual(parseActions(input),expected,input)
for(const input of ['Click Next then do not click Buy','Click OK then run something','Sakın Sil düğmesine tıkla','Ara düğmesine tıklama','open powershell','Ayarlar nerede?','Bu düğmeye nasıl tıklarım'])
  assert.deepEqual(parseActions(input),[],input)
console.log('Screen request checks passed')

// What the window model gets to see, and what its answer may do.
{
  const many=Array.from({length:120},(_,index)=>({index,label:'Öğe çok uzun bir ad '+index,role:'ListItem',clickable:true,writable:false,scroll:false}))
  many[119].label='Ayarlar'
  const list=controlList(many,'ayarları göster')
  assert.ok(new TextEncoder().encode(list).length<=4800)
  assert.equal(JSON.parse(list.split('\n')[0])[0],119)
  for(const line of list.split('\n'))JSON.parse(line)
  for(const goal of ['karanlık temayı aç','Alt klasör klasörünü aç','search for Ankara and open the first result','bana ödev dosyasını bul'])assert.ok(mayPursue(goal),goal)
  for(const goal of ['Sakın Sil düğmesine tıkla','Click Next then do not click Buy','open powershell','Ayarlar nerede?','bu pencere ne','tamam','nasıl kapatırım'])assert.ok(!mayPursue(goal),goal)
  const button=label=>({index:1,label,role:'Button',clickable:true,writable:false,scroll:false})
  const click=(goal,label)=>checkStep(goal,{kind:'click',index:1},button(label))
  for(const [goal,label] of [['ödev dosyasını aç','Şimdi öde'],['copy the text','Delete'],['posta kutusunu aç','Gönder'],['fotoğrafı paylaş','Pay now'],
    ['yıllık izin formunu aç','İzin ver'],['belgeyi bul','Kapat'],['belgeyi bul','Evet'],['belgeyi aç','Kaydetme'],['kurs sayfasını aç','Kur']])assert.equal(click(goal,label),'risky',goal+' / '+label)
  for(const [goal,label] of [['seçili dosyayı sil','Sil'],['mesajı gönder','Gönder'],['sekmeyi kapat','Kapat'],['karanlık temayı aç','Ayarlar'],['buy the ticket','Buy now']])assert.equal(click(goal,label),'ok',goal+' / '+label)
  assert.equal(click('x aç',''),'none')
  const edit={index:2,label:'Search',role:'Edit',clickable:false,writable:true,scroll:false}
  assert.equal(checkStep('Çiçek ara',{kind:'fill',index:2,text:'çiçek'},edit),'ok')
  assert.equal(checkStep('Çiçek ara',{kind:'fill',index:2,text:'format c:'},edit),'text')
  assert.equal(checkStep('Çiçek ara',{kind:'enter'},undefined,edit),'ok')
  assert.equal(checkStep('mesaj yaz',{kind:'enter'},undefined,edit),'none')
  const file=label=>({index:3,label,role:'ListItem',clickable:true,writable:false,scroll:false})
  assert.equal(checkStep('Alt klasörünü aç',{kind:'enter'},undefined,file('setup.exe')),'none')
  assert.equal(checkStep('Alt klasörünü aç',{kind:'enter'},undefined,file('Alt klasör')),'ok')
  assert.equal(checkStep('x ara',{kind:'none'},undefined,edit),'none')
}
{
  const folder={index:1,label:'Alt klasör',role:'ListItem',clickable:true,writable:false,scroll:false}
  const box={index:2,label:'Search',role:'Edit',clickable:false,writable:true,scroll:false}
  const again={kind:'click',index:1,text:''}
  assert.equal(settle('Alt klasör klasörünü aç',again,folder,{kind:'click',item:folder}).kind,'enter')
  assert.equal(settle('Alt klasör klasörünü aç',again,folder,{kind:'',item:undefined}).kind,'click')
  assert.equal(settle('Alt klasörü seç',again,folder,{kind:'click',item:folder}).kind,'click')
  assert.equal(settle('Alt klasörü aç',{kind:'done'},undefined,{kind:'click',item:folder}).kind,'enter')
  assert.equal(settle('Alt klasörü aç',again,folder,{kind:'enter',item:folder}).kind,'done')
  assert.equal(settle('Alt klasörü seç',{kind:'done'},undefined,{kind:'click',item:folder}).kind,'done')
  assert.equal(settle('mavi ara',{kind:'click',index:2,text:'mavi'},box).kind,'fill')
}
console.log('Window step rules passed')

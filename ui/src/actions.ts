import type {Item,Place,Step} from './intent.ts'
import {settingName} from './sites.ts'

// What each step did. The page shows it, history keeps it, "geri al" uses it.
export type ActionResult={op:string,target:string,status:'ok'|'fail'|'skip',note?:string,undo?:boolean,
  app?:string,suggest?:string[],where?:string,item?:Item,revert?:Step&{stamp?:string,backup?:string,root?:string}}

type T=(tr:string,en:string)=>string
const vowels=/[aıoueiöüâîû]/giu
const spoken:Record<string,string>={spotify:'ı',chrome:'u','google chrome':'u',edge:'i','microsoft edge':'i',youtube:'u',google:'ı',steam:'i',discord:'u',
  'visual studio code':'u','not defteri':'ni','dosya gezgini':'ni',notepad:"i",word:'ü',excel:'i',powerpoint:'i',github:'ı',facebook:'u',
  'epic games launcher':'ı',whatsapp:'ı','adobe photoshop':'u',photoshop:'u',firefox:'u',netflix:'i','apple music':'i','youtube music':'i',outlook:'u',teams:'i','microsoft teams':'i',zoom:'u'}
/** "Spotify" -> "Spotify'ı", "Hesap Makinesi" -> "Hesap Makinesi'ni" */
export function accusative(name:string){
  const low=name.toLocaleLowerCase('tr').trim()
  const fixed=spoken[low]||spoken[name.toLowerCase().trim()]
  if(fixed)return name+"'"+fixed
  if(!/\p{L}$/u.test(name)||name===name.toUpperCase())return name+' uygulamasını'
  if(/y$/.test(low))return name+"'yi"
  const last=low.match(vowels)?.at(-1)||'i'
  const end='aıâ'.includes(last)?'ı':'eiî'.includes(last)?'i':'ouû'.includes(last)?'u':'ü'
  // A two-word Turkish name ends in a possessive: "Hesap Makinesi'ni".
  return name+"'"+(!/[aıoueiöü]$/u.test(low)?'':/\s\S+[ıiuü]$/u.test(low)?'n':'y')+end
}

const folders:Record<Place,[string,string]>={desktop:['Masaüstü','Desktop'],documents:['Belgeler','Documents'],downloads:['İndirilenler','Downloads'],
  pictures:['Resimler','Pictures'],music:['Müzik','Music'],videos:['Videolar','Videos']}
export const placeOf=(s:{desktop?:boolean,place?:Place}):Place|undefined=>s.desktop?'desktop':s.place
export const placeName=(place:Place,tr:boolean)=>folders[place][tr?0:1]
const inside=(place:Place|undefined,t:T)=>!place?'':t(({desktop:'Masaüstünde ',documents:'Belgeler’de ',downloads:'İndirilenler’de ',pictures:'Resimler’de ',music:'Müzik klasöründe ',videos:'Videolar’da '} as Record<Place,string>)[place],
  ' '+(place==='desktop'?'on':'in')+' your '+placeName(place,false))
export const quoted=(s:string,tr:boolean)=>tr?'“'+s+'”':'"'+s+'"'
/** A short name for the action list, without internal details. */
export function targetOf(step:Step,tr:boolean){
  if(step.op==='openSettings')return settingName(step.command||'',tr)
  if(step.op==='power')return tr?'Bilgisayar':'Computer'
  if(step.op==='musicSearch')return 'Spotify: '+(step.content||'')
  if(step.op==='emptyBin'||step.op==='openBin')return tr?'Geri Dönüşüm Kutusu':'Recycle Bin'
  if(step.op==='darkMode')return tr?'Windows teması':'Windows theme'
  if(step.op==='webLink')return step.label||step.app||step.url||''
  if(step.app)return step.app
  const place=placeOf(step)
  if(step.path!==undefined)return [place&&placeName(place,tr),step.path].filter(Boolean).join('/')||(tr?'Seçili klasör':'Selected folder')
  if(step.op==='volume'||step.op==='brightness')return step.value!==undefined&&step.command==='set'?'%'+step.value:step.op==='volume'?tr?'Ses':'Volume':tr?'Parlaklık':'Brightness'
  return step.command||''
}

export type Reply={status?:string,name?:string,near?:string[]|null,value?:number|null,before?:number|null,muted?:boolean|null,wasMuted?:boolean|null,charging?:boolean|null,location?:string|null,opened?:boolean,
  created?:string,ticket?:number,content?:string,entries?:{name:string,folder:boolean}[],output?:string,ok?:boolean,stamp?:string,backup?:string,folder?:boolean,count?:number,playing?:string|null,matched?:boolean|null}

/** One natural sentence for a finished step. */
export function told(step:Step,data:Reply,tr:boolean):string{
  const t:T=(a,b)=>tr?a:b
  const app=data.name||step.app||''
  const place=placeOf(step)
  const file=step.path||''
  const test=data.status==='simulated'?' (TEST)':''
  const obj=(s:string)=>quoted(s,tr)
  switch(step.op){
    case 'openApp':
      if(data.status==='focused')return t(app+' zaten açıktı, öne getirdim.',app+' was already open. I brought it to the front.')
      if(data.status==='running')return t(app+' zaten açık, ama Windows öne getirmeme izin vermedi.',app+' is already open, but Windows did not let me bring it forward.')
      if(data.status==='requested')return t(accusative(app)+' başlattım. Penceresi henüz görünmedi.','I started '+app+'. Its window has not appeared yet.')
      return t(accusative(app)+' açtım.','Opened '+app+'.')+test
    case 'closeApp':
      if(data.status==='exited')return t(accusative(app)+' tamamen kapattım, arka planda da çalışmıyor.','Closed '+app+' completely, including its background process.')
      if(data.status==='background')return t(app+' penceresini kapattım ama uygulama arka planda çalışmaya devam ediyor.','Closed the '+app+' window, but the app is still running in the background.')
      if(data.status==='closedTab')return t(app+' sekmesini kapattım.','Closed the '+app+' tab.')
      return t(accusative(app)+' kapattım.','Closed '+app+'.')+test
    case 'webLink':
      if(!step.app)return t(step.label+' sayfasını açtım.','Opened '+step.label+'.')
      if(step.label&&step.url?.includes(encodeURIComponent(step.label)))return t(step.app+' üzerinde '+obj(step.label||'')+' aramasını açtım.','Opened a '+step.app+' search for '+obj(step.label||'')+'.')
      return t(step.app+' sitesini açtım.','Opened the '+step.app+' website.')
    case 'openSettings':{
      const page=settingName(step.command||'',tr)
      if(step.label==='toggle')return t('Bunu doğrudan değiştiremiyorum. '+page+' ayar sayfasını açtım, oradan tek tıkla değiştirebilirsin.','I cannot switch that directly. I opened the '+page+' settings page, one click there does it.')
      return t(page==='Windows Ayarları'?'Windows Ayarları’nı açtım.':page+' ayarlarını açtım.',page==='Windows Settings'?'Opened Windows Settings.':'Opened '+page+' settings.')+test
    }
    case 'volume':
      if(data.value===undefined||data.value===null)return t('Ses ayarını değiştirdim.','Changed the volume.')+test
      if(step.command==='mute')return t('Sesi kapattım.','Muted the sound.')
      if(data.wasMuted&&!data.muted)return t('Sesi geri açtım, seviye %'+data.value+'.','Sound is back on at '+data.value+'%.')
      if(data.value===data.before)return t('Ses zaten %'+data.value+'.','The volume is already '+data.value+'%.')
      return t('Sesi %'+data.value+' yaptım.'+(data.muted?' Ses hâlâ kapalı.':''),'Set the volume to '+data.value+'%.'+(data.muted?' It is still muted.':''))
    case 'media':{
      const names:Record<string,[string,string]>={play:['Oynat','play'],pause:['Duraklat','pause'],next:['Sonraki parça','next track'],previous:['Önceki parça','previous track']}
      const [a,b]=names[step.command||'']||['','']
      return t(a+' komutunu oynatıcıya gönderdim.','Sent the '+b+' command to your player.')+test
    }
    case 'windowAction':
      if(step.command==='closeAll'){
        const left=data.near||[]
        return (data.value?t(data.value+' pencereyi kapattım.','Closed '+data.value+' windows.'):t(left.length?'':'Kapatılacak açık pencere yoktu.',left.length?'':'There was no open window to close.'))+
          (left.length?' '+t('Şunlar açık kaldı, kaydetme sorusu gösteriyor olabilirler: ','Still open, maybe asking to save: ')+left.join(', ')+'.':'')+test
      }
      if(step.command==='desktop')return t('Tüm pencereleri küçülttüm.','Minimized all windows.')+test
      if(step.command==='focus')return t(accusative(app)+' öne getirdim.','Brought '+app+' to the front.')+test
      return step.command==='maximize'?t(app+' penceresini büyüttüm.','Maximized '+app+'.')+test:t(app+' penceresini küçülttüm.','Minimized '+app+'.')+test
    case 'brightness':return data.value===data.before?t('Parlaklık zaten %'+data.value+'.','Brightness is already '+data.value+'%.'):t('Parlaklığı %'+data.value+' yaptım.','Set the brightness to '+data.value+'%.')+test
    case 'darkMode':return step.command==='on'?t('Windows’u karanlık moda geçirdim.','Switched Windows to dark mode.')+test:t('Windows’u açık moda geçirdim.','Switched Windows to light mode.')+test
    case 'musicSearch':
      if(step.command==='play'&&data.playing)return (data.matched===false?t('Spotify’da '+obj(step.content||'')+' için ilk sonucu başlattım. Şu an çalan: '+data.playing+'.','I started the top Spotify result for '+obj(step.content||'')+'. Now playing: '+data.playing+'.'):
        t('Spotify’da çalıyor: '+data.playing+'.','Now playing on Spotify: '+data.playing+'.'))
      if(data.status==='requested')return t('Spotify’a '+obj(step.content||'')+' aramasını gönderdim. Penceresi henüz görünmedi.','I sent Spotify a search for '+obj(step.content||'')+'. Its window has not appeared yet.')
      return t('Spotify’da '+obj(step.content||'')+' aramasını açtım.','I opened a Spotify search for '+obj(step.content||'')+'.')+
        (step.label==='list'?t(' Listeyi veya albümü kendim başlatamıyorum, sonuçlardan seçmen gerekiyor.',' I cannot start a playlist or album myself, so pick it from the results.'):'')+test
    case 'openBin':return t('Geri Dönüşüm Kutusu’nu açtım.','Opened the Recycle Bin.')+test
    case 'emptyBin':return data.value===0?t('Geri Dönüşüm Kutusu zaten boştu.','The Recycle Bin was already empty.'):t('Geri Dönüşüm Kutusu’nu boşalttım'+(data.value?', '+data.value+' öğe silindi':'')+'.','Emptied the Recycle Bin'+(data.value?', '+data.value+' items are gone':'')+'.')+test
    case 'power':
      if(step.command==='cancel')return t('İptal ettim, bilgisayar açık kalıyor.','Canceled. The computer stays on.')
      if(step.command==='sleep')return t('Bilgisayarı uyku moduna alıyorum.','Putting the computer to sleep.')+test
      return t('Bilgisayar '+(data.value||20)+' saniye içinde '+(step.command==='restart'?'yeniden başlayacak':'kapanacak')+'. Durdurmak için “vazgeç” de.','The computer will '+(step.command==='restart'?'restart':'shut down')+' in '+(data.value||20)+' seconds. Say “cancel” to stop it.')+test
    case 'lockScreen':return t('Bilgisayarı kilitledim.','Locked the computer.')+test
    case 'screenshot':return t('Ekran görüntüsünü Resimler klasörüne kaydettim'+(data.name?': '+data.name:'')+'.','Saved a screenshot in Pictures'+(data.name?': '+data.name:'')+'.')+test
    case 'typeText':return t(app+' penceresine '+obj(step.content||'')+' yazdım.','Typed '+obj(step.content||'')+' into '+app+'.')+test
    case 'systemInfo':
      if(step.command==='time')return t('Saat ','It is ')+new Date().toLocaleTimeString(tr?'tr-TR':'en-US',{hour:'2-digit',minute:'2-digit'})+'.'
      if(step.command==='date')return t('Bugün ','Today is ')+new Date().toLocaleDateString(tr?'tr-TR':'en-US',{day:'numeric',month:'long',year:'numeric',weekday:'long'})+'.'
      return data.value===undefined||data.value===null?t('Pil bilgisini okudum.','Read the battery level.')+test:
        t('Pil %'+data.value+(data.charging?', şarj oluyor.':'.'),'Battery is at '+data.value+'%'+(data.charging?' and charging.':'.'))
    case 'openFolder':return !file?t(place?placeName(place,true)+' klasörünü açtım.':'Klasörü açtım.',place?'Opened '+placeName(place,false)+'.':'Opened the folder.')+test:
      t(obj(file)+' klasörünü açtım.','Opened the folder '+obj(file)+'.')+test
    case 'openDocument':return t(obj(file)+' dosyasını açtım.','Opened '+obj(file)+'.')+test
    case 'createFolder':case 'createText':{
      const folder=step.op==='createFolder',name=data.created||file
      if(step.write)return t(inside(place,t)+obj(name)+' dosyasını yazıp kaydettim.','Wrote and saved '+obj(name)+inside(place,t)+'.')
      return t(inside(place,t)+obj(name)+(folder?' klasörünü':' dosyasını')+' oluşturdum.','Created the '+(folder?'folder ':'file ')+obj(name)+inside(place,t)+'.')
    }
    case 'editText':return t(obj(file)+(step.append?' dosyasına ekledim.':' dosyasının içeriğini değiştirdim. Önceki hâlini yedekledim.'),
      (step.append?'Added that to ':'Replaced the content of ')+obj(file)+(step.append?'.':'. The previous version is backed up.'))
    case 'undoCreate':return t(accusativeFile(file)+' geri aldım. Geri Dönüşüm Kutusu’nda duruyor.','Took back '+obj(file)+'. It is in the Recycle Bin.')
    case 'restoreBackup':return t(obj(file)+' dosyasının önceki hâlini geri getirdim.','Restored the previous version of '+obj(file)+'.')
    case 'restoreDeleted':return t(accusativeFile(file,step.folder)+' geri getirdim.','Brought back '+obj(file)+'.')
    case 'recycleDocument':return t(accusativeFile(file,data.folder)+(data.count?' içindeki '+data.count+' öğeyle birlikte':'')+' sildim. Geri Dönüşüm Kutusu’nda duruyor.','Deleted '+obj(file)+(data.count?' with the '+data.count+' items in it':'')+'. It is in the Recycle Bin.')
    case 'copyDocument':case 'moveDocument':{
      const to=step.to||'',same=(s:string)=>s.slice(0,s.lastIndexOf('/')+1)
      const target=step.toPlace?placeName(step.toPlace,tr):''
      if(step.op==='moveDocument'&&!step.toPlace&&same(file)===same(to))return t(obj(file)+' adını '+obj(to.split('/').pop()!)+' yaptım.','Renamed '+obj(file)+' to '+obj(to.split('/').pop()!)+'.')
      const where=target?target+(to.includes('/')?'/'+to.slice(0,to.lastIndexOf('/')):''):to.includes('/')?to.slice(0,to.lastIndexOf('/')):to
      const verb=step.op==='copyDocument'
      return t(accusativeFile(file)+' '+obj(where)+(to.includes('/')||target?' klasörüne':' olarak')+(verb?' kopyaladım.':' taşıdım.'),(verb?'Copied ':'Moved ')+obj(file)+' to '+obj(where)+'.')
    }
  }
  return t('Tamamlandı.','Done.')
}
const accusativeFile=(file:string,folder?:boolean)=>'“'+file+'”'+(!folder&&/\.[^/.\s]{1,5}$/.test(file)?' dosyasını':' klasörünü')

/** Why a step did not work, and what the user can say instead. */
export function failed(step:Step,reason:string,data:Reply|undefined,tr:boolean):string{
  const t:T=(a,b)=>tr?a:b
  const app=data?.name||step.app||''
  const near=(data?.near||[]).slice(0,3)
  const file=step.path||''
  const folder=step.op==='createFolder'||step.op==='openFolder'||!!step.folder
  const obj=(s:string)=>quoted(s,tr)
  if(reason==='permission')return t('İzin verilmedi veya işlem durduruldu.','Access was denied or the action was stopped.')
  if(reason==='canceled')return t('Durdurdum.','Stopped.')
  if(step.app!==undefined&&reason==='missing'){
    if(step.op!=='openApp'&&step.op!=='typeText')return t(app+' açık görünmüyor.',app+' does not seem to be open.')
    return near.length?t(obj(step.app)+' adında bir uygulama bulamadım. Şunlar var: '+near.join(', ')+'. Hangisini açayım?','I could not find an app named '+obj(step.app)+'. Close matches: '+near.join(', ')+'. Which one should I open?'):
      t(obj(step.app)+' adında bir uygulama yüklü değil, benzer bir ad da bulamadım. İstersen “Google’da '+step.app+' ara” de, web’de açayım.','No app named '+obj(step.app)+' is installed, and nothing similar either. You can say "search Google for '+step.app+'".')
  }
  if(reason==='notPlaying')return t('Spotify’da '+obj(step.content||'')+' aramasını açtım ama çalmaya başlatamadım. Sonucun oynat düğmesine basman gerekiyor.','I opened the Spotify search for '+obj(step.content||'')+', but could not start it. Press play on the result.')
  if(reason==='ambiguous')return t(obj(step.app||'')+' birden fazla uygulamaya uyuyor: '+near.join(', ')+'. Hangisini kastettin?',obj(step.app||'')+' matches several apps: '+near.join(', ')+'. Which one did you mean?')
  if(reason==='stillOpen')return t(app+' hâlâ açık. Kaydetme veya çıkış sorusu gösteriyor olabilir, onu sana bıraktım.',app+' is still open. It may be asking to save or confirm, and I left that to you.')
  if(reason==='tab')return t(app+' bir tarayıcı penceresinde açık ama sekmeyi kapatamadım. Tarayıcının tamamını kapatmamı istersen adını söyle.',app+' is open in a browser window, but I could not close the tab. Name the browser if you want all of it closed.')
  if(reason==='noWindow')return t(app+' için bir pencere bulamadım.','I could not find a window for '+app+'.')
  if(reason==='focus')return t(app+' penceresini öne getiremedim. Pencereye bir kez tıklayıp tekrar söyle.','I could not bring '+app+' to the front. Click its window once and ask again.')
  if(reason==='partial')return t('Pencere değiştiği için yazmayı yarıda kestim. Yazılanı kontrol et.','I stopped typing because the window changed. Check what was typed.')
  if(reason==='blocked')return t(app+' penceresine yazı göndermiyorum, çünkü orada yazılan metin komut olarak çalışabilir.','I do not type into '+app+', because text there could run as a command.')
  if(reason==='accessDenied')return t('Windows, '+(app||'bu')+' için buna izin vermedi. Uygulama yönetici olarak çalışıyor olabilir.','Windows did not allow this for '+(app||'that')+'. It may be running as administrator.')
  if(reason==='declined')return t(app+' arka planda çalışmaya devam ediyor.',app+' keeps running in the background.')
  if(reason==='unsupported')return t('Bu ekran parlaklığının değiştirilmesine izin vermiyor. Harici bir monitörse kendi düğmelerini kullanman gerekiyor.','This screen does not allow changing its brightness. An external monitor has its own buttons.')
  if(reason==='nothing'&&step.op==='power')return t('Bekleyen bir kapatma işlemi yoktu.','There was no pending shutdown.')
  if(reason==='protected')return t('MERGEN’in kendi klasörüne dokunmuyorum.','I do not touch the MERGEN folder itself.')
  if(reason==='tooLarge')return t(obj(file)+' çok büyük. Geri Dönüşüm Kutusu’na sığmayabilir ve kalıcı silinebilir, o yüzden silmedim.',obj(file)+' is too large. It may not fit in the Recycle Bin and could be lost for good, so I left it.')
  if(reason==='inUse')return t(obj(file)+' silinemedi. Başka bir uygulama kullanıyor olabilir, onu kapatıp tekrar dene.','I could not delete '+obj(file)+'. Another app may be using it. Close that app and try again.')
  if(step.op==='restoreDeleted')return t(accusativeFile(file,step.folder)+' geri getiremedim. Geri Dönüşüm Kutusu boşaltılmış olabilir.','I could not bring back '+obj(file)+'. The Recycle Bin may have been emptied.')
  if(step.op==='systemInfo')return t('Bu bilgisayarda pil bilgisi yok.','This computer reports no battery.')
  if(reason==='notFound'||reason==='locate')return t(obj(file)+(folder?' klasörünü':' dosyasını')+(placeOf(step)?' '+placeName(placeOf(step)!,true)+' içinde':' Masaüstü, Belgeler, İndirilenler ve diğer klasörlerinde')+' bulamadım.','I could not find '+obj(file)+(placeOf(step)?' in '+placeName(placeOf(step)!,false):' on your Desktop or in Documents, Downloads and your other folders')+'.')
  if(reason==='several')return t(obj(file)+' birden fazla yerde var: '+near.join(', ')+'. Hangisi olduğunu klasörüyle söyle.',obj(file)+' exists in several places: '+near.join(', ')+'. Say which folder you mean.')
  if(reason==='duplicate')return t(obj(step.to||file)+' zaten var. Üzerine yazmadım.',obj(step.to||file)+' already exists. I did not overwrite it.')
  if(reason==='changed')return t(obj(file)+' bu arada değişmiş, dokunmadım.',obj(file)+' has changed in the meantime, so I left it alone.')
  if(reason==='folder')return t('Bu konum izinli değil. Ayarlar → Araçlar ve Yetkiler bölümündeki klasör sınırını kontrol et.','That location is not allowed. Check the folder limit in Settings → Tools and permissions.')
  if(reason==='invalidFile')return t('Bu dosya türünü açıp değiştiremiyorum.','I cannot work with this file type.')
  if(reason==='length')return t('Dosya veya metin çok büyük.','The file or text is too large.')
  return t('Bunu yapamadım'+(app||file?': '+(app||file):'')+'. Sonucu doğrulayamadığım için yapıldı demiyorum.','I could not do that'+(app||file?': '+(app||file):'')+'. I cannot confirm any result.')
}

/** A step whose target MERGEN inferred. It runs after "evet". */
export function asked(steps:Step[],tr:boolean):string{
  const t:T=(a,b)=>tr?a:b
  const one=(s:Step):[string,string]=>{
    const file=quoted([placeOf(s)&&placeName(placeOf(s)!,tr),s.path].filter(Boolean).join('/'),tr),app=s.app||''
    const kind=s.folder?' klasörünü ':' dosyasını '
    const to=s.toPlace?placeName(s.toPlace,tr):s.to||''
    switch(s.op){
      case 'openApp':return [accusative(app)+' aç',"open "+app]
      case 'closeApp':return [accusative(app)+' kapat','close '+app]
      case 'musicSearch':return s.command==='search'?['Spotify’da '+quoted(s.content||'',tr)+' ara','search Spotify for '+quoted(s.content||'',tr)]:['Spotify’da '+quoted(s.content||'',tr)+' çal','play '+quoted(s.content||'',tr)+' on Spotify']
      case 'openBin':return ['Geri Dönüşüm Kutusu’nu aç','open the Recycle Bin']
      case 'typeText':return [app+' penceresine '+quoted(s.content||'',tr)+' yaz','type '+quoted(s.content||'',tr)+' into '+app]
      case 'recycleDocument':return [file+kind+'sil','delete '+file]
      case 'copyDocument':return [file+kind+quoted(to,tr)+' konumuna kopyala','copy '+file+' to '+quoted(to,tr)]
      case 'moveDocument':return s.toPlace||to.includes('/')?[file+kind+quoted(to,tr)+' konumuna taşı','move '+file+' to '+quoted(to,tr)]:[file+' adını '+quoted(to,tr)+' olarak değiştir','rename '+file+' to '+quoted(to,tr)]
      case 'editText':return [file+' dosyasına ekle','add that to '+file]
      case 'power':return ['bilgisayarı '+(s.command==='restart'?'yeniden başlat':s.command==='sleep'?'uyut':'kapat'),(s.command==='restart'?'restart':s.command==='sleep'?'suspend':'shut down')+' the computer']
      case 'windowAction':return s.command==='closeAll'?['açık pencerelerin hepsini kapat','close all open windows']:[app+' penceresini değiştir','change the '+app+' window']
    }
    return [targetOf(s,tr)+' işlemini yap','do '+targetOf(s,tr)]
  }
  if(steps[0]?.op==='emptyBin')return t('Geri Dönüşüm Kutusu’nu boşaltayım mı? İçindekiler kalıcı olarak silinir, geri getiremem.','Empty the Recycle Bin? Its contents will be gone for good.')
  if(steps.length>1)return t('Şunları yapayım mı?','Should I do this?')+'\n'+steps.slice(0,12).map(s=>{const w=one(s)[tr?0:1];return '• '+w[0].toLocaleUpperCase(tr?'tr':'en')+w.slice(1)}).join('\n')+(steps.length>12?t('\n… ve '+(steps.length-12)+' işlem daha.','\n… and '+(steps.length-12)+' more.'):'')
  const [a,b]=one(steps[0])
  const said=/(?:[aeıioöuü])$/.test(a)?a+'y':a
  const last=(a.match(/[aeıioöuü]/g)||['a']).at(-1)!,wide='aıou'.includes(last)
  return t(said[0].toLocaleUpperCase('tr')+said.slice(1)+(wide?'ayım mı?':'eyim mi?'),'Should I '+b+'?')
}

export function hint(reason:string|undefined,tr:boolean){
  const t:T=(a,b)=>tr?a:b
  switch(reason){
    case 'console':return t('Terminal pencerelerine yazı göndermiyorum, çünkü orada yazılan metin komut olarak çalışabilir. Diğer pencerelere yazabilirim, örneğin: Not Defteri’ne “merhaba” yaz.','I do not type into terminal windows, because text there could run as a command. I can type into other windows, for example: type "hello" into Notepad.')
    case 'close':return t('Neyi kapatayım? Örneğin “Spotify’ı kapat” de.','What should I close? For example, say "Close Spotify".')
    case 'open':return t('Neyi açayım? Örneğin “Spotify’ı aç” de.','What should I open? For example, say "Open Spotify".')
    case 'item':return t('Hangi dosyayı veya klasörü kastettiğini bulamadım. Adını yazar mısın?','Which file or folder do you mean? Please write its name.')
    case 'no':return t('Tamam, yapmadım.','All right, I left it.')
    case 'nothing':return t('O klasörde buna uyan bir dosya yok.','That folder has no matching file.')
    case 'tooMany':return t('Bu 50’den fazla öğe demek. Güvenlik için bu kadarını tek seferde yapmıyorum, türünü veya klasörünü daraltır mısın?','That is more than 50 items. Please narrow it down by type or folder.')
    case 'later':return t('İleri bir zaman için bunu şimdi çalıştırmadım. Görevler bölümünden saatini ayarlayabilirsin.','I did not run this now, because it is for later. You can set a time for it in Tasks.')
    case 'words':return t('Yazmamı istediğin metni tırnak içinde ver. Örneğin: Not Defteri’ne “Merhaba dünya” yaz. Bir metin hazırlamamı istiyorsan uygulama adı vermeden sor.','Put the text to type in quotes. For example: type "Hello world" into Notepad. To have a text written for you, ask without naming an app.')
  }
  return t('Bunu tam anlayamadım, hiçbir işlem yapmadım. Şöyle söyleyebilirsin: “Spotify’ı aç”, “Masaüstünde Projeler adında bir klasör oluştur”, “Sesi %30 yap”, “İndirilenleri aç”.',
    'I did not fully understand that, and nothing ran. You can say: "Open Spotify", "Create a folder called Projects on my desktop", "Set the volume to 30%", "Open downloads".')
}

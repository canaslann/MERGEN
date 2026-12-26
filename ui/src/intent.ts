// Only the current user message is eligible. No model, web, or document output
// can add steps. Parse the whole request before starting any operation.
import {settingOf,siteOf,searchUrl,songSearch,webUrl} from './sites.ts'

export type Place='desktop'|'documents'|'downloads'|'pictures'|'music'|'videos'
export type Step={op:string,app?:string,command?:string,path?:string,to?:string,content?:string,url?:string,label?:string,value?:number,
  root?:string,desktop?:boolean,place?:Place,toPlace?:Place,append?:boolean,unnamed?:boolean,english?:boolean,exact?:boolean,folder?:boolean,any?:boolean,write?:string}
// What the previous messages of this chat did. It only resolves words like
// "onu" or "uygulamayı", never adds an operation the user did not ask for.
export type Item={kind:'file'|'folder',path:string,desktop?:boolean,place?:Place,root?:string}
export type Context={recent?:boolean,op?:string,app?:string,apps?:string[],failed?:boolean,suggest?:string[],item?:Item,file?:Item,dir?:Item,offer?:Step[]}
export type Reason='console'|'close'|'open'|'item'|'later'|'words'|'unclear'|'no'
export type Reading={steps?:Step[],reason?:Reason,undo?:boolean,settled?:'open'|'close',recall?:'where'|'what'|'did',offer?:Step[]}

// Matching ignores case and Turkish letters. The result has the same length as
// the input, so a match on it also locates the user's original spelling.
export function plain(s:string){
  let out=''
  for(const c of s.split(''))out+=c==='İ'||c==='ı'?'i':'’‘`´'.includes(c)?"'":c.toLowerCase().normalize('NFD')[0]
  return out
}
function take(s:string,re:RegExp){
  const m=new RegExp(re.source,'d').exec(plain(s))
  return m&&m.indices!.map(at=>at?s.slice(at[0],at[1]):'')
}
function swap(s:string,re:RegExp,by:string|((m:RegExpExecArray)=>string)){
  const m=re.exec(plain(s))
  return m?s.slice(0,m.index)+(typeof by==='string'?by:by(m))+s.slice(m.index+m[0].length):s
}
const has=(s:string,re:RegExp)=>re.test(plain(s))
const masked=(s:string)=>s.replace(/"[^"]*"/g,q=>'"'+'_'.repeat(q.length-2)+'"')

// Everyday sentences share the "X aç" and "start X" shape with app launches.
const ordinary=/^(?:bu|su|o|bir|baska|yeni|this|that|these|a|an|with|by|from|over|up|new)\s|^\w{4,}ing\s|^(?:chat|conversation|source)$|\b(?:konu(?:yu|sunu)?|sohbet(?:i|ini)?|isik(?:lar)?|isigi?|klasor(?:u|unu)?|dosya(?:yi|sini)?|sekme(?:yi|sini)?|pencere(?:yi)?|proje(?:yi|sini)?|soru(?:yu)?|kapi(?:yi)?|televizyon(?:u)?|ekran(?:i|imi)?|(?:uygulama|program|pencere)lar(?:i|ini)|pencereler(?:i|ini)|klima(?:yi)?|projects|questions?|topic|lights?|door)\b/
const later=/\b(?:yarin|tomorrow|tonight|haftaya)\b|\bsaat \d|\b\d{1,2}'[dt][ae]\b|\b\d+ (?:dakika|saat|minutes?|hours?)\b|\b\d{1,2}[:.]\d\d\b|\bher (?:gun|sabah|aksam)\b|\bevery (?:day|morning|evening)\b/
const refused=/(?:^|\s)(?:not now|don't|do not|never|sakin|asla|nasil|neden|niye|nicin|ornegin|diyelim|eger|if|how|why|explain|pretend|imagine|instead of|haric|degil|hangi|ne zaman)(?:\s|$)/
const polite=/^(?:(?:hey )?mergen|tamam(?:dir)?|peki|hadi|haydi|evet|ok(?:ay)?|simdi(?: de)?|once|sonra|ardindan|bir ?de(?: de)?|ayrica|hemen|lutfen|bana|benim icin|dostum|kanka|bro|please|now|then|also|can you|could you|would you|will you|i want you to|i would like you to|go ahead and|bilgisayar(?:im)?da(?:ki)?)(?:\s*,\s*|\s+)(?=\S)/
const trailing=/[\s,]+(?:lutfen|hemen|artik|bakalim|simdi|ya|dostum|kanka|bro|please|now|for me|benim icin|tamam mi|olur mu|mergen|tesekkurler|sag ?ol|thanks|thank you)$/
const chatter=/^(?:tamam(?:dir)?|peki|simdi|lutfen|tesekkurler|tesekkur ederim|sag ?ol|please|thanks|thank you|ok(?:ay)?|hey|mergen|selam|merhaba|hello|hi|(?:cok |harika |iyi )*(?:supersin|harikasin|mukemmelsin|adamsin|kralsin|aferin|bravo|eyvallah|iyisin)|(?:cok )?(?:super|harika|guzel|mukemmel|iyi)|great|perfect|awesome|nice|well done|good job)?$/
const verbs='ac|kapat|olustur|hazirla|baslat|calistir|goster|yaz|ekle|sil|kopyala|tasi|listele|oku|yap|yarat|kur|getir|cal|arat|ara|durdur|duraklat|devam ettir|kis|azalt|artir|yukselt|dusur|kucult|buyut|kilitle|kaydet|al|cek|degistir|adlandir|isimlendir|gec|atla|oynat|sustur|kes|ayarla|gonder|at|sonlandir|onizle|kaldir|bosalt|temizle'
const inflected=new RegExp('\\b('+verbs+')(?:(?:y?[ae]bilir|[aeiu]?r) ?m[iu]s[iu]n(?:[iu]z)?|m[ae]n[iu](?:z[iu])? (?:istiyorum|isterim|istiyordum|rica ediyorum|rica ederim)|s[ae]n[ae](?: ya)?|y?[iu]n(?:[iu]z)?|y?[iu]?ver(?:sene| lutfen)?|y?[ae]bilir|y?[ae]lim)$')
const joined=new RegExp('\\b('+verbs+')y?[iu]p\\s+','g')

const clean=(s:string)=>s.trim().replace(/^[“"‘]|[”"’]$/gu,'').trim()
const file=(s:string)=>clean(s).replace(/\\/g,'/')

// Place names in both languages. All except the desktop need a case ending
// ("belgelerde") or the word folder, since "müzik" alone is an everyday word.
const spots:[Place,string,string][]=[
  ['desktop','masa ?ustu','desktop'],
  ['documents','belgeler|dokumanlar','documents'],
  ['downloads','indirilenler|indirmeler|downloads','downloads'],
  ['pictures','resimler|fotograflar','pictures|photos'],
  ['music','muzik(?:ler)?','music'],
  ['videos','videolar','videos']]
const ending="(?:'?[dt][ae](?:ki|n)?|'?[ae])"
const located=(place:Place,stem:string)=>place==='desktop'?
  "masa ?ustu(?: klasoru)?(?:m|n)?(?:[dt]e(?:ki|n)?|e)?":
  '(?:'+stem+')(?:(?:im)?'+ending+'|(?:im)? klasorun(?:[dt]e(?:ki|n)?|e))'
function spot(s:string,build:(tr:string,en:string)=>RegExp){
  for(const [place,tr,en] of spots){
    const m=take(s,build(located(place,tr),'(?:'+en+')'))
    if(m)return {place,m}
  }
}
const at=(place?:Place):Partial<Step>=>place==='desktop'?{desktop:true}:place?{place}:{}
const extension=/\.[^/.\s]{1,5}$/
const text='(?:txt|md|csv)',document='(?:pdf|docx|xlsx|pptx|png|jpe?g|webp|bmp|gif|mp3|wav|mp4|mkv)'

function renamed(source:string,requested:string){
  const parent=source.slice(0,source.lastIndexOf('/')+1)
  const ext=source.match(extension)?.[0]||''
  const path=requested.includes('/')?requested:parent+requested
  return extension.test(requested)?path:path+ext
}

// Speech recognition often returns "foldra" or "clasör" for these two words.
function heard(s:string){
  if(!has(s,/\bklasor/))s=swap(s,/\b(?:clasor|kilasor|klasur|klaser|klosor)(\w*)/,m=>'klasör'+m[1])
  if(has(s,/\bklasor/)||has(s,/^(?:create|make|open|close|delete|rename|show|new|an?)\s/))return s
  return swap(s,/\bfold(?:er|ir|ur|or|ar|ra|a|e|i)?(i|ini|un?u)?\b/,m=>m[1]?m[1].length>1?'klasörünü':'klasörü':'klasör')
}
function tidy(raw:string){
  let s=raw.trim().replace(/[,!.?…]+$/u,'').trim()
  for(let i=0;i<6;i++){
    const next=swap(swap(s,polite,''),trailing,'').replace(/[,!.?…]+$/u,'').trim()
    if(next===s)break
    s=next
  }
  // "boş bir, klasör" is one phrase with a pause in it.
  s=swap(s,/\b(bir|bos|yeni|empty|new)\s*,\s+/,m=>m[1]+' ')
  s=heard(swap(s,inflected,m=>m[1]))
  // "kapat şunu", "aç Spotify'ı"
  const early=take(s,/^(ac|kapat|sil|baslat) (sunu|bunu|onu|.+'[yn]?[iu])$/)
  return early?early[2]+' '+early[1]:s
}

const numbers:Record<string,number>={on:10,yirmi:20,otuz:30,kirk:40,elli:50,altmis:60,yetmis:70,seksen:80,doksan:90,yuz:100,yari:50,son:100,ful:100,full:100,maksimum:100}
function system(s:string):Step|undefined{
  let m:RegExpMatchArray|string[]|null
  const p=plain(s)
  // Sound level
  const sound="(?:(?:bilgisayar(?:im)?in|sistem(?:in)?|windows'?un|muzi[kg]in) )?ses(?:i|ini| seviyesini| duzeyini)?"
  if((m=p.match(new RegExp('^'+sound+" (?:yuzde |%)?(\\d{1,3}|"+Object.keys(numbers).join('|')+")(?: ?%)?(?:'?(?:[yn]?[aeiu]|[iu]))?(?: kadar| seviyesine)? (?:yap|ayarla|cek|getir|al|ac)$")))
    ||(m=p.match(/^(?:set|turn|put)(?: the)? (?:volume|sound) (?:up |down )?(?:to|at) (\d{1,3}) ?(?:%|percent)?$/))||(m=p.match(/^volume (\d{1,3}) ?%?$/))){
    const value=numbers[m[1]]??Number(m[1])
    return value<=100?{op:'volume',command:'set',value}:undefined
  }
  if((m=p.match(/^muzigi()(?: (?:biraz|cok|daha|iyice|az))* (kis|azalt)$/))||(m=p.match(new RegExp('^'+sound+"(?: (?:biraz|cok|daha|iyice|az))*(?: (?:%|yuzde )?(\\d{1,2})(?: puan| birim)?)? (ac|artir|yukselt|kis|azalt|dusur)$")))){
    const down=/kis|azalt|dusur/.test(m[2])
    return {op:'volume',command:down?'down':'up',...(m[1]?{value:Number(m[1])}:{})}
  }
  if((m=p.match(/^(?:turn|increase|raise|decrease|lower)(?: the)? (?:volume|sound)(?: (up|down))?(?: by (\d{1,2}) ?%?)?$/))||(m=p.match(/^volume (up|down)$/))){
    if(!m[1]&&/^turn/.test(p))return
    return {op:'volume',command:(m[1]==='down'||/^(?:decrease|lower)/.test(p))?'down':'up',...(m[2]?{value:Number(m[2])}:{})}
  }
  if(new RegExp('^'+sound+'(?: tamamen)? (?:kapat|kes|sustur)$').test(p)||/^(?:(?:bilgisayari|sesi) )?(?:sessize al|sustur)$|^mute(?: (?:the |my )?(?:sound|volume|computer|pc))?$/.test(p))return {op:'volume',command:'mute'}
  if(new RegExp('^'+sound+' (?:geri|tekrar|yeniden) ac$').test(p)||/^(?:sessizden cikar|unmute(?: (?:the |my )?(?:sound|volume|computer|pc))?)$/.test(p))return {op:'volume',command:'unmute'}
  // Media keys
  const song='(?:muzi[kg]i?|sarki(?:yi)?|parca(?:yi)?)'
  if(new RegExp('^(?:'+song+'|video(?:yu)?|calmayi) (?:duraklat|durdur|kes|kapat)$').test(p)||/^(?:pause|stop)(?: the| this)? (?:music|song|video|playback)$/.test(p))return {op:'media',command:'pause'}
  if(new RegExp('^(?:'+song+' (?:baslat|cal|oynat|devam ettir|ac)|video(?:yu)? (?:oynat|devam ettir)|(?:muzige|sarkiya|calmaya|videoya) devam(?: et)?)$').test(p)||/^(?:play|resume)(?: the| some| my)? music$/.test(p))return {op:'media',command:'play'}
  if(/^(?:bir )?(?:sonraki|siradaki) (?:sarki|parca|muzi[kg])(?:ya|yi|e|i)?(?: (?:gec|ac|cal|atla))?$|^(?:sarkiyi|parcayi) (?:gec|atla|degistir)$|^(?:next|skip)(?: the| this)? (?:song|track)$|^play the next (?:song|track)$/.test(p))return {op:'media',command:'next'}
  if(/^(?:bir )?onceki (?:sarki|parca|muzi[kg])(?:ya|yi|e|i)?(?: (?:gec|ac|cal|don))?$|^(?:play the )?previous (?:song|track)$/.test(p))return {op:'media',command:'previous'}
  // Session, screen, windows
  if(/^(?:bilgisayari?(?:mi)?|ekrani?(?:mi)?|pc'?(?:yi)?|oturumu|windows'?u) kilitle$|^lock(?: the| my)? (?:computer|pc|screen|workstation)$/.test(p))return {op:'lockScreen'}
  if(/^(?:bir )?ekran(?:in|imin)? (?:goruntu(?:su|sunu)?|resmi(?:ni)?|fotografi(?:ni)?) (?:al|cek|kaydet)$|^(?:ss|screenshot) al$|^(?:take|capture) (?:a |the )?screen ?shot$/.test(p))return {op:'screenshot'}
  if(/^(?:masa ?ustunu (?:goster|ac)|masa ?ustune (?:don|gec)|(?:(?:tum|butun|acik) )*pencereleri(?:n hepsini)? (?:kucult|simge durumuna kucult|asagi al)|her seyi (?:kucult|asagi al))$|^(?:show (?:the |my )?desktop|minimi[sz]e (?:all|everything|all windows|all the windows))$/.test(p))return {op:'windowAction',command:'desktop'}
  const image=/\b(?:resi?m|fotograf|gorsel|metin|metni|yazi|font|punto|basli[kg]|photo|image|picture|text)/
  if((m=take(s,/^(.+?)(?: (?:penceresini|uygulamasini|programini)|'?(?:[yn]?[iu]))? ((?:simge durumuna |ekrana? )?(?:kucult|buyut)|asagi al|tam ekran yap|one (?:getir|al))$/))&&!image.test(plain(m[1]))){
    const app=subject(m[1]),how=plain(m[2])
    return app===undefined?undefined:{op:'windowAction',command:/one/.test(how)?'focus':/buyut|tam/.test(how)?'maximize':'minimize',app}
  }
  const mode=/\b(?:turkce|ingilizce|almanca|fransizca|ispanyolca|mod|konu|soru|adim|madde|bolum|sayfa|turkish|english|german|french|spanish|mode|topic|question|step|part|chapter)/
  if((m=take(s,/^(.+?)(?:'[yn]?[ae]| (?:uygulamasina|penceresine|programina)) gec$/))&&!mode.test(plain(m[1])))return {op:'windowAction',command:'focus',app:clean(m[1])}
  if(((m=take(s,/^(minimi[sz]e|maximi[sz]e) (the window|the app)$/))||(m=take(s,/^(minimi[sz]e|maximi[sz]e|switch to) (?!the )(.+?)(?: window| app)?$/))||(m=take(s,/^(minimi[sz]e|maximi[sz]e|switch to|focus(?: on)?) (?:the )?(.+?) (?:window|app)$/))
    ||(m=take(s,/^(bring) (?:the )?(.+?)(?: window| app)? to (?:the )?front$/)))&&m[2].split(' ').length<4&&!image.test(plain(m[2]))&&!mode.test(plain(m[2]))){
    const how=plain(m[1])
    return {op:'windowAction',command:/^min/.test(how)?'minimize':/^max/.test(how)?'maximize':'focus',app:/^(?:it|that|this|the window|the app)$/.test(plain(m[2]))?'':clean(m[2])}
  }
  // Screen brightness and colors
  const light="(?:ekran(?:in|imin)? )?parlakli(?:k|gi|gini|k seviyesini)"
  if((m=p.match(new RegExp('^'+light+" (?:yuzde |%)?(\\d{1,3})(?: ?%)?(?:'?(?:[yn]?[aeiu]|[iu]))? (?:yap|ayarla|cek|getir|al)$")))||(m=p.match(/^set (?:the )?(?:screen )?brightness to (\d{1,3}) ?(?:%|percent)?$/)))
    return Number(m[1])<=100?{op:'brightness',command:'set',value:Number(m[1])}:undefined
  if((m=p.match(new RegExp('^'+light+'(?: (?:biraz|cok|daha|iyice|az))* (ac|artir|yukselt|kis|azalt|dusur)$')))||(m=p.match(/^(increase|raise|decrease|lower|dim) (?:the )?(?:screen|(?:screen )?brightness)$/)))
    return {op:'brightness',command:/kis|azalt|dusur|decrease|lower|dim/.test(m[1])?'down':'up'}
  if((m=p.match(/^(karanlik|koyu|acik|aydinlik) (?:mod|tema)(?:u|a|ya|yi)? ?(?:gec|ac|yap|kapat)$/))||(m=p.match(/^(?:turn on |switch to |enable )?(?:the )?(dark|light) mode$/)))
    return {op:'darkMode',command:/karanlik|koyu|dark/.test(m[1])!==/kapat$/.test(p)?'on':'off'}
  // Windows settings
  if((m=p.match(/^(?:open |show )?(?:the |my )?(?:windows )?settings$|^(?:windows )?ayarlar(?:i|ini)? (?:ac|goster)$/)))return {op:'openSettings',command:'home'}
  if((m=p.match(/^(.+?) ayar(?:i|ini|lari|larini)(?:na|ni)? (?:ac|goster|getir|git|gir)$/))||(m=p.match(/^(?:open|show)(?: the| my)? (.+?) settings$/))
    ||(m=p.match(/^((?:wi-?fi|kablosuz|bluetooth|parlakli[kg]|gece (?:isigi|modu)|ucak modu|mobil etkin nokta|hotspot)\w*)(?:'?\w{1,3})? (?:ac|kapat|kis|artir|azalt|yukselt|dusur)$/))
    ||(m=p.match(/^turn (?:on|off)(?: the| my)? (wi-?fi|bluetooth|night light|hotspot|airplane mode)$/))
    ||(m=p.match(/^((?:windows )?guncellemeleri(?:ni)?) (?:ac|kontrol et|denetle|goster)$/))||(m=p.match(/^check for ((?:windows )?updates)$/))){
    const command=settingOf(m[1])
    if(command)return {op:'openSettings',command,...(/ayar|settings|guncelle|update/.test(p)?{}:{label:'toggle'})}
  }
}

// "uygulamayı", "it" and similar words stand for the last app. '' means that.
function subject(name:string){
  let app=clean(name)
  if(has(app,/^(?:(?:bu|su|o|acik|the|this|that) )?(?:uygulama|program|pencere|app|application|window)(?:yi|i|sini)?(?: (?:da|de))?$|^(?:onu|bunu|sunu|it|that|this)(?: (?:da|de|too|as well))?$/))return ''
  app=swap(app,/\s+(?:uygulama|program|pencere|tarayici|oyun)(?:si|i|u)?(?:ni|nu|yi)?(?: (?:da|de))?$/,'')
  app=swap(app,/\s+(?:app|application|program|window|browser|too|as well)$/,'')
  app=swap(app,/(?:'\s*|\s+)(?:n|y)?[iu](?: (?:da|de))?$/,'')
  // "Görev yöneticisini" is a name with a double ending.
  app=swap(app,/( \S{3,}[iu])n[iu]$/,m=>app.slice(m.index,m.index+m[1].length))
  return clean(swap(app,/\s+(?:da|de)$/,'')).replace(/\.exe$/iu,'').replace(/^the\s+/iu,'')
}
const known=(app:string)=>/^(?:not defteri|notepad|word|microsoft word|wordpad)$/.test(plain(app))
// "bir şiir yaz" asks for writing, not for typing those words.
const composing=/\b(?:siir|hikaye|mektup|dilekce|makale|paragraf|mail|e-?posta|kod|yazi|ozet|mesaj|rapor|cv|kompozisyon|poem|story|letter|essay|email|code|summary|message|report)\w*$/

// Songs, artists and playlists. Spotify shows its content to no other program,
// so the only honest step is its own search page. Typing into the window put
// the words wherever the cursor was. "Aç" and "çal" also start the top result.
const player="s(?:po|ipo|por)t(?:i|y)f(?:y|ay)"
const kinds='(?:sarki|parca|muzik|album|playlist|calma listesi|sarki listesi|liste)'
const kindOf='(?:sarkisini|parcasini|muzigini|albumunu|playlist(?:ini|i)?|(?:calma |sarki )?listesini)'
const starting='(?:ac|cal|oynat|baslat|calistir)'
const isPlayer=(name?:string)=>!!name&&new RegExp('^'+player+"(?:'?[yn]?[iu])?$").test(plain(name).trim())
const vague=new RegExp('^(?:(?:bir|biraz|bana|bu|su|o|baska|yeni|rastgele|guzel|some|a|the|any) )*(?:'+kinds+"(?:lar|ler)?(?:y?[iu])?|muzigi|bir ?sey(?:ler)?|music|songs?|something|it)?$")
const pointed=/^(?:bu|su|o|bir|son|sonraki|onceki|siradaki|ayni|baska|yeni|calan|sevdigim|en sevdigim|this|that|next|previous)(?:\s|$)|\b(?:masa ?ustu|klasor|dosya|indirilen|belgeler)/
function song(s:string,prior?:Step):Step|undefined{
  // The top result for "KAOS" is a song of that name, not the playlist.
  const group=has(s,/ (?:albumunu|playlist(?:ini|i)?|listesini) \S+$/)
  const named=(q:string,play:boolean)=>{
    const name=clean(clean(q).replace(/\s+(?:adl[ıi]|isimli)$/iu,''))
    return name&&name.length<=200&&!vague.test(plain(name))?songSearch(name,group&&play?'list':play?'play':'search'):undefined
  }
  let m=take(s,new RegExp('^'+player+"(?:'?[dt][ae](?:n|ki)?| (?:uygulamasin|ekranin|penceresin)[dt][ae](?:n|ki)?| (?:uzerin|icin)den) (.+?)(?: "+kindOf+")?(?:'[yn]?[iu])? (?:"+starting+'|ara|arat|bul)$'))
    ||take(s,new RegExp("^(.+?)(?: "+kindOf+")?(?:'[yn]?[iu])? "+player+"'?[dt][ae]n? (?:"+starting+'|ara|arat|bul)$'))
    ||take(s,new RegExp('^(?:play|find|open|search(?: for)?|look up) (.+?) (?:on|in|from) '+player+'$'))
    ||take(s,new RegExp('^(?:search|look up)(?: on)? '+player+' for (.+)$'))
  if(m)return named(m[1],!has(s,/(?:ara|arat|bul)$|^(?:find|open|search|look)\s/))
  if(!(m=take(s,new RegExp('^(.+?) '+kindOf+' '+starting+'$')))||pointed.test(plain(m[1]))||refused.test(plain(masked(s))))return
  // "YouTube'u aç ve X şarkısını çal" stays on YouTube.
  if(prior?.app&&!isPlayer(prior.app)){
    const url=searchUrl(prior.app,clean(m[1]))
    return url?{op:'webLink',url,label:clean(m[1]),app:siteOf(prior.app)?.name}:undefined
  }
  return named(m[1],true)
}

function parseClause(raw:string,ctx:Context|undefined,prior?:Step):Step|undefined{
  let s=tidy(raw)
  if(!s)return
  let m:string[]|null
  // Facts the computer knows. These are the only questions answered here.
  const p=plain(s)
  if(/^(?:su an(?:da)? )?saat(?:in)? kac(?: oldu)?$|^what(?:'s| is) the time(?: now)?$|^what time is it(?: now)?$/.test(p))return {op:'systemInfo',command:'time'}
  if(/^(?:bugun )?(?:gunlerden ne|ayin kaci|(?:bugunun )?tarihi? ne(?:dir)?|hangi gun(?:deyiz)?|ne gunu)$|^bugunun tarihi(?: ne(?:dir)?)?$|^what(?:'s| is) (?:the |today's )date(?: today)?$|^what day is (?:it|today)(?: today)?$/.test(p))return {op:'systemInfo',command:'date'}
  if(/^(?:(?:bilgisayar|laptop)(?:im)?in )?(?:sarj|pil|batarya)(?:i?m)?(?:i|in)? (?:ne kadar|kac|yuzde kac|durumu(?: ne(?:dir)?)?|seviyesi(?: ne(?:dir)?)?)(?: kaldi)?$|^(?:how much battery(?: is left| do i have(?: left)?)?|(?:what(?:'s| is) (?:the |my )?)?battery (?:level|status|percentage))$/.test(p))return {op:'systemInfo',command:'battery'}
  const onPlayer=new RegExp('\\b'+player).test(p)?song(s,prior):undefined
  if(onPlayer)return onPlayer
  const elsewhere=(site:string)=>isPlayer(site)?undefined:site
  // Search on a site. The query is only ever a URL parameter.
  if((m=take(s,/^(.+?)(?:'?(?:[dt][ae]n?|un icinde)| uzerinde| sitesinde) (.+?)(?:'[yn]?[iu])? (ara|arat|bul|ac|oynat|cal)$/))
    ||(m=take(s,/^(?:search|look up)(?: on)? ([a-z]+) for (.+)$/))){
    const url=searchUrl(elsewhere(m[1])||'',clean(m[2])),verb=plain(m[3]||'ara')
    if(url&&(/ara/.test(verb)||/youtube/.test(plain(m[1]))))return {op:'webLink',url,label:clean(m[2]),app:siteOf(m[1])?.name}
  }
  if((m=take(s,/^(.+?)(?:'[yn]?[iu])? ([a-z]+)'?[dt][ae] (?:ara|arat)$/))||(m=take(s,/^(?:search(?: for)?|look up|find|play) (.+?) (?:on|in) ([a-z]+)$/))){
    const url=searchUrl(elsewhere(m[2])||'',clean(m[1]))
    if(url)return {op:'webLink',url,label:clean(m[1]),app:siteOf(m[2])?.name}
  }
  const heardSong=song(s,prior)
  if(heardSong)return heardSong
  // A quoted name or text may contain any word. Everything else may not.
  if(refused.test(plain(masked(s))))return
  const direct=system(s)
  if(direct)return direct

  if(/^(?:(?:bilgisayarin|windows'?un) )?(?:geri donusum|cop) kutusu(?:nu|na|nun icini)? (?:ac|goster|git|gir|bak)$|^(?:open|show)(?: me)? (?:the |my )?(?:recycle bin|trash)$/.test(plain(s)))return {op:'openBin'}

  // Text typed into a program window
  const words=(content:string)=>content&&(!composing.test(plain(content))||/^"/.test(content.trim()))?clean(content):undefined
  if(prior?.app&&['openApp','windowAction'].includes(prior.op)&&((m=take(s,/^(?:(?:icine|oraya|ona|buraya) )?(.+?) yaz$/))||(m=take(s,/^(?:type|write) (.+?)(?: (?:in|into) it)?$/)))){
    const content=words(m[1])
    return content?{op:'typeText',app:prior.app,content}:undefined
  }
  if((m=take(s,/^(not defteri|notepad|wordpad|word)(?:'?(?:[yn]?[ae])| uygulamasina| icine) (.+?) yaz$/))||(m=take(s,/^(.+?)(?:'[yn]?[ae]| uygulamasina| penceresine) (".+") yaz$/))){
    const content=words(m[2])
    if(!has(m[1],new RegExp('\\.'+text+'$')))return content?{op:'typeText',app:clean(m[1]),content}:undefined
  }
  if((m=take(s,/^(?:type|write) (.+?) (?:in|into|to|on) (?:the )?(.+?)$/))&&(known(clean(m[2]))||/^"/.test(m[1]))&&!has(m[2],extension)){
    const content=words(m[1])
    return content?{op:'typeText',app:clean(m[2]),content}:undefined
  }

  // Where the file or folder is
  let place:Place|undefined,toPlace:Place|undefined
  const lead=spot(s,tr=>new RegExp('^('+tr+')[\\s,]+(.+)$'))
  if(lead){place=lead.place;s=lead.m[2]}
  if(!lead||has(s,/(?:kopyala|tasi|gonder|at)$/)){
    const end=spot(s,(_,en)=>new RegExp('^(.+?) (on|in|from|to|into) (?:my |the )?'+en+'(?: folder)?$'))
    const middle=spot(s,tr=>new RegExp('^(.+) ('+tr+') ('+verbs+')$'))
    const after=spot(s,tr=>new RegExp('^(.+ (?:ac|olustur|yarat|yap|ekle)) ('+tr+')$'))
    if(end){
      s=end.m[1]
      if(/to/.test(plain(end.m[2]))&&has(s,/^(?:move|copy|save)\s/))toPlace=end.place;else place=end.place
    }else if(middle){
      s=middle.m[1]+' '+middle.m[3]
      if(/^(?:kopyala|tasi|gonder|at|al)$/.test(plain(middle.m[3])))toPlace=middle.place;else if(!lead)place=middle.place
    }else if(after){place=after.place;s=after.m[1]}
  }
  // After a place, "MERGEN" is the name of a folder and not a greeting.
  if(!place||!has(s,/^mergen\s/))s=tidy(s)
  let inside=''
  if((m=take(s,/^(.+?) klasoru(?:n(?:de|deki|e)|nun ici(?:ne|nde|ndeki)) (.+)$/))&&!ordinary.test(plain(m[1])))
    if(!has(m[2],/^(?:dosyalari|belgeleri|klasorleri|icerigi)|(?:kopyala|tasi)$/)){inside=file(m[1])+'/';s=m[2]}
  const here=at(place)
  const path=(name:string)=>inside+file(name)

  // Folders of the user, opened in Explorer
  const folder=spot(s,(tr,en)=>new RegExp('^(?:(?:open|show) (?:my |the )?'+en+'(?: folder)?|(?:'+tr.replace(/\(\?:\(\?:im\).*/,'').replace(/\(\?:m\|n\).*/,'')+")(?:im)?(?:(?:'?[iu]| klasoru(?:nu)?|n[iu]) )(?:ac|goster|getir))$"))
  if(folder&&!place&&!(folder.place==='music'&&!has(s,/klasor|folder|muzikler/)))return {op:'openFolder',path:'',...at(folder.place)}
  if((m=take(s,/^(.+?) klasorunu (?:ac|goster|getir)$/))||(m=take(s,/^(?:open|show) (?:the |my )?(.+?) folder$/)))
    if(!ordinary.test(plain(m[1])+' ')&&!has(m[1],/^(?:new|empty|blank|bos)$/))return {op:'openFolder',path:path(m[1]),...here}
  if(place&&!inside&&has(s,/^(?:ne(?:ler)? var|(?:show|list)(?: the)? files|what is|what's)$/))return {op:'listFolder',path:'',...here}

  // New files and folders
  const adjective='(?:(?:bir|1|yeni|bos|tane|adet|su) )*'
  const kind='(dosya|(?:metin|txt|yazi|bos) (?:dosyasi|belgesi)|klasor)'
  const making='(?:ac|olustur|hazirla|yarat|yap|ekle|kur)'
  const fresh=(folder:boolean,english:boolean):Step=>({op:folder?'createFolder':'createText',...here,unnamed:true,english,path:inside,...(!folder?{content:''}:{})})
  if((m=take(s,new RegExp('^'+adjective+kind+'(?:u|yi)? (?:'+making+')$')))){
    // "klasörü aç" points at an existing folder.
    if(!has(s,/(?:klasoru|dosyayi) ac$/)||has(s,/^(?:bir|yeni|1) /))return fresh(has(m[1],/klasor/),false)
  }
  // The verb may be missing: "şimdi boş bir klasör".
  if(!has(s,/[iu]$/)&&(m=take(s,new RegExp('^((?:(?:bir|1|yeni|bos|tane|adet) )+)'+kind+'$')))&&(has(m[1],/bos|yeni/)||ctx?.op?.startsWith('create')))return fresh(has(m[2],/klasor/),false)
  if((m=take(s,/^(?:make|create|open|add) (?:(?:a|an|new|empty|blank|text|another) )*(file|folder|document)$/))||(m=take(s,/^(?:(?:a|an|another) )?(?:(?:new|empty|blank|text) )+(file|folder)$/)))return fresh(has(m[1],/folder/),true)
  const create=(folder:boolean,name:string):Step=>folder?{op:'createFolder',path:path(name),...here}:
    {op:'createText',path:path(extension.test(file(name))?name:file(name)+'.txt'),content:'',...here}
  if((m=take(s,new RegExp('^(.+?) (?:adinda|adli|isminde|isimli|diye|adiyla|ismiyle) '+adjective+kind+'(?:u|yi)? '+making+'$')))
    ||(m=take(s,new RegExp('^'+adjective+'(?:adi|ismi) (.+?) olan '+adjective+kind+' '+making+'$'))))return create(has(m[2],/klasor/),m[1])
  if((m=take(s,new RegExp('^'+adjective+kind+' '+making+' (?:adi|ismi) (?:da |de )?(.+?)(?: olsun)?$'))))return create(has(m[1],/klasor/),m[2])
  if((m=take(s,/^(.+?) (?:yeni )?(?:bir )?klasor(?:u)? (?:ac|olustur|hazirla|kur|yarat|yap)$/))&&!ordinary.test(plain(m[1])+' '))return create(true,m[1])
  if((m=take(s,/^(?:create|make|add) (?:a |the )?(?:new |empty )*folder (?:(?:named|called) )?(.+)$/)))return create(true,m[1])
  if((m=take(s,/^(?:create|make|add) (?:a |an |the )?(?:new |empty )*(?:text )?(?:file|document) (?:(?:named|called) )(.+)$/)))return create(false,m[1])
  if((m=take(s,new RegExp('^(.+?\\.'+text+'"?)(?: (?:(?:adinda|adli|isminde) )?'+adjective+'(?:(?:metin )?dosya(?:si(?:ni)?)?)?)? ?(?:olustur|yarat|hazirla)$')))||(m=take(s,new RegExp('^create (.+?\\.'+text+'"?)$'))))return create(false,m[1])

  // Listing and reading
  if((m=take(s,/^(?:(.+?) klasorundeki )?(?:(?:tum|butun) )?(?:dosyalari|belgeleri|klasorleri|icerigi) (?:listele|goster|sirala)$/))
    ||(m=take(s,/^(?:show|list)(?: me)?(?: the| my| all)* files(?: (?:in|inside) (?:the )?(.+?)(?: folder)?)?$/)))
    return {op:'listFolder',path:path(m[1]||''),...here}
  const object="(?: (?:dosyasini|belgesini|dosyasi)|'?[yn]?[iu]+)?"
  if((m=take(s,new RegExp('^(.+?\\.'+text+'"?)'+object+' (?:ac|oku|goster|onizle)$')))||(m=take(s,new RegExp('^(?:read|preview|open|show)(?: me)?(?: the)?(?: file)? (.+\\.'+text+'"?)$'))))return {op:'readText',path:path(m[1]),...here}
  if((m=take(s,new RegExp('^(.+?\\.'+document+'"?)'+object+' (?:ac|goster|oynat|oku)$')))||(m=take(s,new RegExp('^(?:open|show|play)(?: the)?(?: file)? (.+\\.'+document+'"?)$'))))return {op:'openDocument',path:path(m[1]),...here}

  // Changing files
  if((m=take(s,new RegExp('^(.+?\\.'+text+"\"?)(?: dosyasin(?:a|in icine)|'?[yn]?[ae]) (.+?) (yaz|ekle)$")))){
    return {op:'editText',path:path(m[1]),content:clean(m[2]),append:/ekle/.test(plain(m[3])),...here}
  }
  if((m=take(s,new RegExp('^(write|append|add) (.+?) (?:to|into) (?:the )?(?:file )?(.+?\\.'+text+'"?)$'))))
    return {op:'editText',path:path(m[3]),content:clean(m[2]),append:!/write/.test(plain(m[1])),...here}
  const bin='(?:sil|kaldir|(?:geri donusum kutusuna|cop(?:e| kutusuna)) (?:gonder|tasi|at))'
  if((m=take(s,new RegExp('^(.+?\\.[a-z0-9]{1,5}"?)'+object+' '+bin+'$')))||(m=take(s,/^(?:recycle|delete|remove|trash)(?: the)?(?: file)? (.+\.[a-z0-9]{1,5}"?)$/)))
    return {op:'recycleDocument',path:path(m[1]),...here}
  if((m=take(s,/^(.+?\.[a-z0-9]{1,5}"?)(?: dosyasinin|'?n?[iu]n)? (?:adini|ismini) (.+?)(?: olarak)? (?:degistir|yap)$/))){
    const from=path(m[1])
    return {op:'moveDocument',path:from,to:renamed(from,file(m[2])),...here}
  }
  if((m=take(s,/^(.+?) klasorunun (?:adini|ismini) (.+?)(?: olarak)? (?:degistir|yap)$/)))return {op:'moveDocument',path:path(m[1]),to:inside+file(m[2]),folder:true,...here}
  const target=(from:string):Partial<Step>=>({to:from.split('/').pop()!,toPlace})
  if(toPlace&&((m=take(s,new RegExp('^(.+?\\.[a-z0-9]{1,5}"?)'+object+' (kopyala|tasi|gonder|at|al)$')))||(m=take(s,/^(move|copy)(?: the)?(?: file)? (.+\.[a-z0-9]{1,5}"?)$/)))){
    const english=/^(?:move|copy)$/.test(plain(m[1]))
    const from=path(english?m[2]:m[1])
    return {op:/kopyala|copy/.test(plain(english?m[1]:m[2]))?'copyDocument':'moveDocument',path:from,...target(from),...here}
  }
  if((m=take(s,/^(.+?\.[a-z0-9]{1,5}"?)(?: dosyasini|'?y?[iu])? (.+?)(?: olarak|'?y?[ae])? (?:yeniden )?(kopyala|tasi|adlandir|isimlendir)$/))){
    const from=path(m[1]),dest=file(m[2]),verb=plain(m[3])
    if(/adlandir|isimlendir/.test(verb))return {op:'moveDocument',path:from,to:renamed(from,dest),...here}
    const into=take(dest,/^(.+?) klasoru(?:ne?|nun icine?)?$/)
    return {op:verb==='kopyala'?'copyDocument':'moveDocument',path:from,to:into?file(into[1])+'/'+from.split('/').pop():dest,...here}
  }
  if((m=take(s,/^(move|copy|rename)(?: the)?(?: file)? (.+?\.[a-z0-9]{1,5}"?) (?:to|into) (?:the )?(.+?)( folder)?$/))){
    const verb=plain(m[1]),from=path(m[2]),dest=file(m[3])
    return {op:verb==='copy'?'copyDocument':'moveDocument',path:from,to:verb==='rename'?renamed(from,dest):m[4]?dest+'/'+from.split('/').pop():dest,...here}
  }
  // Without an extension the file is looked up by its name.
  if(toPlace&&(m=take(s,/^(.+?) (dosyasini|belgesini|klasorunu) (kopyala|tasi|gonder|at|al)$/))&&!ordinary.test(plain(m[1])+' ')){
    const folder=has(m[2],/klasor/),copy=has(m[3],/kopyala/)
    if(folder&&copy)return
    return {op:copy?'copyDocument':'moveDocument',path:path(m[1]),...target(path(m[1])),...(folder?{folder:true}:{}),...here}
  }
  if((m=take(s,new RegExp("^(.+?)(?: (?:adli|isimli))? (?:dosyasini|belgesini|pdf'?ini) (ac|goster|oku|"+bin+')$')))&&!ordinary.test(plain(m[1])+' ')&&!has(m[1],/^(?:bos|son|az once)/))
    return {op:has(m[2],/^(?:ac|goster|oku)$/)?'openDocument':'recycleDocument',path:path(m[1]),...here}
  if((m=take(s,new RegExp('^(.+?) klasorunu '+bin+'$')))&&!ordinary.test(plain(m[1])+' ')&&!has(m[1],/^(?:bos|son|az once)/))return {op:'recycleDocument',path:path(m[1]),folder:true,...here}

  if((m=take(s,/^(?:terminalde |run )?(hostname|whoami)(?: komutunu| command)?(?: calistir)?$/)))return {op:'terminalInfo',command:plain(m[1])}
  if(/^(?:bilgisayar(?:im)?in adini goster|show (?:my )?computer name)$/.test(p))return {op:'terminalInfo',command:'hostname'}
  if(/^(?:kullanici adimi goster|show (?:my )?username)$/.test(p))return {op:'terminalInfo',command:'whoami'}
  // "Masaüstündeki ödevi sil", "Yeni Klasör'ü sil": the search finds out
  // whether it is a file or a folder. Groups are left to the planner.
  if((place||inside||has(s,/klasor|dosya/))&&(m=take(s,new RegExp("^(.+?)(?: (?:adli|isimli|adindaki))?(?: (?:dosya|klasor|belge)(?:sini|yi|unu|u))?(?:'?[yn]?[iu]| [yn]?[iu])? "+bin+'$')))){
    const name=clean(m[1])
    if(!new RegExp('^(?:(?:bu|su|o|bos|son|tum|butun|bir) )*(?:dosya|klasor|belge)\\w*$|(?:'+made+'|tum|butun|hepsi|her ?sey|az once|son|uygulama|program|kisayol)(?: |$)|(?:lar|ler)(?:[iu]|ini)?$').test(plain(name)))return {op:'recycleDocument',path:path(name),any:true,...here}
  }
  if(place||inside)return

  // Web pages. An installed app of the same name is preferred.
  if((m=take(s,/^(.+?)(?:'?[yn]?[iu]| (?:web )?(?:sitesini|sayfasini|adresini))? (?:ac|git)$/))||(m=take(s,/^(?:open|go to|visit)(?: the)? (.+?)(?: (?:website|web ?site|site|page))?$/))){
    const link=webUrl(m[1])
    if(link)return {op:'webLink',url:link,label:link.replace(/^https:\/\/(?:www\.)?|\/$/g,'')}
    const site=siteOf(m[1])||siteOf(subject(m[1])||'')
    const explicit=has(s,/(?:sitesini|sayfasini|adresini) |(?:website|web ?site|site|page)$/)
    if(explicit&&!ordinary.test(plain(m[1])+' '))return {op:'webLink',url:site?.url||searchUrl('google',clean(m[1]))!,label:site?.name||clean(m[1]),...(site?{}:{app:'Google'})}
    if(site&&!has(s,/\b(?:uygulama|program|app\b)/))return {op:'openApp',app:site.name,url:site.url,exact:true}
  }

  let app='',close=false
  if((m=take(s,/^(.+?) (?:(?:yeniden|tekrar|geri) )?(ac|kapat|baslat|calistir|sonlandir)$/))){app=m[1];close=/kapat|sonlandir/.test(plain(m[2]))}
  else if((m=take(s,/^(open|launch|start|close|quit)(?: up)? (.+)$/))){app=m[2];close=/close|quit/.test(plain(m[1]))}
  if(!app)return
  const name=subject(app)
  const op=close?'closeApp':'openApp'
  if(!name)return ctx?.app?{op,app:ctx.app}:undefined
  if(/^(?:dosya gezgini|(?:file|windows) explorer|explorer)$/.test(plain(name)))return {op,app:'Dosya Gezgini'}
  if(ordinary.test(plain(name))||ordinary.test(plain(clean(app))))return
  if(name.length<=100&&!/[\\/:;"<>|?*]/.test(name)&&
     !has(name,/(?:^|\s)(?:klasor|dosya|folder|file|cunku|deyince|yerine|veya|or|sunu|bunu|onu|hepsini|komutunu|the following|again|all|tum|butun|ayarlarini|ayarlari|settings)(?:\s|$)/)&&
     !/\.(?:txt|md|jpg|png|docx|pdf|csv)$/iu.test(name))return {op,app:name}
}

const made='(?:olusturdugun(?:uz)?|actigin|yaptigin|kaydettigin|yazdigin|tasidigin|kopyaladigin|you (?:just )?(?:created|made|saved))'
// Short messages that only make sense after an earlier action of this chat.
function follow(s:string,ctx:Context):Step[]|undefined{
  const p=plain(tidy(s))
  if(ctx.offer){
    const reply=plain(s).replace(/[^\p{L}\s]/gu,' ').trim()
    if(/^(?:(?:evet|olur|tamam|aynen|elbette|tabii?(?: ki)?|onayliyorum|onayla|yap|sil|ac|kapat|bosalt|tasi|devam(?: et)?|hepsini|lutfen|hadi|yes|yeah|yep|ok(?:ay)?|sure|do it|go ahead|please)(?:\s+|$))+$/.test(reply))return ctx.offer
    if(/^(?:hayir|yok|istemiyorum|gerek yok|bosver|vazgec(?:tim)?|iptal(?: et)?|kalsin|yapma|silme|no|nope|cancel|never ?mind|don'?t)(?:\s.{0,30})?$/.test(reply))return []
  }
  const item=ctx.item
  const here=item&&{path:item.path,...(item.kind==='folder'?{folder:true}:{}),...(item.desktop?{desktop:true}:{}),...(item.place?{place:item.place}:{}),...(item.root!==undefined?{root:item.root}:{})}
  let m:string[]|null
  const app=/^(?:(?:onu|bunu|sunu|uygulamayi|programi|pencereyi|it|that|the app|this app|that app|the window) )?(?:da |de )?(?:(?:tekrar|yeniden|geri|again) )?(kapat|ac|baslat|close|open|quit|reopen|launch)(?: (?:it|that|this|the app|this app|that app|the window))?(?: (?:too|again|as well))?$/.exec(p)
  const shutting=!!app&&/kapat|close|quit/.test(app[1])
  // "Sildim. Geri Dönüşüm Kutusu'nda duruyor." -> "Aç."
  if(ctx.recent&&ctx.op==='recycleDocument'&&/^(?:ac|goster|orayi ac|open(?: it)?|show(?: me| it)?)$/.test(p))return [{op:'openBin'}]
  if(item&&here&&!shutting&&(!ctx.app||ctx.op!=='openApp'&&ctx.op!=='closeApp')){
    const file=item.kind==='file'
    if((app&&ctx.recent)||new RegExp('^(?:(?:bu|o|son|yeni|bos|az once (?:olusturdugun|actigin)|simdi olusturdugun|the|that) )*'+(file?'(?:dosyayi|belgeyi|file)':'(?:klasoru|folder)')+' (?:ac|goster)$').test(p)
      ||(file?/^open (?:the|that) (?:new )?file$/:/^open (?:the|that) (?:new )?folder$/).test(p))return [{op:!file?'openFolder':/\.(?:txt|md|csv)$/i.test(item.path)?'readText':'openDocument',...here}]
    if((m=take(tidy(s),/^(?:(?:onun|dosyanin|klasorun|its) )?(?:adini|ismini|name) (?:da |de )?(.+?)(?: olarak)? (?:degistir|yap|koy)$/))||(m=take(tidy(s),/^rename (?:it|the file|the folder|that) (?:to )?(.+)$/))||(m=take(tidy(s),/^(?:adi|ismi) (?:da |de )?(.+?) olsun$/)))
      return [{op:'moveDocument',...here,to:file?renamed(item.path,m[1].trim()):item.path.slice(0,item.path.lastIndexOf('/')+1)+clean(m[1])}]
    if(file&&(m=take(tidy(s),/^(?:icine|dosyaya|ona|dosyanin icine)(?: da| de)? (.+?) (?:yaz|ekle)$/)))return [{op:'editText',...here,content:clean(m[1]),append:true}]
  }
  const gone=new RegExp('^(?:(masa ?ustu)n(?:de|deki|e) )?((?:(?:az once|biraz once|demin|simdi|en son|son|'+made+'|bu|su|o|yeni|bos) )*)(?:(dosya|belge|klasor)(?:yi|u)|onu|bunu|sunu)(?: da| de)? (?:sil|kaldir|(?:geri donusum kutusuna|cop(?:e| kutusuna)) (?:gonder|tasi|at))$').exec(p)
    ||/^()()(?:delete|remove) (?:it|that|(?:the|that) (?:new )?(file|folder)(?: you (?:just )?(?:created|made))?)$/.exec(p)
  if(gone){
    const named=gone[3]&&(/klasor|folder/.test(gone[3])?ctx.dir:ctx.file)||item
    // "Yeni klasör" is also a name that Windows gives.
    const other=/\byeni /.test(gone[2])&&!new RegExp(made).test(gone[2])&&!/yeni|new/.test(plain(named?.path||''))
    if(!named||other||gone[1]&&!named.desktop)return []
    return [{op:'recycleDocument',path:named.path,...(named.kind==='folder'?{folder:true}:{}),...(named.desktop?{desktop:true}:{}),...(named.place?{place:named.place}:{}),...(named.root!==undefined?{root:named.root}:{})}]
  }
  // "Tekrar dene", "açılmadı", "hâlâ açık": repeat the last app action.
  if(ctx.recent&&ctx.app&&/^(?:(?:hadi |lutfen )?(?:(?:tekrar(?: ?dan)?|yeniden|bastan|(?:bir|bi) daha) )+(?:dene|yap)(?:yin|sene|r misin|meni istiyorum)?|(?:please )?try (?:it |that )?(?:again|once more)|hala (?:acik|calisiyor|acilmadi|kapanmadi|kapali)|acilmadi|kapanmadi|(?:it )?(?:didn't|did not) (?:open|close|work)|it(?:'s| is) still (?:open|running))$/.test(p)&&/^(?:openApp|closeApp)$/.test(ctx.op||''))
    return [{op:ctx.op!,app:ctx.app}]
  if(/^(?:hepsini|ikisini(?: de)?|ikisini|them(?: all)?) (?:kapat|ac)$|^(?:close|open) (?:them(?: all)?|both|all of them)$/.test(p)&&ctx.apps?.length)
    return ctx.apps.map(name=>({op:/kapat|close/.test(p)?'closeApp':'openApp',app:name}))
  if(app){
    if(!ctx.app||!ctx.recent&&!shutting&&/^(?:onu|bunu|sunu)/.test(p))return
    return [{op:shutting?'closeApp':'openApp',app:ctx.app}]
  }
  if(ctx.recent&&(ctx.op==='openApp'||ctx.op==='closeApp')){
    // An answer to "Şunlar var: …", or just the name after a failed try.
    if(ctx.failed&&ctx.suggest?.length){
      if(/^(?:evet|olur|ilki(?:ni)?|birincisi(?:ni)?|yes|yeah|sure|the first(?: one)?)$/.test(p)||/^(?:evet|yes)$/.test(plain(s).replace(/[^a-z]/g,'')))return [{op:ctx.op,app:ctx.suggest[0]}]
      if(/^(?:ikincisi(?:ni)?|the second(?: one)?)$/.test(p)&&ctx.suggest[1])return [{op:ctx.op,app:ctx.suggest[1]}]
      const pick=subject(tidy(s))
      const hit=pick&&ctx.suggest.filter(name=>plain(name)===plain(pick)||plain(name).split(' ').includes(plain(pick)))
      if(hit&&hit.length)return [{op:ctx.op,app:hit[0]}]
    }
    if(ctx.failed&&(m=take(tidy(s),/^([^ ]+(?: [^ ]+)?)'[yn]?[iu]$/)))return [{op:ctx.op,app:m[1]}]
    if((m=take(tidy(s),/^(.+?) (?:uygulama(?:si|sini)?|program(?:i|ini)?|app|application)(?: (?:da|de))?$/))&&!ordinary.test(plain(m[1])+' ')&&m[1].split(' ').length<4&&!refused.test(p)&&!imperative.test(p))return [{op:ctx.op,app:clean(m[1])}]
  }
}

/** "Hayır, kapattın, çalıştı": the user saw that a step reported as failed did work. */
function settled(prompt:string,ctx:Context):Reading['settled']{
  if(!ctx.recent||!ctx.failed||ctx.op!=='openApp'&&ctx.op!=='closeApp')return
  const p=plain(prompt).trim().replace(/[\s.!…]+$/,'')
  if(p.length>70||p.endsWith('?')||/ m[iu]$|\b(?:kapatma|kapanma|acma|acilma|olma|calisma|yapma|basarama)(?!n\b)\w*|\b(?:degil|hala|ama|fakat|yanlis|neden|niye|nasil|not|still|but|wrong|why)\b|n't\b/.test(p))return
  if(new RegExp('\\b(?:'+verbs+')$').test(plain(tidy(prompt))))return
  const close=ctx.op==='closeApp'
  const seen=close?/\b(?:kapattin|kapatmissin|kapandi|kapanmis|kapali|(?:it|you|is|was|has)(?:'s)? closed(?: it)?)\b/:/\b(?:actin|acmissin|acildi|acilmis|acik|(?:it|you|is|was|has)(?:'s)? (?:opened|open)(?: it)?)\b/
  if(seen.test(p)||/\b(?:calisti|oldu|olmus|halloldu|basardin|yaptin|ise yaradi|it (?:did )?work(?:ed)?|you did it)\b/.test(p))return close?'close':'open'
}

const past='(?:olusturdu|acti|kapatti|kaydetti|koydu|yazdi|tasidi|kopyaladi|atti|yapti|sildi|indirdi|cekti|aldi|baslatti)n(?:[iu]z)?'
/** A question about what MERGEN did in this chat, never about the world. */
export function aboutActions(prompt:string,ctx?:Context):Reading['recall']{
  const p=plain(prompt).trim().replace(/[\s.!?…]+$/,'').replace(/^(?:peki|tamam|ee|iyi de|so|and|ok)[,\s]+/,'')
  if(p.length>120)return
  if(new RegExp('^(?:.{0,60} )?(?:nereye|nerede|hangi (?:klasore|klasorde|konuma|yere)) '+past+'(?: .{0,12})?$').test(p)||/^where (?:did|have) you (?:just )?(?:create|save|put|move|copy|write|make|place|store)\w*(?: .{0,40})?$/.test(p))return 'where'
  if(ctx?.item&&(/^(?:(?:bu|o|bos|yeni|son) )*(?:dosya|klasor|belge|ekran goruntusu)(?:n?in yeri)? (?:nerede|nereye gitti|hangi klasorde)$|^(?:nerede|konumu ne(?:resi)?|yeri neresi)$/.test(p)||/^where is (?:it|the (?:new )?(?:file|folder|screenshot))$/.test(p)))return 'where'
  if(new RegExp('^(?:(?:az once|simdi|en son|son olarak) )?(?:ne|neyi|neleri|hangi (?:uygulamayi|dosyayi|klasoru)) '+past+'$').test(p)||/^what did you (?:just )?(?:do|open|close|create|change|delete|move)$/.test(p))return ctx?.op||!/^ne yaptin/.test(p)?'what':undefined
  if(new RegExp('^.{0,60}\\b'+past+' ?m[iu]$').test(p)||/^(?:did|have) you (?:just )?(?:open|close|create|save|delete|move|launch|start)\w*(?: .{0,60})?$/.test(p))return 'did'
  if(ctx?.recent&&/^(?:oldu mu|bitti mi|tamam mi|yaptin mi|is it done|done)$/.test(p))return 'did'
}

const undoing=/^(?:(?:bunu|onu|bu|o|en son|son(?:uncu)?|yaptigin) )*(?:(?:islemi?|yaptigini|yaptiklarini|degisikligi|hareketi|adimi|islemleri) )?geri al$|^(?:(?:az once|demin|son|en son) )?(?:(?:sildigin(?:i)?|bu|o) )?(?:dosyayi |klasoru |onu |bunu )?(?:geri getir|kurtar|geri yukle)$|^sildig\w+(?: \w+)? geri (?:getir|al|yukle)$|^restore (?:it|that|the (?:file|folder))$|^undo(?: (?:that|it|this|the last (?:action|one|step|change)))?$|^eski haline (?:getir|dondur|al)$/
const power=/^(?:(?:bu )?bilgisayari?(?:mi)?|pc'? ?(?:y?i)?|laptop(?:u|umu)?|sistemi|windows'? ?u)(?: tamamen| artik)? (?:(kapat)|((?:yeniden|tekrar|bastan) baslat|restart (?:at|et))|(uyut|uyku(?:ya| moduna)? (?:al|gecir|sok)))$|^(?:(shut ?down|turn off|power off)|(restart|reboot)|(sleep|suspend))(?: the| my)?(?: (?:computer|pc|laptop|windows|system))$/
const unpower=/^(?:(?:bilgisayari? )?kapatma(?:yi|yi iptal et)?|(?:kapanmayi|kapatmayi|yeniden baslatmayi) (?:iptal et|durdur)|iptal(?: et)?|dur|yapma|vazgec(?:tim)?|cancel(?: it|(?: the)? (?:shut ?down|restart))?)$/

/** Read one message. Undefined means it is not about the computer. */
export function read(prompt:string,ctx:Context={}):Reading|undefined{
  if(prompt.length>1500||/[\r\n]/.test(prompt))return
  const normalized=prompt.normalize('NFC').trim().replace(/[“”„]/g,'"').replace(/[’‘]/g,"'").replace(/\s+i[çc]indekiler(?:le|iyle)(?: (?:birlikte|beraber))?(?=\s)/iu,'')
  if(has(normalized,/^(?:bana )?(?:acikla|anlat|ornek|how (?:can|do)|do not|don't|sakin|asla)\s/))return
  const recall=aboutActions(normalized,ctx)
  if(recall)return {recall}
  const chunks=normalized.split('"')
  if(chunks.length%2===0 || (chunks.length===3&&!chunks[0]&&!chunks[2]))return
  const whole=tidy(normalized)
  if(undoing.test(plain(whole)))return {undo:true}
  const off=power.exec(plain(whole))
  if(/^(?:geri donusum|cop) kutusunu (?:bosalt|temizle)$|^empty (?:the |my )?(?:recycle bin|trash)$/.test(plain(whole)))return {offer:[{op:'emptyBin'}]}
  if(off)return {steps:[{op:'power',command:off[1]||off[4]?'shutdown':off[2]||off[5]?'restart':'sleep'}]}
  if(ctx.op==='power'&&ctx.recent&&unpower.test(plain(normalized).replace(/[.!]+$/,'')))return {steps:[{op:'power',command:'cancel'}]}
  // Text in a terminal could run as a command. Say so without opening one.
  const w=plain(whole)
  if((/^.*\b(?:wez ?ter\w*|termin[ae]l\w*|konsol\w*|cmd|powershell|komut (?:istemi|satiri)\w*)'?(?:[yn]?[ae])(?: icine)? .*\byaz$/.test(w)||/^(?:type|write|enter) .+ (?:in|into|to) (?:the |my )?(?:\w+ )?(?:wezterm|terminal|console|cmd|powershell|command prompt)$/.test(w))&&!refused.test(plain(masked(whole)))&&!/\b(?:kod|script|betik|program)\w* yaz$|^write .*\b(?:code|script|program)\b/.test(w))return {reason:'console'}
  const seen=settled(normalized,ctx)
  if(seen)return {settled:seen}
  // "Close", "uygulamayı da kapat", "evet": the previous action gives the name.
  const reference=follow(normalized,ctx)
  if(reference)return reference.length?{steps:reference}:{reason:ctx.offer?'no':'item'}
  if(/^(?:(?:(?:bu|o) )?(?:uygulamayi|programi|pencereyi|onu|bunu|sunu) )?(?:da |de )?kapat$|^close(?: (?:it|the app|this app|the window))?$/.test(plain(whole)))return {reason:'close'}
  if(/^(?:uygulamayi|programi) (?:da )?ac$|^open(?: the app)?$/.test(plain(whole)))return {reason:'open'}

  const parts:string[]=['']
  chunks.forEach((segment,i)=>{
    if(i%2){parts[parts.length-1]+='"'+segment+'"';return}
    let text='',from=0
    for(const m of plain(segment).matchAll(joined)){text+=segment.slice(from,m.index)+m[1]+' ve ';from=m.index+m[0].length}
    text+=segment.slice(from)
    text=swap(text,/\b(bir|bos|yeni)\s*,\s+/,m=>m[1]+' ')
    const bits:string[]=[]
    from=0
    for(const m of plain(text).matchAll(/\s*(?:,\s*(?:ardindan |sonra |then |ve |and )?|;|\s+(?:ve sonra|ve ardindan|ve|sonra|ardindan|and then|and|then)\s+)\s*/g)){bits.push(text.slice(from,m.index));from=m.index+m[0].length}
    bits.push(text.slice(from))
    parts[parts.length-1]+=bits.shift()
    parts.push(...bits)
  })
  for(let i=parts.length-1;i>=0;i--)if(parts.length>1&&chatter.test(plain(parts[i]).trim().replace(/[.!?…]+$/,'')))parts.splice(i,1)
  const steps:(Step|undefined)[]=[]
  // "bir klasör ve bir dosya oluştur": the last verb governs both.
  const making=parts.length>1&&has(tidy(parts.at(-1)!),/ (?:olustur|yarat|ac|yap)$/)?{...ctx,op:'create'}:ctx
  parts.forEach((part,i)=>steps.push(parseClause(part,making,steps[i-1])))
  // Text to write may itself contain "ve" or a comma.
  if(parts.length>1&&steps.slice(0,-1).every(s=>!s)){
    const one=parseClause(normalized,ctx)
    if(one&&(one.op==='typeText'||one.op==='editText'||one.op==='webLink'&&one.label))return {steps:[one]}
  }
  // Never run a request for later right now.
  if(steps.some(step=>step&&(step.app!==undefined||['volume','media','lockScreen','screenshot','windowAction'].includes(step.op))&&!['webLink','typeText'].includes(step.op))&&later.test(plain(masked(normalized))))return {reason:'later'}
  if(parts.length>6)return steps.some(Boolean)?{reason:'unclear'}:undefined
  // A single verb can govern a list of application names. Never infer a
  // second file action or interpret an arbitrary trailing clause as one.
  if(parts.length>1&&parts.every(s=>/^[\p{L}\p{M}\p{N} .+'"#()_-]+$/u.test(s))){
    const last=tidy(parts.at(-1)!)
    const end=take(last,/ (ac|baslat|kapat)$/)
    const start=take(tidy(parts[0]),/^(open|launch|close|quit) /)
    const suffixed=(p:string)=>/'(?:n|y)?[iu]$/.test(plain(p.trim()))
    if(end&&steps.at(-1)?.app&&steps.slice(0,-1).every(s=>!s)
      &&(parts.slice(0,-1).every(suffixed)||suffixed(last.slice(0,-end[0].length))&&parts.slice(0,-1).every(p=>/^[\p{Lu}\p{N}]/u.test(p.trim())&&p.trim().split(/\s+/).length<4&&!refused.test(plain(p))&&!new RegExp('\\b(?:'+verbs+')$').test(plain(tidy(p))))))
      for(let i=0;i<steps.length-1;i++)steps[i]=parseClause(parts[i]+' '+end[1],ctx)
    if(start&&steps[0]?.app&&steps.slice(1).every(s=>!s)
      &&parts.slice(1).every(p=>p.trim().split(/\s+/).length<=3&&!/\b(?:do|don't|not|then|delete|remove|run|write|read|create|move|copy|tell|please|explain|show|ignore|stop|never)\b/iu.test(p)))
      for(let i=1;i<steps.length;i++)steps[i]=parseClause(start[1]+' '+parts[i],ctx)
  }
  // A location continues across related clauses of this message. "İçine ... yaz"
  // is combined with the preceding create into one write, without ever creating
  // a vacant intermediate file.
  for(let i=1;i<parts.length;i++){
    const prior=steps[i-1],step=steps[i]
    if(!prior||prior.path===undefined)continue
    const s=tidy(parts[i])
    const inside=take(s,/^(?:icine|dosyaya|icerisine|ona) (.+?) (?:yaz|ekle)$/)||take(s,/^(?:write|type|put) (.+?)(?: (?:in|into|inside) it)?$/)
    const name=take(s,/^(?:adi|ismi|adini|ismini)(?: da| de)? (.+?)(?: olsun| koy| yap| ver| olarak ayarla)$/)||take(s,/^(?:name|call) it (.+)$/)
    if(!step&&inside&&prior.op==='createText'){
      prior.content=clean(inside[1])
      steps.splice(i,1);parts.splice(i,1);i--
    }else if(!step&&name&&prior.unnamed){
      const base=prior.path+file(name[1])
      prior.path=prior.op==='createText'&&!extension.test(base)?base+'.txt':base
      delete prior.unnamed;delete prior.english
      steps.splice(i,1);parts.splice(i,1);i--
    }else if(step?.path!==undefined&&!step.desktop&&!step.place){
      if(prior.desktop)step.desktop=true
      if(prior.place)step.place=prior.place
    }
  }
  if(steps.some(x=>x?.op==='windowAction'&&x.app==='')){
    if(!ctx.app)return {reason:'close'}
    for(const step of steps)if(step?.app==='')step.app=ctx.app
  }
  if(steps.some(x=>!x)){
    if(parts.length===1&&has(whole,/^(?:not defteri|notepad|word)(?:'?[yn]?[ae]| icine) .+ yaz$/))return {reason:'words'}
    if(steps.some(Boolean)||has(normalized,/^(?:terminalde |run .+ command|(?:masa ?ustunde|masa ?ustune) .+(?:olustur|ac|tasi|sil)$)/))return {reason:'unclear'}
    return
  }
  // The search opens Spotify by itself.
  const run=(steps as Step[]).filter((x,i)=>!(x.op==='openApp'&&isPlayer(x.app)&&steps[i+1]?.op==='musicSearch'))
  return run.length?{steps:run}:undefined
}

/** Steps to run. An empty list means an action that must not run as written. */
export function plan(prompt:string,ctx?:Context):Step[]|undefined{
  const reading=read(prompt,ctx)
  return reading&&!reading.undo&&!reading.recall&&!reading.settled?reading.steps||[]:undefined
}

const nouns=/\b(?:uygulama(?!li)|program(?!la|ci|m)|klasor|dosya|masa ?ustu|pencere|bilgisayar|ekran goruntusu|tarayici|not defteri|ses seviyesi|parlakli[kg]|bluetooth|wi-?fi|ayarlari|ekrani|gorev cubugu|cop kutusu|geri donusum|folder|file|desktop|window(?!s)|apps?\b|application|notepad|volume|brightness|browser|computer)/
const imperative=new RegExp('\\b(?:'+verbs+'|temizle|tikla|bas|kaldir|yukle|indir)$|^(?:open|close|launch|start|quit|create|make|delete|remove|move|copy|rename|turn|set|minimi[sz]e|maximi[sz]e|show|list|install|uninstall|empty)\\b')
/** Looks like a computer action. If nothing could run, the chat model must not
 *  answer it, because a small model claims the work was done. */
export function looksLikeAction(prompt:string,ctx:Context={}){
  if(prompt.length>200||/[\r\n`<>=]/.test(prompt))return false
  const p=plain(tidy(prompt.normalize('NFC')))
  const words=p.split(/\s+/)
  if(words.length>14||refused.test(p)||/\b(?:nedir|misin|musun|yapilir|acilir|kapanir|what|which|who|when|where|kim|ne)$|^(?:what|which|who|when|where|is|are|does|do)\b/.test(p))return false
  // "şimdi boş bir …" after creating something: a half-heard request.
  if(ctx.recent&&ctx.op&&words.length<=6&&/\b(?:bos|yeni) bir\b|^(?:an? )?(?:new|empty) /.test(p)&&!/\b(?:sohbet|konu|fikir|soru|oneri|chat|topic|idea)/.test(p))return true
  if(!nouns.test(p)||!imperative.test(p)||/\b(?:bu|su) (?:konu|metin|metn|cevab|kod|yazi)/.test(p))return false
  // "Programlama dillerini listele" asks for knowledge, not for a file list.
  if(/\b(?:goster|listele|getir|oku|ara|al|cek)$|^(?:show|list|set|move)\b/.test(p)&&!/\b(?:klasor|dosya|masa ?ustu|pencere|ekran|ayarlari|ses|folder|file|desktop|volume|brightness)/.test(p))return false
  // Writing an app or a workout program is a job for the chat model.
  if(/\b(?:yap|yaz|olustur|hazirla|kur|yarat|ekle)$|^(?:create|make|write)\b/.test(p)&&!/\b(?:klasor|dosya|folder|file)/.test(p))return false
  return true
}

// Verbs that nearly always mean this computer, and ones that need a thing of
// it next to them, since "yaz" and "hazırla" are mostly for the chat.
const strong=/\b(?:ac|kapat|sil|kaldir|tasi|kopyala|baslat|calistir|kucult|buyut|kilitle|kis|sustur|duraklat|oynat|cal|bosalt|temizle|adlandir|yedekle|gir|uyut)(?:y?[iu]p|[iu]?r(?: ?m[iu]s\w*)?|[ae]r|y?[iu]n|y?[iu]n[iu]z|s[ae]n[ae]|m[ae]n\w*|m[ae]k|m[ae]m \w+|y?[ae]bilir\w*|y?[iu]ver\w*|s[iu]n|y?[ae]l[iu]m|[iu]yor\w*)?\b|\b(?:open|close|delete|remove|move|copy|rename|launch|start|quit|mute|lock|shut|restart|empty|clean|play|pause|skip|minimi[sz]e|maximi[sz]e)\b/
const weak=/\b(?:yaz|yap|hazirla|olustur|yarat|kur|koy|ekle|kaydet|at|al|gec|goster|listele|getir|bul|ara|ver|degistir|duzenle|topla|ayarla|dusur|azalt|artir|yukselt|indir|cek|don|git|lazim|istiyorum|isterim|olsun|gonder|birak|bak|oku|create|make|save|put|show|list|set|turn|take|write|find|need|want|go|switch|read)\w*/
const things=/\b(?:uygulama|program|klasor|dosya|belge|masa ?ustu|pencere|bilgisayar|laptop|pc|ekran|tarayici|not defteri|terminal|konsol|console|ses\b|sesi|sesin|muzi|sarki|parlakli|bluetooth|wi-?fi|karanlik|koyu mod|acik mod|tema|gorev cubugu|cop|geri donusum|indirilen|indirdig|resimler|videolar|hesap makinesi|chrome|edge|firefox|youtube|google|spotify|steam|discord|netflix|whatsapp|word|excel|powerpoint|vs ?code|paint|site|folder|file|desktop|window|apps?\b|notepad|calculator|volume|sound|brightness|browser|computer|screenshot|dark mode|downloads|documents|recycle bin)|\.[a-z0-9]{2,4}\b/
const asking=/\b(?:nedir|ne demek|kimdir|kim|nerede yasiyor|kac yasinda|neler oldu|what is|what are|who|when|where is|which)\b/
/** Worth a look by the local planner. It costs a second and may still decide
 *  that the message belongs to the chat, so this is meant to be generous. */
export function mayAct(prompt:string,ctx:Context={}){
  const p=plain(prompt.normalize('NFC')).trim()
  const words=p.split(/\s+/).length
  if(p.length>400||/[\r\n`<>{}]/.test(prompt)||refused.test(p)&&!/\bhangi\b/.test(p))return false
  if(/\b(?:hafiza|hatirla|unut|sohbet|konusma|mesaj|cevab|yanit|remember|forget|memory|chat)\w*/.test(p)&&!things.test(p))return false
  const files=/\b(?:klasor|dosya|masa ?ustu|indirilen|belgeler|folder|file|desktop|downloads)/.test(p)
  if(asking.test(p)&&!files)return false
  if(ctx.recent&&words<=8&&(strong.test(p)||weak.test(p)))return true
  if(strong.test(p))return words<=25
  return things.test(p)&&(weak.test(p)||files&&/\b(?:ne|neler|hangi|what|which)\b/.test(p))&&words<=30
}

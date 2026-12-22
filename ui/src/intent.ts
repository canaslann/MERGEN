// Only the current user message is eligible. No model, web, or document output
// can add steps. Parse the whole request before starting any operation.
export type Step={op:string,app?:string,command?:string,path?:string,to?:string,content?:string,desktop?:boolean,append?:boolean,unnamed?:boolean,english?:boolean}
const plain=(s:string)=>s.replace(/İ/g,'i').toLowerCase().replace(/ı/g,'i').normalize('NFD').replace(/\p{M}/gu,'')
// Everyday sentences share the "X aç" and "start X" shape with app launches.
const ordinary=/^(?:bu|su|bir|baska|yeni|this|that|these|a|an|with|by|from|over|up|new)\s|^\w{4,}ing\s|^(?:chat|conversation|source)$|\b(?:konu(?:yu|sunu)?|sohbet(?:i|ini)?|isik(?:lar)?|isigi?|klasor(?:u|unu)?|dosya(?:yi|sini)?|sekme(?:yi|sini)?|pencere(?:yi)?|proje(?:yi|sini)?|soru(?:yu)?|kapi(?:yi)?|televizyon(?:u)?|klima(?:yi)?|projects|questions?|topic|lights?|door)\b/
const later=/\b(?:yarin|tomorrow|tonight)\b|\bsaat \d|\b\d+ (?:dakika|saat|minutes?|hours?)\b|\b\d{1,2}[:.]\d\d\b/
const clean=(s:string)=>s.trim().replace(/^[“"‘]|[”"’]$/gu,'').trim()
const file=(s:string)=>clean(s).replace(/\\/g,'/')
function renamed(source:string,requested:string){
  const parent=source.slice(0,source.lastIndexOf('/')+1)
  const ext=source.slice(source.lastIndexOf('.'))
  const path=requested.includes('/')?requested:parent+requested
  return requested.split('/').pop()!.includes('.')?path:path+ext
}

function parseClause(raw:string):Step|undefined{
  let s=raw.trim().replace(/^(?:(?:hey\s+)?mergen[,\s]+|lütfen\s+|please\s+|önce\s+|sonra\s+|ardından\s+|bana\s+|benim için\s+|can you\s+|could you\s+)+/iu,'')
    .replace(/[,!.?]+$/u,'').replace(/\s+(?:lütfen|please)$/iu,'')
    .replace(/(aç|kapat|oluştur|başlat|çalıştır|göster|yaz|ekle|sil|kopyala|taşı|listele|oku)(?:manı|meni)\s+(?:istiyorum|rica ediyorum)$/iu,'$1')
    .replace(/(aç|kapat|oluştur|başlat|çalıştır|göster|yaz|ekle|sil|kopyala|taşı|listele|oku)(?:y?[ae]bilir|ar|er|ır|ir|ur|ür|r)\s+m[ıiuü]s[ıiuü]n(?:[ıiuü]z)?$/iu,'$1')
    .replace(/(?:ar|er|ır|ir|ur|ür)\s+m[ıiuü]s[ıiuü]n(?:[ıiuü]z)?$/iu,'')
    .replace(/(aç|kapat|oluştur|başlat|çalıştır|göster|yaz|ekle|sil|kopyala|taşı|listele|oku)(?:abilir|ebilir|yabilir|yebilir)$/iu,'$1')
    .replace(/^(?:bir\s+)?(?:tane\s+)?(?=not defteri)/iu,'')
  if (!s || /(?:^|\s)(?:not now|don't|do not|don't ever|sakın|asla|nasıl|neden|örneğin|diyelim|eğer|if|how to|explain|pretend|imagine|instead of|hariç|değil)(?:\s|$)/iu.test(s))return
  s=s.replace(/\s(aç|kapat|başlat)(?:sana|ın[ıi]z|[ıi]n)$/iu,' $1')
  s=s.replace(/^masa ?[uü]st[uü](?:n[dD]e(?:ki)?|ne|mde(?:ki)?|me|mda)?(?=\s)/iu,'Masaüstünde')
    .replace(/^(.+?)\s+masa ?[uü]st[uü](?:nde|ne|mde|me)\s+(aç|oluştur|yarat|yap)$/iu,'Masaüstünde $1 $2')
    .replace(/\b(?:olustur|oluştur)$/iu,'oluştur').replace(/\s+ac$/iu,' aç')
  s=s.replace(/^(?:bilgisayarımda|bilgisayarda|bilgisayarımdaki|şimdi|hadi|benim için)\s+/iu,'')
  const desktop=/^(?:masaüstü(?:nde|ne|ndeki|mda|mde|me|mdeki)?|masa üstü(?:nde|ne|ndeki|mda|mde|me|mdeki)?|on (?:my |the )?desktop)[,\s]+|\s+on (?:my |the )?desktop$/iu.test(s)
  s=s.replace(/^(?:masaüstü(?:nde|ne|ndeki|mda|mde|me|mdeki)?|masa üstü(?:nde|ne|ndeki|mda|mde|me|mdeki)?|on (?:my |the )?desktop)[,\s]+|\s+on (?:my |the )?desktop$/giu,'').trim()
  s=s.replace(/^(?:bana|benim için|lütfen)\s+/iu,'').replace(/\s+klasor(u)?\s+/iu,(_,u)=>u?' klasörü ':' klasör ')
  let m:RegExpMatchArray|null
  // "Boş dosya aç" means create an empty file, not launch an app.
  const empty=s.match(/^(?:(?:bir|1|yeni|boş|bos|tane|adet)\s+)*(dosya|(?:metin|txt|yazı) (?:dosyası|belgesi)|klasör|klasor)\s+(?:aç|oluştur|yarat|yap|ekle)$/iu)
  const blank=s.match(/^(?:make|create|open) (?:(?:a|an|new|empty|blank|text) )*(file|folder)$/iu)
  if(empty||blank){
    const folder=/^(?:klasör|klasor|folder)$/iu.test((empty||blank)![1])
    return {op:folder?'createFolder':'createText',desktop,unnamed:true,english:!!blank,path:'',...(!folder?{content:''}:{})}
  }
  if((m=s.match(/^(.+?)\s+(?:adında|adlı|isminde|isimli|diye)\s+(?:(?:bir|boş|yeni)\s+)*(?:(?:metin|txt) (?:dosyası|belgesi)|dosya|klasör)\s+(?:aç|oluştur|yarat|yap)$/iu))){
    const path=file(m[1])
    if(/\s+klasör\s+/iu.test(s))return {op:'createFolder',desktop,path}
    return {op:'createText',desktop,path:/\.[^/]+$/u.test(path)?path:path+'.txt',content:''}
  }
  if((m=s.match(/^(.+?\.(?:txt|md|csv)"?)\s+(?:dosyasını\s+)?aç$/iu)))return {op:'readText',path:file(m[1]),desktop}
  if((m=s.match(/^(.+?\.(?:txt|md|csv)"?)\s+(?:dosyasını\s+)?oluştur$/iu)))return {op:'createText',path:file(m[1]),content:'',desktop}
  if((m=s.match(/^(.+?)\s+(?:(?:adında|isminde|adlı|isimli|diye)\s+)?(?:yeni\s+)?(?:bir\s+)?klasör(?:ü)?\s+(?:oluştur|aç|kur|yarat)$/iu))
    ||(m=s.match(/^(?:create|make)\s+(?:a |the )?(?:new )?folder\s+(?:(?:named|called)\s+)?(.+)$/iu))){
    return {op:'createFolder',path:file(m[1]),desktop}
  }
  if((m=s.match(/^(?:(.+?)\s+klasöründeki\s+)?(?:dosyaları|belgeleri|klasörleri|içeriği)\s+(?:listele|göster)$/iu))
    ||(m=s.match(/^(?:show|list)\s+(?:the )?files(?: in (.+))?$/iu)))
    return {op:'listFolder',path:file(m[1]||''),desktop}
  if((m=s.match(/^(.+?)\s+(?:adında|adlı|isminde|isimli)\s+(?:bir\s+)?metin dosyası oluştur$/iu))){
    const path=file(m[1])
    return {op:'createText',path:/\.[^/]+$/u.test(path)?path:path+'.txt',content:'',desktop}
  }
  if((m=s.match(/^(.+?\.(?:txt|md|csv)"?)\s+(?:(?:adında|adlı|isminde)\s+)?(?:bir\s+)?(?:(?:metin\s+)?dosyası\s+)?oluştur$/iu))
    ||(m=s.match(/^create (?:a )?(?:text )?file (?:named |called )?(.+?\.(?:txt|md|csv)"?)$/iu)))
    return {op:'createText',path:file(m[1]),content:'',desktop}
  if((m=s.match(/^(.+?\.(?:txt|md|csv)"?)(?:\s+dosyasına|['’](?:ya|ye|a|e))\s+(.+?)\s+(yaz|ekle)$/iu))){
    return {op:'editText',path:file(m[1]),content:clean(m[2]),append:/ekle/iu.test(m[3]),desktop}
  }
  if((m=s.match(/^(write|append)\s+(.+?)\s+(?:to|into)\s+(.+?\.(?:txt|md|csv)"?)$/iu)))
    return {op:'editText',path:file(m[3]),content:clean(m[2]),append:/append/iu.test(m[1]),desktop}
  if((m=s.match(/^(.+?\.[a-z0-9]+"?)(?:\s+dosyasını|['’](?:y?[ıiuü]))?\s+(oku|göster|önizle|geri dönüşüm kutusuna (?:gönder|taşı|at)|sil)$/iu)))
    return {op:/^(oku|göster|önizle)$/iu.test(m[2])?'readText':'recycleDocument',path:file(m[1]),desktop}
  if((m=s.match(/^(read|preview|recycle|delete)\s+(?:the file )?(.+\.[a-z0-9]+"?)$/iu)))
    return {op:/read|preview/iu.test(m[1])?'readText':'recycleDocument',path:file(m[2]),desktop}
  if((m=s.match(/^(.+?\.[a-z0-9]+"?)(?:\s+dosyasının|['’]n?[ıiuü]n)?\s+(?:adını|ismini)\s+(.+?)(?: olarak)?\s+(?:değiştir|yap)$/iu))){
    const path=file(m[1])
    return {op:'moveDocument',path,to:renamed(path,file(m[2])),desktop}
  }
  if((m=s.match(/^(.+?\.[a-z0-9]+"?)(?:\s+dosyasını|['’]y?[ıiuü])?\s+(.+?)(?:\s+olarak|['’]y?[ae])?\s+(?:yeniden )?(kopyala|taşı|adlandır|isimlendir)$/iu))){
    const src=file(m[1]),dest=file(m[2])
    if(/adlandır|isimlendir/iu.test(m[3]))return {op:'moveDocument',path:src,to:renamed(src,dest),desktop}
    return {op:/kopyala/iu.test(m[3])?'copyDocument':'moveDocument',path:src,
      to:/ klasörüne$/iu.test(dest)?dest.replace(/ klasörüne$/iu,'')+'/'+src.split('/').pop():dest,desktop}
  }
  if((m=s.match(/^(move|copy|rename)\s+(.+?\.[a-z0-9]+"?)\s+to\s+(.+)$/iu)))
    return {op:/copy/iu.test(m[1])?'copyDocument':'moveDocument',path:file(m[2]),to:/rename/iu.test(m[1])?renamed(file(m[2]),file(m[3])):file(m[3]),desktop}
  if((m=s.match(/^(?:terminalde |run )?(hostname|whoami)(?: komutunu)?(?: çalıştır)?$/iu)))
    return {op:'terminalInfo',command:m[1].toLowerCase()}
  if(/^(?:bilgisayar(?:ım)?ın adını göster|show (?:my )?computer name)$/iu.test(s))return {op:'terminalInfo',command:'hostname'}
  if(/^(?:kullanıcı adımı göster|show (?:my )?username)$/iu.test(s))return {op:'terminalInfo',command:'whoami'}
  let app='',close=false
  if((m=s.match(/^(.+?)\s+(aç|kapat|başlat|çalıştır)$/iu))){
    app=m[1].replace(/\s+(?:uygulamasını|programını|penceresini|tarayıcısını)$/iu,'')
      .replace(/(?:['’]\s*|\s+)(?:n|y)?[ıiİuü]$/iu,'')
    close=/kapat/iu.test(m[2])
  }else if((m=s.match(/^(open|launch|start|close|quit)\s+(.+)$/iu))){
    app=m[2];close=/close|quit/iu.test(m[1])
  }
  app=clean(app).replace(/\.exe$/iu,'').replace(/^the\s+/iu,'')
  if(ordinary.test(plain(app)))return
  if(app&&!desktop&&app.length<=100&&!/[\\/:;"<>|?*]/.test(app)&&
     !/(?:^|\s)(?:klasör|dosya|folder|file|çünkü|deyince|yerine|veya|or|şunu|bunu|komutunu|the following|again|all|tüm|bütün)(?:\s|$)/iu.test(app)&&
     !/\.(?:txt|md|jpg|png|docx|pdf|csv)$/iu.test(app)){
    return {op:close?'closeApp':'openApp',app}
  }
}

export function plan(prompt:string):Step[]|undefined{
  if(prompt.length>1500||/[\r\n]/.test(prompt))return
  const normalized=prompt.trim().replace(/^(?:(?:hey\s+)?mergen|lütfen|please)\s*,\s*/iu,'').replace(/[“”]/g,'"').replace(/’/g,"'")
  if(/^(?:bana )?(?:açıkla|anlat|örnek|how (?:can|do)|do not|don't|sakın|asla)\s/iu.test(normalized))return
  const chunks=normalized.split('"')
  if(chunks.length%2===0 || (chunks.length===3&&!chunks[0]&&!chunks[2]))return
  const parts:string[]=['']
  chunks.forEach((segment,i)=>{
    if(i%2){parts[parts.length-1]+='"'+segment+'"';return}
    const bits=segment.replace(/kapatıp\s+/giu,'kapat ve ').replace(/oluşturup\s+/giu,'oluştur ve ').replace(/açıp\s+/giu,'aç ve ')
      .split(/\s*(?:,\s*(?:ardından |sonra |then )?|;|\s+(?:ve sonra|ve ardından|ve|sonra|ardından|and then|and|then)\s+)\s*/iu)
    parts[parts.length-1]+=bits.shift()
    parts.push(...bits)
  })
  const steps=parts.map(parseClause)
  // Never run a request for later right now.
  if(steps.some(step=>step?.app&&later.test(plain(step.app))))return []
  if(parts.length>6)return steps.some(Boolean)?[]:undefined
  // A single verb can govern a list of application names. Never infer a
  // second file action or interpret an arbitrary trailing clause as one.
  if(parts.length>1&&parts.every(s=>/^[\p{L}\p{M}\p{N} .+'"#()_-]+$/u.test(s))){
    const end=parts.at(-1)!.match(/\s+(aç|başlat|kapat)$/iu)
    const start=parts[0].match(/^(open|launch|close|quit)\s+/iu)
    if(end&&steps.at(-1)?.app&&steps.slice(0,-1).every(s=>!s)
      &&parts.slice(0,-1).every(p=>/['’](?:n|y)?[ıiuü]$/iu.test(p.trim()))){
      for(let i=0;i<steps.length-1;i++)steps[i]=parseClause(parts[i]+' '+end[1])
    }
    if(start&&steps[0]?.app&&steps.slice(1).every(s=>!s)
      &&parts.slice(1).every(p=>p.trim().split(/\s+/).length<=3&&!/\b(?:do|don't|not|then|delete|remove|run|write|read|create|move|copy|tell|please|explain|show|ignore|stop|never)\b/iu.test(p))){
      for(let i=1;i<steps.length;i++)steps[i]=parseClause(start[1]+' '+parts[i])
    }
  }
  // A desktop location continues across related clauses of this message.
  // "İçine ... yaz" can be combined with the preceding create into one
  // reviewed write, without ever creating a vacant intermediate file.
  for(let i=1;i<parts.length;i++){
    const prior=steps[i-1],step=steps[i]
    if(!prior||prior.path===undefined)continue
    const inside=parts[i].trim().match(/^(?:içine|dosyaya|içerisine)\s+(.+?)\s+yaz[.!]?$/iu)
    if(!step&&inside&&prior.op==='createText'){
      prior.content=clean(inside[1])
      steps.splice(i,1);parts.splice(i,1);i--
    }else if(step?.path!==undefined&&prior.desktop)step.desktop=true
  }
  if(steps.some(x=>!x)){
    if(steps.some(Boolean)||/^(?:terminalde |run .+ command|(?:masaüstünde|masaüstüne) .+(?:oluştur|aç|taşı|sil)$)/iu.test(normalized))return []
    return
  }
  return steps as Step[]
}

// Only ambiguous, action-oriented requests enter the planner. It gets no
// previous messages, attachments, search results or clipboard data.
export function needsPlanner(prompt:string){
  const s=prompt.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/ı/g,'i')
  if(prompt.length>600||/[\r\n\`"<>]/.test(prompt)||/(?:^|\s)(?:nasil|neden|asla|sakin|ornek|eger|anlat|acikla|yapma|acma|olusturma|gosterme|acmayi|acmak|gostermek|olusturmak|sil|how|why|explain|delete|remove|never|don't|do not|if)\b/.test(s))return false
  // Hermes can create only folders and empty text files. Writing an app or
  // a workout program is a job for the chat model.
  if(/\b(?:olustur|hazirla|kur|yarat|yap|create|make)\w*\b/.test(s)&&!/\b(?:klasor|dosya|metin belgesi|folder|text file|empty file)/.test(s))return false
  return /(?:uygulama|program|uygulamasi|application|masa ?ustu|desktop|not defteri|notepad|hesap makinesi|calculator|paint|bilgisayar\w* adi|kullanici adi|computer name|username)/.test(s)
    && /\b(?:ac|kapat|close|baslat|getir|goster|listele|sirala|olustur|hazirla|kur|yarat|yap|open|launch|show|list|create|make|start)\w*\b/.test(s)
}

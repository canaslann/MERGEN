// Fixed names for web pages and Windows settings. Nothing here runs a command:
// a site becomes an https address and a setting becomes one known key.
const fold=(s:string)=>s.replace(/İ/g,'i').toLowerCase().replace(/ı/g,'i').normalize('NFD').replace(/\p{M}/gu,'').replace(/[’‘]/g,"'").trim()

export type Site={name:string,url:string,search?:string}
const list:[string[],string,string?][]=[
  [['YouTube','you tube','yutub','youtub'],'https://www.youtube.com/','https://www.youtube.com/results?search_query='],
  [['Google'],'https://www.google.com/','https://www.google.com/search?q='],
  [['Google Maps','google haritalar','haritalar'],'https://www.google.com/maps','https://www.google.com/maps/search/'],
  [['Google Drive','drive'],'https://drive.google.com/'],
  [['Google Çeviri','google ceviri','google translate'],'https://translate.google.com/'],
  [['Google Colab','colab'],'https://colab.research.google.com/'],
  [['Gmail'],'https://mail.google.com/'],
  [['GitHub','git hub'],'https://github.com/','https://github.com/search?q='],
  [['Vikipedi','wikipedia','wikipedi'],'https://tr.wikipedia.org/','https://tr.wikipedia.org/w/index.php?search='],
  [['Netflix'],'https://www.netflix.com/','https://www.netflix.com/search?q='],
  [['Prime Video','amazon prime'],'https://www.primevideo.com/'],
  [['Disney+','disney plus','disney'],'https://www.disneyplus.com/'],
  [['Instagram'],'https://www.instagram.com/'],
  [['Facebook'],'https://www.facebook.com/'],
  [['Twitter','x.com'],'https://x.com/','https://x.com/search?q='],
  [['Reddit'],'https://www.reddit.com/','https://www.reddit.com/search/?q='],
  [['LinkedIn','linkdin'],'https://www.linkedin.com/'],
  [['ChatGPT','chat gpt'],'https://chatgpt.com/'],
  [['Stack Overflow'],'https://stackoverflow.com/','https://stackoverflow.com/search?q='],
  [['Hugging Face'],'https://huggingface.co/','https://huggingface.co/models?search='],
  [['Kaggle'],'https://www.kaggle.com/'],
  [['Trendyol'],'https://www.trendyol.com/','https://www.trendyol.com/sr?q='],
  [['Hepsiburada','hepsi burada'],'https://www.hepsiburada.com/','https://www.hepsiburada.com/ara?q='],
  [['Sahibinden'],'https://www.sahibinden.com/'],
  [['N11'],'https://www.n11.com/','https://www.n11.com/arama?q='],
  [['Amazon'],'https://www.amazon.com.tr/','https://www.amazon.com.tr/s?k='],
  [['Ekşi Sözlük','eksi'],'https://eksisozluk.com/','https://eksisozluk.com/?q='],
  [['Letterboxd'],'https://letterboxd.com/','https://letterboxd.com/search/'],
  [['IMDb'],'https://www.imdb.com/','https://www.imdb.com/find/?q='],
  [['Twitch'],'https://www.twitch.tv/','https://www.twitch.tv/search?term='],
  [['e-Devlet','edevlet','e devlet'],'https://www.turkiye.gov.tr/'],
  [['WhatsApp Web'],'https://web.whatsapp.com/'],
]
const sites=new Map<string,Site>()
for(const [names,url,search] of list)for(const name of names)sites.set(fold(name),{name:names[0],url,search})
// The browser itself has no fixed name. Its start page opens the default one.
for(const name of ['tarayici','tarayiciyi','internet','interneti','browser','the browser'])sites.set(name,{name:'Google',url:'https://www.google.com/'})

const key=(name:string)=>fold(name.replace(/^["'“]|["'”]$/g,'')).replace(/'\s*[ynts]?[aeiu]+$/,'')
export function siteOf(name:string):Site|undefined{
  const k=key(name)
  return sites.get(k)||(/[iu]$/.test(k)?sites.get(k.replace(/[yn]?[iu]$/,'')):undefined)
}
export function searchUrl(site:string,query:string){
  const base=/^spotify$/.test(key(site))?'https://open.spotify.com/search/':siteOf(site)?.search
  return base&&query&&query.length<=300?base+encodeURIComponent(query):undefined
}

/** A search inside the Spotify app. The address is for a PC without the app. */
export const songSearch=(name:string,want:string)=>({op:'musicSearch',command:want==='play'?'play':'search',...(want==='list'?{label:'list'}:{}),app:'Spotify',content:name,url:searchUrl('spotify',name)!})

// Names with these endings are files, not addresses.
const files=/\.(?:txt|md|csv|pdf|docx?|xlsx?|pptx?|png|jpe?g|webp|bmp|gif|exe|lnk|zip|rar|py|js|ts|rs|cs|html?|json|xml|mp3|mp4|mkv|wav|bat|cmd|ps1)$/
export function webUrl(name:string){
  const s=name.trim().replace(/^["']|["']$/g,'').replace(/^https?:\/\//i,'').replace(/'[a-zıiuü]{1,3}$/i,'')
  if(!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?:\/[^\s"'<>\\]*)?$/i.test(s)||files.test(s.split('/')[0].toLowerCase()))return
  try{const url=new URL('https://'+s);return url.protocol==='https:'&&!url.username&&!url.port?url.href:undefined}catch{return}
}

// Keys only. The Windows shell owns the matching ms-settings addresses.
const settings:[string,RegExp,string,string][]=[
  ['bluetooth',/bluetooth/,'Bluetooth','Bluetooth'],
  ['wifi',/wi-?fi|kablosuz|wireless/,'Wi-Fi','Wi-Fi'],
  ['airplane',/ucak modu|airplane/,'Uçak modu','Airplane mode'],
  ['hotspot',/etkin nokta|hotspot/,'Mobil etkin nokta','Mobile hotspot'],
  ['vpn',/\bvpn\b/,'VPN','VPN'],
  ['nightlight',/gece (?:isigi|modu)|night light/,'Gece ışığı','Night light'],
  ['background',/arka ?plan|duvar kagidi|background|wallpaper/,'Arka plan','Background'],
  ['colors',/renk|tema|colou?r|theme|karanlik|dark mode/,'Renkler','Colors'],
  ['personalization',/kisisellestirme|personali[sz]/,'Kişiselleştirme','Personalization'],
  ['display',/ekran|goruntu|parlakli[kg]|cozunurluk|display|screen|brightness|resolution/,'Ekran','Display'],
  ['microphone',/mikrofon|microphone/,'Mikrofon izinleri','Microphone access'],
  ['camera',/kamera|camera/,'Kamera izinleri','Camera access'],
  ['sound',/\bses|hoparlor|sound|audio|speaker/,'Ses','Sound'],
  ['notifications',/bildirim|notification/,'Bildirimler','Notifications'],
  ['battery',/\bpil\b|batarya|battery/,'Pil','Battery'],
  ['power',/\bguc\b|uyku|power|sleep/,'Güç ve uyku','Power and sleep'],
  ['storage',/depolama|\bdisk|storage/,'Depolama','Storage'],
  ['startup',/baslangic|startup/,'Başlangıç uygulamaları','Startup apps'],
  ['defaults',/varsayilan|default app/,'Varsayılan uygulamalar','Default apps'],
  ['apps',/uygulama|program|\bapps?\b/,'Uygulamalar','Apps'],
  ['update',/guncelle|update/,'Windows Update','Windows Update'],
  ['language',/\bdil\b|bolge|language|region/,'Dil ve bölge','Language and region'],
  ['keyboard',/klavye|yazma|keyboard|typing/,'Yazma','Typing'],
  ['mouse',/fare|mouse|dokunmatik|touchpad/,'Fare','Mouse'],
  ['datetime',/saat|tarih|\btime\b|\bdate\b/,'Tarih ve saat','Date and time'],
  ['privacy',/gizlilik|privacy/,'Gizlilik','Privacy'],
  ['accounts',/hesap|account/,'Hesaplar','Accounts'],
  ['network',/\bag\b|internet|network/,'Ağ ve internet','Network'],
  ['about',/hakkinda|sistem|system|about/,'Sistem bilgisi','About this PC'],
  ['home',/^(?:windows|bilgisayar|pc|genel)$/,'Windows Ayarları','Windows Settings'],
]
export const settingOf=(words:string)=>settings.find(([,re])=>re.test(fold(words)))?.[0]
export const settingName=(command:string,tr:boolean)=>settings.find(([k])=>k===command)?.[tr?2:3]||'Windows'

// "Beni 5 dakika sonra uyar" and "Remind me to call mom at 5pm". Fixed rules
// read the time. A model could guess one, and a wrong time is a lost reminder.
import {plain} from './intent.ts'

export type Reminder={title:string,due:number,daily:boolean}
/** when: no clear time. past: it is over. event: not tied to a time. repeat: only daily repeats exist. list: a question about saved ones. */
export type Reading={reminder:Reminder}|{problem:'when'|'past'|'event'|'repeat',rest?:string}|{list:true}

const ones=['','bir','iki','uc','dort','bes','alti','yedi','sekiz','dokuz'],tens=['','on','yirmi','otuz','kirk','elli']
const english=['zero','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve']
const words:Record<string,number>={fifteen:15,twenty:20,thirty:30,forty:40,'forty five':45,'forty-five':45,fifty:50,an:1,a:1}
english.forEach((w,i)=>{if(i)words[w]=i})
tens.forEach((t,i)=>ones.forEach((o,j)=>{if(i||j)words[[t,o].filter(Boolean).join(' ')]=i*10+j}))
const num='(?:\\d{1,4}|'+Object.keys(words).sort((a,b)=>b.length-a.length).join('|')+')'
const value=(s:string)=>/^\d/.test(s)?Number(s.replace(',','.')):words[s]

const units:[RegExp,number][]=[[/^s(?:n|an|ec)/,1000],[/^(?:dk|dak|min)/,60000],[/^(?:sa|ho)/,3600000],[/^(?:g|d)/,-1],[/^(?:we|haf)/,-7]]
const unit='(?:saniye|sn|dakika|dk|saat|gun|hafta|seconds?|secs?|minutes?|mins?|hours?|days?|weeks?)'
const amount='(?:'+num+' '+unit+' and a half|(?:\\d{1,4}[.,]\\d{1,2}|'+num+')(?: bucuk| and a half)? '+unit+'|yarim saat|half an hour)'
const amounts='('+amount+'(?:(?:,? (?:ve |and )?)'+amount+')?)'
const span=new RegExp("(?<![\\d.,:])\\b"+amounts+"(?: (?:sonra(?:ya|sina|sinda)?|icinde|from now|later)\\b(?! ki\\b)|'?y?[ae]\\b)")
const spanIn=new RegExp('\\b(?:in|after) '+amounts+'\\b')
const weekdays=['pazar','pazartesi','sali','carsamba','persembe','cuma','cumartesi']
const enDays=['sunday','monday','tuesday','wednesday','thursday','friday','saturday']
const months=['ocak','subat','mart','nisan','mayis','haziran','temmuz','agustos','eylul','ekim','kasim','aralik']
const enMonths=['january','february','march','april','may','june','july','august','september','october','november','december']
const oneOf=(list:string[])=>[...list].sort((a,b)=>b.length-a.length).join('|')
type Part='morning'|'noon'|'afternoon'|'evening'|'night'|'midnight'
// "Akşam yemeği" and "sabah ilacı" name a thing, not a time.
const thing='(?! (?:yemeg|namaz|ezan|ilac|kahvalti|spor|rutin|haber|routine|meeting|run\\b|class))'
const parts:[RegExp,Part][]=([
  ['gece ?yarisi(?:nda|na)?|(?:at )?midnight','midnight'],
  ['ogleden sonra(?:ya)?|(?:in the |this )?afternoon','afternoon'],
  ['(?:bu )?sabah(?:leyin|a|i)?|(?:in the |this )?morning','morning'],
  ['(?:bu )?ogle(?:n|yin|nleyin|ye|ni)?|(?:at )?noon','noon'],
  ['(?:bu )?aksam(?:leyin|a|i|ustu)?|(?:in the |this )?evening','evening'],
  ['(?:bu )?gece(?:leyin|ye|si)?|at night|tonight','night']] as [string,Part][]).map(([re,name])=>[new RegExp('\\b(?:'+re+')\\b(?! ki\\b)'+thing),name])
const usual={morning:9,noon:12,afternoon:15,evening:19,night:22,midnight:0}

const kur='(?:kur|ekle|olustur|ayarla|koy)'
const polite="(?:(?:u|a|i)?r ?m[iu]s[iu]n(?:[iu]z)?|[ae]bilir ?m[iu]s[iu]n(?:[iu]z)?|m[ae]n[iu] (?:istiyorum|isterim|rica ediyorum)|s[ae]n[ae]|[iu]n(?:[iu]z)?)?"
const noun="(?:hatirlat(?:ma|ici)|alarm|zamanlayici|sayac)(?:yi|i)?"
const triggers=[
  new RegExp('(?:^|\\s)(?:(?:bana |benim icin )?(?:bir )?(?:gunluk )?'+noun+' '+kur+polite+')$'),
  new RegExp('(?:^|\\s)(?:bana |beni )?hatirlat'+polite+'(?: bana)?$'),
  /(?:^|\s)(?:bana )?hatirlat(?: bana)?\s*:/,
  new RegExp('(?:^|\\s)haber ver'+polite+'(?: bana)?$'),
  new RegExp('(?:^|\\s)uyandir'+polite+'(?: beni)?$')]
// "Yarın 9 bana uyar" means that nine suits me. Only "beni ... uyar" is a warning.
const warning=new RegExp('(?:^|\\s)uyar'+polite+'(?: beni)?$')
const leading=/^(?:(?:bana )?(?:bir )?(?:hatirlatma|alarm) (?:kur|ekle|olustur|ayarla)|(?:bana )?hatirlat(?: bana)?|(?:beni )?uyar(?: beni)?|uyandir beni)(?:\s*[:,-]\s*|\s+)/
const enTrigger=/^(?:remind me|(?:please )?set (?:a |an )?(?:daily )?(?:reminder|alarm|timer)(?: for me)?|(?:create|add) a (?:daily )?reminder|wake me(?: up)?)\b|(?:^|[\s,])remind me(?= to | about |$)/

const courtesy=/^(?:(?:hey )?mergen|lutfen|tamam|peki|please|ok(?:ay)?|can you|could you|will you|would you)[\s,]+/
const thanks=/[\s,]+(?:lutfen|tamam mi|olur mu|please|thanks|thank you|tesekkurler|sag ?ol|mergen)$/
const asking=/\b(?:ne|neydi|neler|kim|kimin|hangi|nasil|nerede|neden|kac|what|who|which|how|why|where)\b/
const condition=/\b\w{2,}(?:[iu]rs[ae]|[ae]rs[ae])\b|\b(?:eger|if)\b/
const aftermath=/\w(?:inca|ince|unca|unce|diginde|dugunda|duktan sonra|diktan sonra|dikten sonra)\b|\b(?:when|once|after) (?:i|he|she|they|we|it)\b/
const early=new RegExp('\\b'+num+' '+unit+' (?:once(?:den|si|sinde)?|kala|before|earlier)\\b')

const listing=/^(?:(?:benim )?(?:hangi )?(?:kayitli |kurulu |aktif )?(?:hatirlatma(?:lar)?(?:i?m)?(?:i|lari|larimi)?|hatirlaticilar(?:im)?)(?: (?:neler|ne|var|var mi|goster|listele|sirala|kac tane))+|(?:hangi|kac) hatirlatma(?:m|lar|larim)? (?:var|kurulu)|(?:show|list|what are)(?: me)?(?: all)? (?:my |the )?reminders|what reminders do i have|do i have (?:any )?reminders)$/
const removing=/^(?:\S+ ){0,6}hatirlatma(?:m|lar|larim)?(?:yi|i|larimi|lari|mi|s[iu]n[iu])? (?:iptal et|sil|kaldir|kapat)$|^(?:cancel|delete|remove|clear) (?:\S+ ){0,6}reminders?$/

/** Removes a match from the text and leaves a gap, so that positions stay simple. */
class Text{
  raw:string
  constructor(raw:string){this.raw=raw}
  take(re:RegExp){
    const m=re.exec(plain(this.raw))
    if(m)this.raw=this.raw.slice(0,m.index)+' '.repeat(m[0].length)+this.raw.slice(m.index+m[0].length)
    return m
  }
  has(re:RegExp){return re.test(plain(this.raw))}
}

const clock="(?:[01]?\\d|2[0-4])"
const spoken='(?:'+Object.keys(words).filter(w=>words[w]<24&&!/^(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty)$/.test(w)).sort((a,b)=>b.length-a.length).join('|')+')'
const locative="(?:'? ?[dt][ae]\\b(?! ki\\b)|'?(?:y?[ae]|n?[ae])\\b)"
const enHour='(?:'+english.slice(1).join('|')+'|\\d{1,2})'
type Hour={h:number,m:number,exact:boolean,pm?:boolean,from:number,to:number}
function hour(text:Text):Hour|undefined{
  let m:RegExpExecArray|null
  const h=value,at=()=>({from:m!.index,to:m!.index+m![0].length})
  // 9'a çeyrek kala, 9'u 10 geçe
  if(m=text.take(new RegExp("\\b(?:saat )?("+clock+'|'+spoken+")'?(?:y|n)?([aeiu]) (ceyrek|"+num+") (kala|var|gece|geciyor)\\b"))){
    const minutes=m[3]==='ceyrek'?15:value(m[3]),before=m[4]==='kala'||m[4]==='var'
    return {h:before?h(m[1])-1||12:h(m[1]),m:before?60-minutes:minutes,exact:h(m[1])>12,...at()}
  }
  if(m=text.take(new RegExp('\\b(?:at )?(?:(half|quarter) (past|to)) ('+enHour+')(?: (am|pm))?\\b'))){
    const minutes=m[1]==='half'?30:15,to=m[2]==='to'
    return {h:to?h(m[3])-1||12:h(m[3]),m:to?60-minutes:minutes,exact:false,pm:m[4]?m[4]==='pm':undefined,...at()}
  }
  // 15:30, 9.30'da, 5:30 pm
  if(m=text.take(new RegExp("\\b(?:saat |at |for )?("+clock+"):([0-5]\\d)(?:"+locative+")?(?!'? ?[dt][ae]ki)(?: ?([ap])\\.?m\\b\\.?)?"))
    ||(m=text.take(new RegExp("\\bsaat ("+clock+")[. ]([0-5]\\d)(?:"+locative+")?(?![\\d.]|'? ?[dt][ae]ki)")))
    ||(m=text.take(new RegExp("\\b("+clock+")[. ]([0-5]\\d)'? ?[dt][ae]\\b(?! ki\\b)"))))
    return {h:Number(m[1]),m:Number(m[2]),exact:Number(m[1])>12||m[1].startsWith('0'),pm:m[3]?m[3]==='p':undefined,...at()}
  // 8 buçukta, saat dokuzda, 9'da
  if(m=text.take(new RegExp("\\b(?:saat )?("+clock+'|'+spoken+") bucuk(?:"+locative+")?(?! ki\\b)(?! "+unit+")")))
    return {h:h(m[1]),m:30,exact:h(m[1])>12,...at()}
  if((m=text.take(new RegExp("\\bsaat ("+clock+'|'+spoken+")(?:"+locative+")?(?![\\d:.]|\\w|'? ?[dt][ae]ki)")))
    ||(m=text.take(new RegExp("(?<![\\d.,:])\\b("+clock+")(?:'? ?[dt][ae]\\b(?! ki\\b)|'y?[ae]\\b|(?= (?:icin|gibi|civari(?:nda)?)\\b))")))
    ||(m=text.take(new RegExp("\\b("+spoken+")(?:[dt][ae]|y[ae])\\b(?! ki\\b)"))))
    return {h:h(m[1]),m:0,exact:h(m[1])>12||m[1].startsWith('0'),...at()}
  if((m=text.take(new RegExp("\\b(?:at )?("+enHour+") ?(?:([ap])\\.?m\\b\\.?|o'?clock\\b)")))||(m=text.take(new RegExp("\\b(?:at|for) ("+enHour+")\\b(?! ?(?:"+unit+"|%))"))))
    return {h:h(m[1]),m:0,exact:h(m[1])>12,pm:m[2]?m[2]==='p':undefined,...at()}
}

function subject(text:Text,tr:boolean){
  let s=text.raw.replace(/\s+/g,' ').replace(/^[\s,.:;!?-]+|[\s,.:;!?-]+$/g,'').replace(/^["“](.*)["”]$/u,'$1').trim()
  const cut=(re:RegExp,by='')=>{const m=re.exec(plain(s));if(m)s=(s.slice(0,m.index)+by+s.slice(m.index+m[0].length)).trim()}
  if(tr){
    cut(/^(?:bana|beni|benim icin)\b\s*/);cut(/\s*\b(?:bana|beni)$/)
    cut(/^(?:icin|gibi|civari(?:nda)?|bir|diye|itibaren)\b\s*/)
    cut(/\s*\b(?:diye|icin|hakkinda|konusunda)$/)
    cut(/ oldugunu$/,' var');cut(/ gerektigini$/,' gerek')
    // "su içmemi" is stored as "su iç", "görüşmemi" stays a meeting.
    if(/(?:gorus|sozles|danis|bulus|yazis|top|muayene ol|ode)m[ae]m[iu]$/.test(plain(s)))cut(/m[iu]$/)
    else cut(/(?<=\w\w)m[ae](?:m[iu]|y[iu]|m[iu]z[iu])$/)
    cut(/(?<=\w\w[aeiou])y[iu]$/)
  }else{for(let i=0;i<2;i++)cut(/^(?:to|that|about|of|for|on|at)(?:\s+(?:the\s+)?|$)/);cut(/\s+(?:to|at|on|for|in|by)$/)}
  s=s.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g,'')
  return s&&s[0].toLocaleUpperCase(tr?'tr':'en')+s.slice(1)
}

export function readReminder(prompt:string,now=new Date()):Reading|undefined{
  let raw=prompt.trim()
  if(raw.length>300||/\n/.test(raw))return
  for(let i=0;i<4;i++){
    raw=raw.replace(/[\s.!?…]+$/u,'')
    const start=courtesy.exec(plain(raw));if(start)raw=raw.slice(start[0].length)
    const end=thanks.exec(plain(raw));if(end)raw=raw.slice(0,end.index)
  }
  const whole=plain(raw)
  if(listing.test(whole)||removing.test(whole))return {list:true}
  const text=new Text(raw)
  const en=!!text.take(enTrigger)
  let wake=en&&/^wake/.test(whole),named=en
  if(!en){
    const found=triggers.findIndex(re=>text.take(re))
    if(found<0&&!(/\bbeni\b/.test(whole)&&(text.take(warning)||text.take(/(?<=(?:sonra|\d'? ?[dt][ae]) )uyar(?= )/)))&&!text.take(leading))return
    named=found===0;wake=/uyandir/.test(whole)
  }
  if(asking.test(plain(text.raw)))return
  if(condition.test(plain(text.raw)))return {problem:'event'}
  if(/^(?:about|of) /.test(plain(text.raw).trim())&&!/\d|tomorrow|tonight|today/.test(whole))return
  const tr=!en
  const wanted=named||/(?<=\w\w)m[ae](?:m[iu]|y[iu]|m[iu]z[iu])$/.test(plain(text.raw).trim())
  if(early.test(plain(text.raw)))return {problem:'when'}
  if(text.has(new RegExp('\\bher (?:'+num+' |saat|hafta|ay\\b|yil|dakika|'+oneOf(weekdays)+')|\\b(?:hafta ?ici|gun ?asiri|haftalik|aylik)\\b|\\bevery (?:'+num+' |other|hour|week|month|year|minute|'+oneOf(enDays)+')|\\b(?:weekdays|weekly|monthly|hourly)\\b')))return {problem:'repeat'}
  if(text.has(/\b(?:bu )?hafta ?sonu|\bweekend\b|\bkadar\b|\buntil\b/))return {problem:'when'}
  const daily=!!text.take(/\bher ?gun\b|\bevery ?day\b|\bdaily$|\bher (?=sabah|aksam|gece|ogle)|\bevery (?=morning|evening|night)/)||/\bdaily (?:reminder|alarm)|\bgunluk (?:hatirlat|alarm)/.test(whole)

  // A span of time from now
  let base=new Date(now),moved=false,dayGiven=false,weekday=false,tonight=false
  const timer=/\b(?:timer|zamanlayici|sayac)/.test(whole)
  const m=text.take(span)||(timer?text.take(new RegExp('\\b(?:for )?'+amounts+"(?:'?l[iu]k)?\\b")):null)||(en?text.take(spanIn):null)
  if(m){
    let days=0,ms=0
    for(const [piece] of m[1].matchAll(new RegExp(amount,'g'))){
      const half=/bucuk|and a half/.test(piece)
      const count=/^(?:yarim|half)/.test(piece)?.5:value(piece.match(new RegExp('^(?:\\d+(?:[.,]\\d+)?|'+num+')'))![0])+(half?.5:0)
      const kind=/^(?:yarim|half)/.test(piece)?'saat':piece.match(new RegExp(' ('+unit+')'))![1]
      const size=units.find(([re])=>re.test(kind))![1]
      if(size<0){if(count%1)return {problem:'when'};days-=size*count}else ms+=size*count
    }
    if(daily||!days&&!ms)return {problem:'when'}
    base.setDate(base.getDate()+days)
    if(ms||!days)return finish(new Date(base.getTime()+ms))
    moved=dayGiven=true
  }

  // A day
  if(!moved){
    let d:RegExpExecArray|null
    const today=()=>new Date(now.getFullYear(),now.getMonth(),now.getDate())
    const set=(date:Date)=>{base=date;dayGiven=true}
    const ahead=(n:number)=>{const date=today();date.setDate(date.getDate()+n);set(date)}
    // "Yarınki toplantıyı bu akşam hatırlat": this evening decides.
    if(text.has(/\bbu (?:sabah|ogle|aksam|gece)|\btonight\b|\bthis (?:morning|afternoon|evening)\b/)){ahead(0);tonight=text.has(/\bbu gece|\btonight\b/)}
    else if(d=text.take(new RegExp("\\b(\\d{1,2})[./](\\d{1,2})[./](20\\d\\d)(?:'?[dt][ae]\\b)?"))){
      if(!exists(+d[3],+d[2]-1,+d[1]))return {problem:'when'}
      set(new Date(+d[3],+d[2]-1,+d[1]))
    }else if((d=text.take(new RegExp("\\b(\\d{1,2}) ("+oneOf(months)+")(?: (20\\d\\d))?(?:'?[dt][ae]\\b| gunu\\b)?(?! ki\\b)")))||(d=text.take(new RegExp('\\b(?:on )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ('+oneOf(enMonths)+')(?: (20\\d\\d))?\\b')))
      ||(d=text.take(new RegExp('\\b(?:on )?('+oneOf(enMonths)+') (\\d{1,2})(?:st|nd|rd|th)?\\b(?:,? (20\\d\\d))?')))){
      const swap=!/^\d/.test(d[1]),day=+(swap?d[2]:d[1]),name=swap?d[1]:d[2]
      const month=months.includes(name)?months.indexOf(name):enMonths.indexOf(name)
      let year=d[3]?+d[3]:now.getFullYear()
      if(!d[3]&&new Date(year,month,day)<today())year++
      if(!exists(year,month,day))return {problem:'when'}
      set(new Date(year,month,day))
      text.take(new RegExp('\\b(?:'+oneOf([...weekdays,...enDays])+')(?: gunu)?\\b'))
    }else if(text.take(/\b(?:yarindan sonra(?:ki gun)?|obur gun|(?:the )?day after tomorrow)\b/))ahead(2)
    else if(text.take(/\b(?:yarin|tomorrow)\b/))ahead(1)
    else if(text.take(/\b(?:bugun|today)\b/))ahead(0)
    else if(d=text.take(new RegExp('\\b(haftaya |gelecek hafta |onumuzdeki |gelecek |bu |next |this |on )?(?!pazara\\b)('+oneOf([...weekdays,...enDays])+")(?: gunu)?(?:'?(?:y?[ae]))?\\b(?! ki\\b)"))){
      const at=weekdays.includes(d[2])?weekdays.indexOf(d[2]):enDays.indexOf(d[2])
      const from=now.getDay()
      if(/hafta/.test(d[1]||''))ahead(7-(from+6)%7+(at+6)%7)
      else ahead((at-from+7)%7||(/gelecek|onumuz|next/.test(d[1]||'')?7:0))
      weekday=!/hafta|gelecek|onumuz|next/.test(d[1]||'')
    }else if(text.take(/\b(?:haftaya|gelecek hafta|next week)\b/))ahead(7)
    else if(/\bdun\b|\byesterday\b/.test(plain(text.raw)))return
  }

  // A time of day
  let at=hour(text)
  const near=parts.flatMap(([re,name])=>{const m=re.exec(plain(text.raw));return m?[{name,re,from:m.index,to:m.index+m[0].length}]:[]})
  const beside=(p:{from:number,to:number})=>!at||!text.raw.slice(Math.min(p.to,at.to),Math.max(p.from,at.from)).trim()
  const found=near.find(beside)||near[0]
  const part:Part|undefined=found?.name
  if(found&&beside(found)){
    text.take(found.re)
    // "Bu akşam 8"
    const digits=!at&&new RegExp('^ *(?:saat )?('+clock+'|'+spoken+')(?= |$)(?! '+unit+')').exec(plain(text.raw).slice(found.to))
    if(digits){
      at={h:value(digits[1]),m:0,exact:value(digits[1])>12,from:0,to:0}
      text.raw=text.raw.slice(0,found.to)+' '.repeat(digits[0].length)+text.raw.slice(found.to+digits[0].length)
    }
  }
  // Two times leave a doubt about which one is meant.
  if(at&&hour(new Text(text.raw)))return {problem:'when'}
  if(!at&&!part&&!dayGiven&&!daily)
    return aftermath.test(plain(text.raw))?{problem:'event'}:wanted||/\d[:.]\d|\d'? ?[dt][ae]\b/.test(plain(text.raw))?{problem:'when'}:undefined
  if(!at&&aftermath.test(plain(text.raw)))return {problem:'event'}
  if(!at&&/\d[:.]\d|\d'? ?[dt][ae]\b(?! ki\b)/.test(plain(text.raw)))return {problem:'when'}
  if(at&&(at.h>24||at.h<0||at.m>59||at.pm!==undefined&&(at.h<1||at.h>12)))return {problem:'when'}
  if(!at&&(moved||part===undefined&&!daily)){
    // "2 gün sonra" keeps the hour of now. A bare day means the morning.
    if(moved&&!part)return finish(base)
    if(!part&&base.toDateString()===now.toDateString())return {problem:'when'}
    at={h:part?usual[part]:9,m:0,exact:true,from:0,to:0}
  }else if(!at){
    if(!part)return {problem:'when'}
    at={h:usual[part],m:0,exact:true,from:0,to:0}
  }else if(at.pm!==undefined)at={...at,h:at.h%12+(at.pm?12:0),exact:true}
  else if(!at.exact&&at.h<13){
    if(part==='morning')at.exact=true
    else if(part==='noon'||part==='afternoon'){at.h=at.h<6?at.h+12:at.h;at.exact=true}
    else if(part==='evening'){at.h=at.h===12?24:at.h+12;at.exact=true}
    else if(part==='night'||part==='midnight'){at.h=at.h===12?24:at.h<6?at.h+24:at.h+12;at.exact=true}
  }else at.exact=true
  if(at.h===0&&part==='midnight')at.h=24
  const on=(h:number,day=base)=>new Date(day.getFullYear(),day.getMonth(),day.getDate(),h,at!.m)
  const sameDay=base.toDateString()===now.toDateString()
  let choices=at.exact?[at.h]:at.h===12?sameDay&&!daily?[12,24]:[12]:sameDay&&!daily?[at.h,at.h+12]:[at.h<7?at.h+12:at.h]
  // "Gece 1'de" said just after midnight is still tonight.
  if(at.exact&&at.h>24&&(!dayGiven||tonight))choices=[at.h-24,at.h]
  let due=choices.map(h=>on(h)).find(d=>d>now)
  if(!due&&weekday){base.setDate(base.getDate()+7);due=on(choices[0])}
  else if(!due&&!dayGiven){const next=new Date(base);next.setDate(next.getDate()+1);due=on(choices[0],next)}
  return due?finish(due):{problem:'past',rest:subject(text,tr)}

  function finish(due:Date):Reading{
    if(wake)text.take(/\berken(?:den)?\b/)
    const title=subject(text,tr)||(wake?tr?'Uyanma vakti':'Wake up':'')
    if(/^[\d\s:.]+$/.test(title))return {problem:'when'}
    return {reminder:{title:title.slice(0,300),due:due.getTime(),daily}}
  }
}
const exists=(y:number,m:number,d:number)=>{const date=new Date(y,m,d);return date.getMonth()===m&&date.getDate()===d}

/** "bugün 15:42", "yarın 09:00", "28 Aralık Pazartesi 09:00" */
export function timeName(due:number,tr:boolean,now=new Date()){
  const date=new Date(due),locale=tr?'tr-TR':'en-US'
  const start=(d:Date)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime()
  const days=Math.round((start(date)-start(now))/86400000)
  const time=date.toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit',...(due-now.getTime()<60000?{second:'2-digit' as const}:{})})
  const day=days===0?tr?'bugün':'today':days===1?tr?'yarın':'tomorrow':
    date.toLocaleDateString(locale,{day:'numeric',month:'long',weekday:'long',...(date.getFullYear()!==now.getFullYear()?{year:'numeric' as const}:{})})
  return day+(tr?' ':' at ')+time
}

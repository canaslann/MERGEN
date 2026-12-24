import {plain} from './intent.ts'

// Only the user's own text can specify actions. The model chooses from
// a fresh set of accessible controls, never a command or replacement value.
export type Action={kind:'fill'|'click'|'down'|'up'|'focus'|'enter',label:string,text?:string}
export const fold=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/ı/g,'i').trim()

const verb='tikla|bas|sec|yaz|gir|kaydir|getir|isaretle'
const inflected=new RegExp('\\b('+verb+')(?:(?:y?[ae]bilir|[aeiu]?r) ?m[iu]s[iu]n(?:[iu]z)?|m[ae]n[iu] (?:istiyorum|rica ediyorum)|s[ae]n[ae]|y?[iu]n(?:[iu]z)?|y?[iu]ver)$')
const object="(?: (?:dugmesi|butonu|secenegi|linki|baglantisi|sekmesi|menusu|simgesi|ikonu|kutusu|kutucugu|yazisi)n[aie]| tusun[ae]|'(?:y?[ae]|n[ae]|[yn]?[iu]))?"
const field="(?: (?:alani|kutusu|kismi|bolumu|yeri)(?:na|nin icine)|'(?:y?[ae]|n[ae]))"

export function parseActions(prompt:string):Action[]{
  if(!prompt.trim()||prompt.length>800||/[\n\r]/.test(prompt))return []
  const values:string[]=[]
  const input=prompt.normalize('NFC').replace(/[“”]/g,'"').replace(/"([^"]+)"/g,(_,v:string)=>{values.push(v);return '#'+(values.length-1)+'#'})
  if(input.includes('"')||prompt.includes('#'))return []
  // A name keeps the user's text, everything else is matched without case or accents.
  const parts:string[]=[]
  let from=0
  for(const m of plain(input).matchAll(/\s*(?:;|,?\s+(?:ardindan|sonra|ve sonra|ve ardindan|ve|and then|then|and)\s+|,\s+)\s*/g)){parts.push(input.slice(from,m.index));from=m.index+m[0].length}
  parts.push(input.slice(from))
  if(parts.length>6)return []
  const result:Action[]=[]
  for(const part of parts){
    const said=part.trim().replace(/[.!?]+$/,'').trim()
    const opening=/^(?:(?:mergen|please|lutfen|simdi|hadi|now|can you|could you|ekranda|bu pencerede|burada)[\s,]+)+/.exec(plain(said))?.[0].length||0
    let own=said.slice(opening)
    own=own.slice(0,own.length-(/ (?:lutfen|please|hemen)$/.exec(plain(own))?.[0].length||0))
    const ending=inflected.exec(plain(own))
    if(ending)own=own.slice(0,ending.index)+ending[1]
    const chunk=plain(own)
    if(!chunk)continue
    if(/(?:^|\s)(?:never|don't|do not|not now|sakin|yapma|tiklama|basma|yazma|nasil|how|if|eger|neden|why)\b/.test(chunk))return []
    const real=(s:string)=>s.replace(/#(\d+)#/g,(_,n)=>values[Number(n)]).trim()
    const label=(s:string)=>fold(real(s))
    const cut=(re:RegExp)=>{
      const m=new RegExp(re.source,'d').exec(chunk)
      return m&&m.indices!.map(at=>at?own.slice(at[0],at[1]):'')
    }
    let m
    if(/^(?:(?:pencereyi )?one getir|focus(?: the)?(?: window)?)$/.test(chunk))result.push({kind:'focus',label:''})
    else if(/^(?:(?:sayfayi |biraz )*asagi(?:ya)?(?: dogru)? (?:kaydir|in)|scroll down(?: a (?:bit|little))?|page down)$/.test(chunk))result.push({kind:'down',label:''})
    else if(/^(?:(?:sayfayi |biraz )*yukari(?:ya)?(?: dogru)? (?:kaydir|cik)|scroll up(?: a (?:bit|little))?|page up)$/.test(chunk))result.push({kind:'up',label:''})
    else if(/^(?:enter(?:'? ?[ae])?(?: tusuna)? (?:bas|tikla)|(?:press|hit)(?: the)? enter(?: key)?|enter|onayla)$/.test(chunk))result.push({kind:'enter',label:''})
    else if((m=cut(/^(?:click|press|select|tap)(?: on)?(?: the)? (.+?)(?: (?:button|link|tab|option))?$/))||(m=cut(new RegExp('^(.+?)'+object+' (?:tikla|bas|sec|isaretle)$')))){
      result.push({kind:'click',label:label(m[1])})
    }else if((m=cut(/^(?:write|enter|type) (.+?) (?:in|into)(?: the)? (.+?)(?: (?:field|box))?$/))||(m=cut(/^(?:fill|set)(?: the)? (.+?) (?:with|to) (.+)$/))){
      const reversed=/^(?:fill|set)/.test(chunk)
      result.push({kind:'fill',label:label(m[reversed?1:2]),text:real(m[reversed?2:1])})
    }else if((m=cut(new RegExp('^(.+?)'+field+' (.+?) (?:yaz|gir)$')))||(m=cut(/^(.+?) (#\d+#) (?:yaz|gir)$/))){
      result.push({kind:'fill',label:/^(?:bura|ora)$/.test(plain(m[1]))?'':label(m[1]),text:real(m[2])})
    }else if((m=cut(/^(?:(?:buraya|oraya|icine|kutuya|alana) )?(.+?) (?:yaz|gir)$/))||(m=cut(/^(?:type|write) (.+)$/))){
      // No field named: the focused one, or the only one there is.
      result.push({kind:'fill',label:'',text:real(m[1])})
    }else return []
  }
  return result
}

export type Control={index:number,label:string,role:string,clickable:boolean,writable:boolean,scroll:boolean}
const words=(s:string)=>fold(s).split(/[^\p{L}\p{N}]+/u).filter(w=>w.length>2)
// "ayarları" and "Ayarlar" share their beginning.
const alike=(a:string,b:string)=>a===b||Math.min(a.length,b.length)>3&&(a.startsWith(b)||b.startsWith(a)||a.length>5&&b.length>5&&a.slice(0,5)===b.slice(0,5))
export const related=(a:string,b:string)=>{
  const other=words(b)
  return words(a).filter(w=>other.some(o=>alike(w,o))).length
}
// The model reads whole lines, the most relevant ones first. The worker takes 5000 bytes.
export function controlList(items:Control[],prompt:string,limit=4800){
  const size=new TextEncoder()
  const lines:string[]=[]
  let used=0
  const ranked=items.map(item=>({item,score:related(item.label,prompt)})).sort((a,b)=>b.score-a.score||a.item.index-b.item.index)
  for(const {item} of ranked){
    const line=JSON.stringify([item.index,item.role,item.label.slice(0,60)])
    used+=size.encode(line).length+1
    if(used>limit)break
    lines.push(line)
  }
  return lines.join('\n')
}

// A goal such as "Karanlık temayı aç" names no control. MERGEN then looks, acts
// and looks again. Warnings, questions and console work never start that.
export function mayPursue(prompt:string){
  const text=plain(prompt)
  return prompt.length<=300&&!/[\n\r]/.test(prompt)&&text.split(/\s+/).length>1&&!text.includes('?')&&
    !/(?:^|\s)(?:never|don't|do not|not|without|sakin|yapma|tiklama|basma|yazma|silme|acma|kapatma|gonderme|nasil|how|if|eger|neden|why|nerede|where|what|which|hangi|ne|nedir|mi|mu|powershell|cmd|terminal|komut istemi|command prompt|regedit)(?=\s|[.,!]|$)/.test(text)
}

export type Step={kind:'click'|'fill'|'enter'|'down'|'up'|'done'|'none',index?:number|null,text?:string}
// Things that are hard to take back. They run only if the user's own words ask for them.
// The first pattern finds them on a button, the second in the user's request.
const risky:[RegExp,RegExp][]=[
  [/\b(?:sil|silin|kaldir|cope|cop|copu|bosalt|temizle|kaydetme|delete|remove|erase|discard|uninstall|trash|empty|clear|don.?t save)\b/,
    /\b(?:sil|silin|siler|silmek|silebilir|kaldir\w*|cope|cop|copu|bosalt\w*|temizle\w*|kaydetmeden|delet\w*|remov\w*|eras\w*|discard|uninstall|trash|empty|clear|without saving)\b/],
  [/\b(?:satin al|ode|odeme|odemeyi|odemeye|siparis|sepete|abone ol|buy|purchase|pay|payment|checkout|order|subscribe|donate)\b/,
    /\b(?:satin al\w*|ode|oder|odeme\w*|siparis\w*|sepet\w*|abone|buy|purchase|pay|payment|checkout|order|subscribe|donate)\b/],
  [/\b(?:gonder|yayinla|paylas|yanitla|send|publish|post|share|submit|reply|tweet)\b/,
    /\b(?:gonder\w*|yayinla\w*|paylas\w*|yanitla\w*|send|publish|post|share|submit|reply|tweet)\b/],
  [/\b(?:oturumu kapat|cikis|sign out|log ?out|sifirla|bicimlendir|format|reset|restart|shut down|yeniden baslat)\b/,
    /\b(?:oturumu\w*|cikis\w*|sign out|log ?out|sifirla\w*|bicimlendir\w*|format\w*|reset|restart|shut down|yeniden baslat\w*)\b/],
  [/\b(?:kapat|kapa|close|exit|quit)\b/,/\b(?:kapat\w*|kapa|close|exit|quit)\b/],
  [/\b(?:yukle|kur|install|izin ver|allow|kabul et|accept|agree|degistir|replace|overwrite|uzerine yaz)\b/,
    /\b(?:yukle\w*|kur|kurar|kurulum\w*|install|izin ver\w*|allow|kabul\w*|accept|agree|degistir\w*|replace|overwrite|uzerine yaz\w*)\b/],
  // Whatever the window is asking, the user has not seen the question.
  [/\b(?:evet|yes|onayla|confirm)\b/,/\b(?:evet|yes|onayla\w*|confirm)\b/],
]
export const riskyFor=(goal:string,label:string)=>risky.some(([shown,asked])=>shown.test(fold(label))&&!asked.test(fold(goal)))

// Small models mix up a few steps in the same way each time. The meaning is clear,
// so it is put right here. checkStep still judges the result.
export function settle(goal:string,step:Step,item?:Control,last?:{kind:string,item?:Control}):Step{
  if(step.kind==='click'&&item&&!item.clickable&&item.writable&&step.text)return {...step,kind:'fill'}
  // A click only selects a file. Choosing it again, or stopping right after,
  // means that it should open. After that, the same choice adds nothing.
  if(last?.item?.role==='ListItem'&&(step.kind==='done'||step.kind==='click'&&item?.label===last.item.label)){
    if(last.kind==='click'&&/\b(?:ac|acar|acin|open|git|gir)\b/.test(fold(goal))&&related(last.item.label,goal))return {kind:'enter'}
    if(last.kind==='enter')return {kind:'done'}
  }
  return step
}
// Decide in code what the model may do. Its answer is only a suggestion.
export function checkStep(goal:string,step:Step,item?:Control,last?:Control):'ok'|'risky'|'text'|'none'{
  if(step.kind==='enter'){
    if(!last||!/\b(?:ara|arat|bul|ac|git|gir|gonder|search|find|open|go|enter|send|look)\b/.test(fold(goal)))return 'none'
    // Enter opens the selected item, which may be a program.
    if(/^(?:ListItem|TreeItem|DataItem)$/.test(last.role)&&!related(last.label,goal))return 'none'
    return 'ok'
  }
  if(!item)return 'none'
  if(step.kind==='click'){
    if(!item.clickable||!item.label)return 'none'
    return riskyFor(goal,item.label)?'risky':'ok'
  }
  if(step.kind==='fill'){
    if(!item.writable||!step.text?.trim())return 'none'
    // Never type anything the user did not say.
    return fold(goal).includes(fold(step.text))?'ok':'text'
  }
  return (step.kind==='down'||step.kind==='up')&&item.scroll?'ok':'none'
}

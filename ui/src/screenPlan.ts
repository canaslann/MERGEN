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

// Only the user's own text can specify actions. The model chooses from
// a fresh set of accessible controls, never a command or replacement value.
export type Action={kind:'fill'|'click'|'down'|'up'|'focus',label:string,text?:string}
export const fold=(s:string)=>s.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'').replace(/ı/g,'i').trim()

export function parseActions(prompt:string):Action[]{
  if(!prompt.trim()||prompt.length>800||/[\n\r]/.test(prompt))return []
  const values:string[]=[]
  const input=prompt.replace(/[“”]/g,'"').replace(/"([^"]+)"/g,(_,v:string)=>{values.push(v);return '#'+(values.length-1)+'#'})
  if(input.includes('"')||prompt.includes('#'))return []
  const parts=input.split(/\s*(?:;|,?\s+(?:ardından|sonra|ve sonra|ve ardından|ve|and then|then|and)\s+)\s*/iu)
  if(parts.length>6)return []
  const result:Action[]=[]
  for(const part of parts){
    const chunk=fold(part.replace(/[.!?]+$/,'')).replace(/^(?:please|lutfen) /,'')
    if(/(?:^|\s)(?:never|don't|do not|not now|sakin|yapma|tiklama|nasil|how|if|eger)\b/.test(chunk))return []
    const label=(s:string)=>s.replace(/#(\d+)#/g,(_,n)=>values[Number(n)]).trim()
    let m
    if(/^(one getir|focus window|pencereyi one getir)$/.test(chunk))result.push({kind:'focus',label:''})
    else if(/^(?:scroll down|asagi kaydir)$/.test(chunk))result.push({kind:'down',label:''})
    else if(/^(?:scroll up|yukari kaydir)$/.test(chunk))result.push({kind:'up',label:''})
    else if((m=chunk.match(/^(?:click|press|select|tap) (.+)$/))||(m=chunk.match(/^(.+?)(?: dugmesine| butonuna| secenegine|['’](?:y?[ae]|y?[iu]))? (?:tikla|bas|sec)$/))){
      result.push({kind:'click',label:label(m[1])})
    }else if((m=chunk.match(/^(.+?)(?: alanina| kutusuna| kismina)? #(\d+)# (?:yaz|gir)$/))){
      result.push({kind:'fill',label:label(m[1]),text:values[Number(m[2])]})
    }else if((m=chunk.match(/^(?:write|enter|type) #(\d+)# (?:in|into) (.+)$/))){
      result.push({kind:'fill',label:label(m[2]),text:values[Number(m[1])]})
    }else if((m=chunk.match(/^(?:fill|set) (.+?) (?:with|to) #(\d+)#$/))){
      result.push({kind:'fill',label:label(m[1]),text:values[Number(m[2])]})
    }else if(!part.includes('#')&&(m=part.trim().match(/^(?:lütfen )?(.+?) (?:alan[ıi]na|kutusuna|k[ıi]sm[ıi]na) (.+?) (?:yaz|gir)[.!]?$/iu))){
      result.push({kind:'fill',label:fold(m[1]),text:m[2]})
    }else if(!part.includes('#')&&(m=part.trim().match(/^(?:please )?(?:type|enter|write) (.+?) into (.+?)[.!]?$/iu))){
      result.push({kind:'fill',label:fold(m[2]),text:m[1]})
    }else return []
  }
  return result
}
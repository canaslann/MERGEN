import type {Language} from './languages'

function fold(text:string){
  return text.toLowerCase().replace(/i\u0307/g,'i').replace(/ı/g,'i')
}
export function matches(text:string,query:string){
  return fold(text).includes(fold(query.trim()))
}
export function Evidence({text,query,fallback=''}:{text:string,query:string,fallback?:string}){
  const words=query.trim()?[query.trim()]:fallback.match(/[\p{L}\d-]{4,}/gu)?.slice(0,8)||[]
  if(!words.length)return <>{text}</>
  const pattern=words.map(w=>w.replace(/[.*+?^{}$()|[\]\\]/g,'\\$&').replace(/[iıİI]/g,'[iıİI]')).join('|')
  return <>{text.split(new RegExp('('+pattern+')','giu')).map((s,i)=>i%2?<mark key={i}>{s}</mark>:s)}</>
}

export function SourceSearch({language,query,change,count}:{language:Language,query:string,change:(q:string)=>void,count:number}){
  const hint=language==='tr'?'Kaynaklarda ara':'Search sources'
  return <div className="sourceSearch"><input type="search" placeholder={hint} aria-label={hint}
    value={query} onChange={e=>change(e.target.value)}/>
    <small aria-live="polite">{count} {language==='tr'?'sonuç':count===1?'result':'results'}</small>
  </div>
}

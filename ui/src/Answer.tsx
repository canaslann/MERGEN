import {copyText} from './chat'
import {useEffect,useState} from 'react'
import {Check,Copy,Volume2,VolumeX} from 'lucide-react'
import type {Language} from './languages'

function Code({block,copy}:{block:string,copy:string}){
  const [ok,done]=useState(false)
  const body=block.replace(/^[a-zA-Z0-9#+._-]*\r?\n/,'')
  return <pre><button className="icon" title={copy} aria-label={copy} onClick={async()=>{
    if(!await copyText(body))return
    done(true);setTimeout(()=>done(false),1600)
  }}>{ok?<Check/>:<Copy/>}</button><code>{body}</code></pre>
}

// Render only text, emphasis and fenced code. No raw HTML or external resources.
export function Answer({text,copy,web}:{text:string,copy:string,web?:import('./chat').WebResult}){
  function cite(part:string,j:number){
    if(!web)return part
    return <span key={j}>{part.split(/(\[\d+\])/g).map((token,k)=>{
      if(k%2===0)return token
      const index=Number(token.slice(1,-1))-1
      const item=web?.items[index]
      if(!item)return null
      return <button key={k} className="webRef" title={item.title} onClick={e=>{
        const source=e.currentTarget.closest('article')?.querySelectorAll<HTMLDetailsElement>('.webSources details')[index]
        if(!source)return
        source.open=true
        source.querySelector('summary')?.focus({preventScroll:true})
        source.scrollIntoView({block:'nearest'})
      }}>{token}</button>
    })}</span>
  }
  return <>{text.split('```').map((block,i)=>i%2?<Code key={i} block={block} copy={copy}/>:
    <span key={i}>{block.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part,j)=>
      j%2?(part.startsWith('`')?<code key={j}>{part.slice(1,-1)}</code>:<b key={j}>{part.slice(2,-2)}</b>):cite(part,j))}</span>)}</>
}

export function ReadAloud({language,answer}:{language:Language,answer:string}){
  const [speaking,set]=useState(false)
  const [voices,update]=useState<SpeechSynthesisVoice[]>([])
  const synth=window.speechSynthesis
  useEffect(()=>{
    if(!synth)return
    function refresh(){update(synth.getVoices().filter(v=>v.localService))}
    refresh()
    synth.addEventListener('voiceschanged',refresh)
    return ()=>synth.removeEventListener('voiceschanged',refresh)
  },[synth])
  const lang=/[çğıİöşü]|\b(ve|bir|bu|ile|ben|olan|merhaba|ancak)\b/i.test(answer)?'tr':'en'
  const voice=voices.find(v=>v.lang.startsWith(lang))
  if(!voice)return null
  const title=language==='tr'?(speaking?'Okumayı durdur':'Sesli oku'):(speaking?'Stop reading':'Read aloud')
  return <button title={title} aria-label={title} onClick={()=>{
    synth.cancel()
    if(speaking){set(false);return}
    const phrase=new SpeechSynthesisUtterance(answer)
    phrase.voice=voice;phrase.lang=voice.lang
    phrase.onend=phrase.onerror=()=>set(false)
    set(true);synth.speak(phrase)
  }}>{speaking?<VolumeX/>:<Volume2/>}</button>
}

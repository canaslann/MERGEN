import {speechParts,speechText} from './speechText'
import {copyText,rpc} from './chat'
import {useEffect,useRef,useState} from 'react'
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
  function inline(line:string){
    return line.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part,j)=>
      j%2?(part.charCodeAt(0)===96?<code key={j}>{part.slice(1,-1)}</code>:<b key={j}>{part.slice(2,-2)}</b>):cite(part,j))
  }
  function prose(block:string){
    const result=[]
    const lines=block.split(/\r?\n/)
    const cells=(line:string)=>line.trim().replace(/^\||\|$/g,'').split('|').map(s=>s.trim())
    for(let i=0;i<lines.length;){
      const line=lines[i],key=i
      i++
      if(!line.trim())continue
      if(line.includes('|')&&lines[i]?.includes('|')&&cells(lines[i]).every(cell=>/^:?-{3,}:?$/.test(cell))){
        i++
        const rows=[]
        while(i<lines.length&&lines[i].includes('|'))rows.push(cells(lines[i++]))
        result.push(<div className="tableClip" key={key}><table>
          <thead><tr>{cells(line).map((c,n)=><th key={n}>{inline(c)}</th>)}</tr></thead>
          <tbody>{rows.map((r,n)=><tr key={n}>{r.map((c,j)=><td key={j}>{inline(c)}</td>)}</tr>)}</tbody>
        </table></div>)
      }else if(/^#{1,6} /.test(line))result.push(<h3 key={key}>{inline(line.replace(/^#+ +/,''))}</h3>)
      else if(/^> /.test(line))result.push(<blockquote key={key}>{inline(line.slice(2))}</blockquote>)
      else if(/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)){
        const ordered=/^\s*\d/.test(line)
        const Tag=ordered?'ol':'ul'
        const marker=ordered?/^\s*\d+[.)]\s+/:/^\s*[-*+]\s+/
        const items=[line]
        while(i<lines.length&&marker.test(lines[i]))items.push(lines[i++])
        result.push(<Tag key={key} start={ordered?parseInt(line):undefined}>{items.map((v,n)=><li key={n}>{inline(v.replace(marker,''))}</li>)}</Tag>)
      }else result.push(<p key={key}>{inline(line)}</p>)
    }
    return result
  }
  return <>{text.split("```").map((block,i)=>i%2?<Code key={i} block={block} copy={copy}/>:<div className="prose" key={i}>{prose(block)}</div>)}</>
}

export function ReadAloud({language,answer}:{language:Language,answer:string}){
  const [speaking,set]=useState(false)
  const [failed,warn]=useState(false)
  const cancel=useRef<()=>void>(()=>{})
  const tr=language==='tr'
  const lang=/[çğıİöşü]|\b(ve|bir|bu|ile|ben|olan|merhaba|ancak|bugun|kadar)\b/i.test(answer)?'tr':/\b(the|is|are|you|your|this|hello)\b/i.test(answer)?'en':language
  const title=tr?(speaking?'Okumayı durdur':'Sesli oku'):(speaking?'Stop reading':'Read aloud')
  useEffect(()=>{
    const stop=()=>cancel.current()
    for(const event of ['mergen-stop','mergen-quiet','pagehide'])window.addEventListener(event,stop)
    return ()=>{
      for(const event of ['mergen-stop','mergen-quiet','pagehide'])window.removeEventListener(event,stop)
      stop()
    }
  },[])
  async function read(){
    if(speaking){cancel.current();return}
    window.dispatchEvent(new Event('mergen-quiet'))
    const ctx=new AudioContext()
    let stopped=false,finish:(()=>void)|undefined
    const stop=cancel.current=()=>{
      if(stopped)return
      stopped=true;finish?.();void ctx.close();set(false)
    }
    set(true);warn(false)
    try{
      await ctx.resume()
      for(const text of speechParts(speechText(answer,lang))){
        if(stopped)break
        const response=await rpc<{audio:string}>({op:'speak',lang,text})
        if(stopped)break
        const bytes=Uint8Array.from(atob(response.audio),c=>c.charCodeAt(0))
        const buffer=await ctx.decodeAudioData(bytes.buffer)
        if(stopped)break
        const player=ctx.createBufferSource()
        player.buffer=buffer;player.connect(ctx.destination)
        await new Promise<void>(done=>{finish=done;player.onended=()=>done();player.start()})
      }
    }catch{if(!stopped)warn(true)}
    finally{stop()}
  }
  return <><button title={title} aria-label={title} onClick={()=>void read()}>{speaking?<VolumeX/>:<Volume2/>}</button>
    {failed&&<small>{tr?'Ses üretilemedi.':'Speech unavailable.'}</small>}</>
}

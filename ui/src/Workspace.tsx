import {Evidence,matches} from './Evidence'
import {useEffect,useState} from 'react'
import {Brain, FileText, FolderOpen, Pencil, Plus, RefreshCw, Trash2, Cpu, Search, ArrowUp} from 'lucide-react'
import type {Language} from './languages'
import {rpc,type Metrics} from './chat'
import {tools} from './tools'

type Memory={id:number,label:string,value:string,auto:boolean,inactive:boolean}
type Profile={items:Memory[],enabled:boolean,bytes:number}
type Files={files:{path:string,id:string}[],message?:string}
type Docs={hits?:{source:string,text:string}[],answer?:string,indexing?:boolean}
type Models={rows:{id:string,path:string,name?:string,bytes:number}[],loaded?:string,selected?:string,gpu?:number[]}
const bytes=(value:string)=>new TextEncoder().encode(value).length
const mb=(value:number)=>Math.round(value/1048576)+' MB'
const filename=(path:string)=>path.split(/[\\/]/).pop()
export type Page='memory'|'docs'|'model'|'help'
export function Workspace({page,language,stats}:{page:Page,language:Language,stats?:Metrics}) {
  const t=tools[language]
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState<keyof typeof t>()
  const [question,setQuestion]=useState('')
  const [files,setFiles]=useState<Files>()
  const [docs,setDocs]=useState<Docs>()
  const [profile,setProfile]=useState<Profile>()
  const [memorySearch,filterMemories]=useState('')
  const [category,setCategory]=useState('')
  const tr=language==='tr'
  const groups=[['',tr?'Genel':'General'],['Preference',tr?'Tercih':'Preference'],['Relationship',tr?'İlişki':'Relationship'],['Goal',tr?'Hedef':'Goal']]
  const [edit,setEdit]=useState<Partial<Memory>>()
  const [models,setModels]=useState<Models>()
  const [gpu,setGpu]=useState<string[]>([])
  useEffect(()=>{
    if(page!=='model')return
    let live=true
    let timer:number
    async function poll(){
      try{
        const line=await rpc<string>('gpu')
        if(live&&typeof line==='string'&&line.includes(','))setGpu(line.split(',').map(s=>s.trim()))
      }catch{/* Non-NVIDIA installations still show model residency. */}
      if(live)timer=window.setTimeout(poll,3000)
    }
    void poll()
    return ()=>{live=false;clearTimeout(timer)}
  },[page])
  const [path,setPath]=useState('')
  const [id,setId]=useState('')
  const [confirm,setConfirm]=useState<{message:string,run:()=>void}>()
  async function run(work:()=>Promise<void>){
    if(busy)return
    setError(undefined)
    setBusy(true)
    try{await work()}catch(e){
      setError(e==='folder'||e==='permission'?e:e==='engine'?'modelError':e==='duplicate'?'duplicate':e==='length'?'limit':'operation')
    }finally{setBusy(false)}
  }
  function memory(op='memory',data:object={}){
    void run(async()=>{
      setProfile(await rpc<Profile>({op,...data}))
      setEdit(undefined)
    })
  }
  function documents(op='files',arg=''){
    void run(async()=>{
      if(op==='addFile'){
        arg=await rpc<string>('document')
        if(!arg)return
      }
      if(op==='askFile'||op==='searchFile'){
        setDocs(undefined)
        setDocs(await rpc<Docs>({op,arg}))
      }else{
        const next=await rpc<Files>({op,arg})
        if(op==='addFile'&&!next.message?.startsWith('#'))setError('fileError')
        setFiles(next)
        setDocs(undefined)
      }
    })
  }
  function model(op='models',key=''){
    void run(async()=>{
      setModels(await rpc<Models>({op,id:key,path}))
      if(op==='register'){setId('');setPath('')}
    })
  }
  useEffect(()=>{
    if(page==='memory')memory()
    if(page==='docs')documents()
    if(page==='model')model()
  },[page])
  function ask(message:string,action:()=>void){setConfirm({message,run:action})}
  if(confirm)return <div><p>{confirm.message}</p><div className="buttons">
    <button onClick={()=>setConfirm(undefined)}>{t.cancel}</button>
    <button className="danger" onClick={()=>{setConfirm(undefined);confirm.run()}}>{t.confirm}</button></div></div>
  return <fieldset className="work" disabled={busy}>
    {(busy||error)&&<div className={error?'problem':'working'} role="status">{error?t[error]:t.wait}</div>}
    {page==='memory'&&profile&&<>
      <label className="feature"><Brain/><span>{t.auto}<small>{t.autoHint}</small></span>
        <input type="checkbox" role="switch" checked={profile.enabled} onChange={e=>memory('auto',{enabled:e.target.checked})}/></label>
      <div className="meter"><progress max={16384} value={profile.bytes}/><small>{profile.bytes} / 16 384 {t.bytes}</small>
        <button className="soft" onClick={()=>{setCategory('');setEdit({})}}><Plus/>{t.add}</button></div>
      <input className="memorySearch" type="search" aria-label={tr?'Hafızada ara':'Search memory'} placeholder={tr?'Hafızada ara':'Search memory'} value={memorySearch} onChange={e=>filterMemories(e.target.value)}/>
      {edit&&<form onSubmit={e=>{e.preventDefault()
        const label=(category?category+' · ':'')+(edit.label||'').trim()
        if(bytes(label+(edit.value||''))>508||label.length>40)return setError('memoryLimit')
        memory('remember',{...edit,label});filterMemories('')
      }}>
        {!edit.id&&<label>{tr?'Kategori':'Category'}<select value={category} onChange={e=>setCategory(e.target.value)}>
          {groups.map(([key,name])=><option key={key} value={key}>{name}</option>)}
        </select></label>}
        <label>{t.label}<input required maxLength={category?37-category.length:40} readOnly={!!edit.id} placeholder={t.example} value={edit.label||''} onChange={e=>setEdit({...edit,label:e.target.value})}/></label>
        <label>{t.value}<input required placeholder={t.exampleValue} value={edit.value||''} onChange={e=>setEdit({...edit,value:e.target.value})}/></label>
        <div className="buttons"><button type="button" onClick={()=>setEdit(undefined)}>{t.cancel}</button><button className="soft">{t.save}</button></div>
      </form>}
      {profile.items.filter(item=>matches(item.label+' '+item.value,memorySearch)).map(item=><div className="entry" key={item.id}>
        <span><small>{item.label} · {item.inactive?t.inactive:item.auto?t.learned:t.saved}</small>{item.value}</span>
        <button className="icon" aria-label={t.edit} onClick={()=>{setCategory('');setEdit(item)}}><Pencil/></button>
        <button className="icon" aria-label={t.delete} onClick={()=>ask(item.label+' · '+t.forget,()=>memory('forget',{id:item.id}))}><Trash2/></button>
      </div>)}
      {!profile.items.length&&<p>{t.empty}</p>}
      <small>{t.memoryHint}</small>
    </>}
    {page==='docs'&&files&&<>
      <div className="docHead"><small>{t.docsHint}</small><button className="soft" onClick={()=>documents('addFile')}><FolderOpen/>{t.pick}</button></div>
      {files.files.map(file=><div className="entry" key={file.id}>
        <FileText/><span>{filename(file.path)}<small>{file.path}</small></span>
        <button className="icon" title={t.reload} aria-label={t.reload} onClick={()=>void run(async()=>{
          const result=await rpc<Files>({op:'addFile',arg:file.path})
          if(!result.message?.startsWith('#'))setError('fileError')
          setFiles(result);setDocs(undefined)
        })}><RefreshCw/></button>
        <button className="icon" aria-label={t.remove} onClick={()=>ask(filename(file.path)+' · '+t.unindex,()=>documents('dropFile',file.id))}><Trash2/></button>
      </div>)}
      {files.message?.startsWith('#')&&!error&&<small>{t.refreshed}</small>}
      {files.files.length?<form onSubmit={e=>{e.preventDefault();documents('askFile',question.trim())}}>
        <input required aria-label={t.query} placeholder={t.query} value={question} onChange={e=>setQuestion(e.target.value)}/>
        <div className="buttons"><button type="button" disabled={!question.trim()} onClick={()=>documents('searchFile',question.trim())}><Search/>{t.find}</button>
          <button className="soft" disabled={!question.trim()}><ArrowUp/>{t.ask}</button></div>
        <small>{t.notSaved}</small>
      </form>:<p>{t.empty}</p>}
      {docs&&<div className="passage">
        {docs.indexing&&<small>{t.indexing}</small>}
        {docs.answer&&<><strong>{t.answer}</strong><p>{docs.answer}</p></>}
        {docs.hits?.length?<><strong>{t.source}</strong>{docs.hits.map((hit,i)=><details key={i} open={!docs.answer}><summary>[{i+1}] {language==='en'?hit.source.replace('parça','part').replace('(s. ','(p. '):hit.source}</summary><p><Evidence text={hit.text} query="" fallback={question}/></p></details>)}</>:<p>{t.noHits}</p>}
      </div>}
    </>}
    {page==='model'&&models&&<>
      <div className="feature"><Cpu/><span>{models.loaded||t.idle}
        <small>{models.gpu?(models.gpu[0]>0?t.gpu+' · '+mb(models.gpu[0])+' / '+mb(models.gpu[1]):'CPU · '+mb(models.gpu[1])):t.local}</small></span>
        <button className="icon" title={t.reload} aria-label={t.reload} onClick={()=>model()}><RefreshCw/></button>
      </div>
      {gpu.length===4&&<div className="gpu"><small>{gpu[0]}</small>
        <span>GPU · {gpu[1]}%<progress max="100" value={Number(gpu[1])||0}/></span>
        <span>VRAM · {gpu[2]} / {gpu[3]} MiB<progress max={Number(gpu[3])||1} value={Number(gpu[2])||0}/></span>
      </div>}
      <div className="numbers"><span>{t.context}<b>{['qwen-chat','qwen-vision'].includes(models.loaded||'')?'4 096':'2 048'}</b></span><span>{t.reply}<b>{models.loaded==='qwen-chat'?'2 048':'512'}</b></span>
        {stats&&<><span>{t.first}<b>{stats.first??0} ms</b></span><span>{t.total}<b>{(stats.ms/1000).toFixed(1)} s</b></span>
        <span>{language==='tr'?'Ortalama hız':'Average speed'}<b>{(stats.tokens*1000/Math.max(stats.ms,1)).toFixed(1)} token/s</b></span></>}</div>
      <small>{t.modelHint}</small>
      {models.rows.map(item=><div className="modelRow" key={item.id}>
        <strong>{item.id} {item.id===models.selected&&<em>· {t.selected}</em>} <small>{item.bytes?mb(item.bytes):t.missing}</small></strong>
        <details><summary>{item.name||filename(item.path)}</summary><small>{item.path}</small></details>
        <div className="buttons">
          <button onClick={()=>model(item.id===models.selected?'clear':'select',item.id)}>{item.id===models.selected?t.unselect:t.select}</button>
          <button className="soft" disabled={!item.bytes&&models.loaded!==item.id} onClick={()=>model(item.id===models.loaded?'unload':'load',item.id)}>{item.id===models.loaded?t.unload:t.load}</button>
          <button aria-label={t.remove} className="icon" onClick={()=>ask(item.id+' · '+t.removeHint,()=>model('remove',item.id))}><Trash2/></button>
        </div>
      </div>)}
      <button onClick={()=>void run(async()=>setPath(await rpc<string>('model')))}><Plus/>{t.pickModel}</button>
      {path&&<form onSubmit={e=>{e.preventDefault();model('register',id.trim())}}><small>{path}</small>
        <input required aria-label={t.id} placeholder={t.id} value={id} onChange={e=>setId(e.target.value)}/>
        <button className="soft">{t.register}</button></form>}
    </>}
    {page==='help'&&<>
      {[[t.send,'Enter'],[t.newLine,'Shift + Enter'],[t.search,'Ctrl + K'],[t.newChat,'Ctrl + Shift + O'],[t.shortcuts,'/'],[t.stop,'Esc']].map(([name,key])=><div className="entry" key={key}>{name}<kbd>{key}</kbd></div>)}
      <p>{t.tips}</p><small>{t.privacy}</small>
    </>}
  </fieldset>
}

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Folder, Brain, Files, Paperclip, CircleHelp, Gauge, Activity, ArrowUp, BookOpen, Check, ChevronDown, CodeXml, Copy, Cpu, Globe2, Languages, PictureInPicture2,
  Lightbulb, ListChecks, LockKeyhole, MessageSquare, PanelLeft, PenLine, Plus,
  Search, Settings2, ShieldCheck, Square, TextAlignStart, Trash2, X
} from 'lucide-react'
import { labels, languages, type Language } from './languages'
import {Workspace,type Page} from './Workspace'
import {tools} from './tools'
import {desktop, rpc, type Metrics, stream, type Turn, type Chat, type Failure } from './chat'
import {Projects,type Project} from './Projects'
import {Answer,ReadAloud} from './Answer'
import {FileCards,Sources,useAttachments} from './Attachments'
import {Dictation,MicSettings} from './Voice'
import './composer.css'
import { Wave } from './Wave'
import './style.css'
import './workspace.css'

const icons = [Lightbulb, CodeXml, PenLine, Languages, TextAlignStart, ListChecks]
const locales = ['tr','en'] as const
const historyKey = 'mergen.chats.v1'
const mobile = matchMedia('(max-width: 760px)')
type Panel = Page | 'projects' | 'actions' | 'settings' | 'search' | 'library' | 'model' | 'confirm'
type Preferences = {language:Language, mic?:string, name:string,tray?:boolean}
const defaults: Preferences = {language:navigator.language.startsWith('tr') ? 'tr':'en', name:'Can'}

function read<T,>(key:string, fallback:T):T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback }
  catch { return fallback }
}
function blank():Chat { return {id:crypto.randomUUID(),turns:[]} }

function App() {
  const [prefs, setPrefs] = useState(() => read('mergen.preferences',defaults))
  const {language,name} = prefs
  const t = languages[language]
  const u = tools[language]
  const [projects,setProjects]=useState(()=>read<Project[]>('mergen.projects',[]))
  const [hotkeyError,setHotkeyError]=useState(false)
  function storeProjects(items:Project[]){
    save('mergen.projects',items)
    setProjects(items)
  }
  useEffect(()=>{
    if(!desktop)return
    rpc<boolean>(prefs.tray?'trayOn':'trayOff').then(ok=>setHotkeyError(!ok)).catch(()=>setHotkeyError(true))
  },[prefs.tray])
  const [saved,setSaved]=useState<Chat[]>([])
  const [found,setFound]=useState<number[]>([])
  const [capture,setCapture]=useState<boolean>()
  const [chats,setChats] = useState(() => read<Chat[]>(historyKey,[]))
  const [chat,setChat] = useState(blank)
  const [secret,setSecret] = useState(false)
  const [side,setSide] = useState(!mobile.matches)
  const [panel,setPanel] = useState<Panel>()
  const [query,setQuery] = useState('')
  const [remove,setRemove] = useState<Chat>()
  const [text,setText] = useState('')
  const [pending,setPending] = useState<Turn>()
  const [error,setError] = useState<Failure>()
  const [saveError,setSaveError] = useState(false)
  const [copied,setCopied] = useState<number>()
  const controller = useRef<AbortController | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const started = !!(chat.turns.length || pending)

  const archived = desktop && chats.some(c=>c.id===chat.id)
  const tr=language==='tr'
  const [recording,setRecording]=useState('')
  const [device,setDevice]=useState('')
  const attachments=useAttachments(language,desktop,!!pending||archived||!!panel||!!recording,()=>input.current?.focus())
  const hasFiles=attachments.files.length>0
  const attachHint=tr?'Dosyaların hakkında bir soru sor…':'Ask about your files…'
  const stats = chat.turns.at(-1)?.meta
  const titles={...t,...u,projects:language==='tr'?'Projeler':'Projects',confirm:t.confirm,actions:u.shortcuts}
  async function refresh(removeId?:number) {
    try {
      const rows=await rpc<{id:number,title:string,updated:string}[]>({op:removeId?'delete':'history',id:removeId})
      setSaved(rows.map(row=>({...row,id:'db:'+row.id,turns:[]})))
      return true
    } catch {setError('historyError');return false}
  }
  async function resume(item:Chat){
    if (!item.id.startsWith('db:'))return select(item)
    try{
      const turns=await rpc<Turn[]>({op:'open',id:Number(item.id.slice(3))})
      if(!turns.length)throw Error()
      select({...item,turns})
    }catch{setPanel(undefined);setError('historyError')}
  }
  useEffect(()=>{
    if(desktop && !secret)void refresh()
  },[secret])
  useEffect(()=>{
    if(!desktop||secret||panel)return
    let active=true
    rpc<{enabled:boolean}>({op:'memory'}).then(result=>{
      if(active)setCapture(result.enabled)
    }).catch(()=>{if(active)setCapture(undefined)})
    return ()=>{active=false}
  },[secret,panel])
  useEffect(()=>{
    if(!desktop||secret||!query.trim()||panel!=='search')return
    let valid=true
    setFound([])
    const timeout=setTimeout(()=>rpc<number[]>({op:'search',arg:query}).then(ids=>{
      if(valid)setFound(ids)
    }).catch(()=>setError('historyError')),200)
    return ()=>{valid=false;clearTimeout(timeout)}
  },[query,panel,secret])

  function save(key:string,value:unknown) {
    try { localStorage.setItem(key,JSON.stringify(value)) }
    catch { setSaveError(true) }
  }
  function update(change:Partial<Preferences>) {
    const next = {...prefs,...change}
    setPrefs(next)
    save('mergen.preferences',next)
  }
  function store(items:Chat[]) {
    setChats(items)
    save(historyKey,items)
  }
  function open(which:Panel) {
    if(recording)return
    setQuery('')
    setPanel(which)
    if (mobile.matches) setSide(false)
  }
  function select(next=blank(), isPrivate=false) {
    if (controller.current) return
    if(isPrivate&&desktop)void rpc({op:'private'}).catch(()=>setError('engine'))
    window.speechSynthesis?.cancel()
    attachments.reset(next.turns.at(-1)?.meta?.files)
    setRecording('')
    setChat(next)
    setSecret(isPrivate)
    setText('')
    setError(undefined)
    setCopied(undefined)
    setPanel(undefined)
    if (mobile.matches) setSide(false)
    requestAnimationFrame(()=>input.current?.focus())
  }
  useEffect(()=>{
    document.documentElement.lang = language
    document.title = 'MERGEN · ' + (secret ? t.private : t.local)
  },[language,secret])
  useEffect(()=>{
    const resize = () => setSide(!mobile.matches)
    function shortcut(event:KeyboardEvent) {
      if(event.key==='Escape'&&!modal.current?.open){
        if(mobile.matches)setSide(false)
        controller.current?.abort()
      }
      if(event.ctrlKey&&event.shiftKey&&event.key.toLowerCase()==='o'&&!modal.current?.open){
        event.preventDefault()
        select(blank(),document.querySelector('.app.private')!==null)
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase()==='k') {
        event.preventDefault()
        if(!document.querySelector('.app.private, .recording'))open('search')
      }
    }
    function sync(event:StorageEvent) {
      if (event.key === historyKey) setChats(read(historyKey,[]))
      if (event.key === 'mergen.preferences') setPrefs(read('mergen.preferences',defaults))
    }
    mobile.addEventListener('change',resize)
    window.addEventListener('keydown',shortcut)
    window.addEventListener('storage',sync)
    return ()=>{
      mobile.removeEventListener('change',resize)
      window.removeEventListener('keydown',shortcut)
      window.removeEventListener('storage',sync)
    }
  },[])
  useLayoutEffect(()=>{
    if (panel) {
      modal.current?.showModal()
      modal.current?.querySelector<HTMLInputElement>('input[type=search]')?.focus()
    } else modal.current?.close()
  },[panel])
  useLayoutEffect(()=>{
    if (feed.current) feed.current.scrollTop = feed.current.scrollHeight
  },[chat,pending])

  async function send() {
    const question = text.trim()
    if (!question || controller.current || recording || attachments.loading) return
    if(desktop&&question.startsWith('/')){
      const cmd=question.split(/\s/)[0].toLocaleLowerCase('tr')
      const pages:Record<string,Panel>={'/yardım':'help','/help':'help','/':'actions','/durum':'model','/status':'model',
        '/hafıza':'memory','/memory':'memory','/hatırla':'memory','/unut':'memory','/otomatik':'memory',
        '/belge':'docs','/documents':'docs','/geçmiş':'search','/aç':'search','/history':'search',
        '/hafiza':'memory','/hatirla':'memory','/remember':'memory','/forget':'memory','/auto':'memory',
        '/gecmis':'search','/list':'search','/ac':'search','/open':'search'}
      if(['/gizli','/private','/yeni','/new'].includes(cmd))return select(blank(),cmd==='/gizli'||cmd==='/private')
      setText('')
      if(cmd==='/temizle'||cmd==='/clear'){
        if(secret)return select(blank(),true)
        if(chat.id.startsWith('db:')){setRemove(chat);open('confirm')}
        return
      }
      if(cmd==='/sil'||cmd==='/delete')return open(secret?'actions':'search')
      if(cmd==='/oku'||cmd==='/read')return feed.current?.scrollTo({top:0})
      const page=pages[cmd]||'help'
      open(secret&&['docs','memory','search'].includes(page)?'actions':page)
      return
    }
    const abort = new AbortController()
    controller.current = abort
    setError(undefined)
    setText('')
    const files=attachments.files
    setDevice('')
    setPending({question,answer:'',files})
    let answer = ''
    let meta:Metrics|undefined
    let failure:Failure | undefined
    try {
      const result = await stream(question,chat,files,secret,abort.signal,chunk=>{
        answer += chunk
        setPending({question,answer,files})
      },setDevice)
      if(result && 'action' in result){
        controller.current=null
        setPending(undefined)
        switch(result.action){
          case 'private': if(!secret) select(blank(),true); return
          case 'leave': if(secret) select(); return
          case 'new': return select(blank(),secret)
          default: return open(secret?'actions':result.action)
        }
      }
      meta=result
    } catch(e) { failure=e==='history'?'historyError':e==='engine'||e==='length'||e==='busy'||e==='invalidFile'||e==='fileQuestion'?e:'network' }
    if (abort.signal.aborted || failure || !answer) {
      setText(question)
      if (!abort.signal.aborted) setError(failure || 'engine')
    } else {
      const next = {...chat,id:meta?.id?'db:'+meta.id:chat.id,turns:[...chat.turns,{question,answer,meta}]}
      setChat(next)
      if(meta?.id && meta.files)attachments.reset(meta.files)
      if(!secret&&!desktop)store([next,...chats.filter(c=>c.id!==chat.id)])
      if(meta?.id)void refresh()
    }
    controller.current = null
    setPending(undefined)
    requestAnimationFrame(()=>input.current?.focus())
  }

  function starter([title,prompt]:string[],index:number) {
    const Icon = icons[index]
    return <button key={index} disabled={!!pending} onClick={()=>{
      setText(prompt)
      setError(undefined)
      setPanel(undefined)
      requestAnimationFrame(()=>input.current?.focus())
    }}><Icon/>{panel==='library' ? <span>{title}<small>{prompt}</small></span> : title}</button>
  }
  function row(item:Chat) {
    return <div className="row" key={item.id}>
      <button disabled={!!pending} aria-current={item.id===chat.id} title={item.updated} onClick={()=>void resume(item)}>
        <MessageSquare/><span>{item.title||item.turns[0]?.question||t.newChat}</span>
      </button>
      <button className="icon" aria-label={t.remove} disabled={!!pending} onClick={()=>{setRemove(item);open('confirm')}}><Trash2/></button>
    </div>
  }
  function languageSwitch(full=false) {
    return <div className="switch" role="group" aria-label={t.interface}>
      {locales.map(l=><button key={l} lang={l} aria-label={labels[l]} title={labels[l]} aria-pressed={language===l}
        onClick={()=>update({language:l})}>{full? labels[l] : l.toUpperCase()}</button>)}
    </div>
  }
  const matches = [...saved.filter(c=>!query.trim()||found.includes(Number(c.id.slice(3)))), ...chats.filter(c=>c.turns.some(turn=>[turn.question,turn.answer].some(s=>
    s.toLocaleLowerCase(language).includes(query.trim().toLocaleLowerCase(language)))))]
  return <div className={'app'+(secret?' private':'')}>
    {attachments.controls}
    {side && <>
      <button className="shade" aria-label={t.close} onClick={()=>setSide(false)}/>
      <aside>
        <div className="brand"><img src="/mark.svg" alt=""/>MERGEN
          <button className="icon mobile" aria-label={t.close} onClick={()=>setSide(false)}><X/></button>
        </div>
        <nav>
          <button className="new" disabled={!!pending} onClick={()=>select(blank(),secret)}><Plus/>{t.newChat}</button>
          <button disabled={secret||!!pending} onClick={()=>open('search')}><Search/>{t.search}<kbd>Ctrl K</kbd></button>
          <button aria-pressed={secret} disabled={!!pending} onClick={()=>select(blank(),!secret)}><LockKeyhole/>{secret?t.leave:t.private}</button>
          {desktop&&<><h3>{u.tools}</h3>
            <button disabled={secret||!!pending} onClick={()=>open('projects')}><Folder/>{titles.projects}</button>
            <button disabled={secret||!!pending} onClick={()=>open('memory')}><Brain/>{u.memory}</button>
            <button disabled={secret||!!pending} onClick={()=>open('docs')}><Files/>{u.docs}</button>
            <button disabled={!!pending} onClick={()=>open('model')}><Cpu/>{u.model}</button>
          </>}
          <button onClick={()=>open('library')}><BookOpen/>{t.library}</button>
        </nav>
        <h3>{secret?t.private:t.history}</h3>
        <section className="recent">{secret?<small>{u.privateHint}</small>:<>
          {saved.map(row)}
          {desktop&&chats.length>0&&<h3>{u.archive}</h3>}
          {chats.map(row)}
          {!chats.length&&!saved.length&&<small><MessageSquare/>{t.empty}</small>}
        </>}</section>
        {desktop&&<button className="support" onClick={()=>open('help')}><CircleHelp/>{u.help}</button>}
        <button className="profile" onClick={()=>open('settings')} aria-label={t.settings}>
          <b>{(name.trim()[0] || 'M').toLocaleUpperCase(language)}</b>
          <span>{name.trim() || 'MERGEN'}<small>{t.settings}</small></span><Settings2/>
        </button>
      </aside>
    </>}
    <main>
      <header>
        <button className="icon" aria-label={t.menu} aria-expanded={side} onClick={()=>setSide(!side)}><PanelLeft/></button>
        <i/>
        <button className="model" disabled={!!pending} onClick={()=>open('model')}>Qwen3 4B <ChevronDown/></button>
        <button className="status" disabled={!!pending} onClick={()=>open('model')}><span/>{t.local}</button>
        {desktop&&<button className="icon compact" disabled={!!pending} title={tr?'Küçük pencere / tam görünüm':'Toggle compact window'} aria-label={tr?'Pencere boyutunu değiştir':'Toggle compact window'} onClick={()=>void rpc('compact')}><PictureInPicture2/></button>}
        <Globe2/>{languageSwitch()}
      </header>
      <div className={started?'workspace live':'workspace'}>
        {!started ? <div className="welcome">
          {secret?<LockKeyhole className="lock"/>:<Wave/>}
          <h1>{secret?t.private:<>{t.hello}{name.trim() && <>, <em>{name.trim()}</em></>}.</>}</h1>
          <p>{secret?t.privateInfo:t.subtitle}</p>
        </div> : <>
          {secret && <div className="notice"><LockKeyhole/>{t.private}<button disabled={!!pending} onClick={()=>select(blank(),true)}>{u.clear}</button></div>}
          <div className="feed" ref={feed} role="log">
            {[...chat.turns,...(pending?[pending]:[])].map(({question,answer,meta,files},i)=>
              <article key={i}>
                <FileCards language={language} files={files||meta?.files||[]} use={!secret&&meta?.files&&!meta.unsaved&&!pending&&attachments.files.length<4?file=>{
                  if(!attachments.files.some(a=>a.key===file.key))attachments.reset([...attachments.files,file])
                  input.current?.focus()
                }:undefined}/>
                <div className="question" aria-label={t.you}>{question}</div>
                <strong><img src="/mark.svg" alt=""/>MERGEN</strong>
                <div className="answer">{answer?<Answer copy={t.copy} text={answer.replace(/\n\[Yanıt uzunluk sınırına ulaştı\.\]$/, '\n['+t.limit+']')}/>:<small>{device?(tr?'Model yükleniyor… ':'Loading model… ')+device:t.loading}</small>}</div>
                {meta?.sources&&<Sources sources={meta.sources} language={language}/>}
                {i<chat.turns.length && <div className="meta"><button className="icon" title={copied===i?t.copied:t.copy} aria-label={t.copy} onClick={async()=>{
                  await navigator.clipboard.writeText(answer)
                  setCopied(i)
                  setTimeout(()=>setCopied(undefined),1600)
                }}>{copied===i?<Check/>:<Copy/>}</button>
                  {desktop&&<ReadAloud language={language} answer={answer}/>}
                  {meta&&<>
                    {meta.unsaved&&<small><LockKeyhole/>{u.unsaved}</small>}
                    {meta.changed&&<button onClick={()=>open('memory')}><Brain/>{u.memoryUpdated}</button>}
                    {meta.source&&<button onClick={()=>void resume({id:'db:'+meta.source,turns:[]})}>{u.reused} #{meta.source}</button>}
                    {meta.tokens>0&&<button title={u.performance} onClick={()=>open('model')}><Activity/>{meta.tokens} token · {(meta.ms/1000).toFixed(1)} s</button>}
                  </>}
                </div>}
              </article>)}
          </div>
        </>}
        <section className="compose">
          {(error || saveError) && <div role="alert">{error?t[error]:t.saveError}</div>}
          {archived?<div className="archive">{u.archiveHint}<button className="soft" onClick={()=>select()}>{t.newChat}</button></div>:<div className="box">
            {!pending&&attachments.cards}
            <textarea ref={input} rows={2} readOnly={!!pending} placeholder={hasFiles?attachHint:t.placeholder} aria-label={t.placeholder}
              value={text} onChange={e=>{setText(e.target.value);setError(undefined)}} onKeyDown={e=>{
                if(e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault();void send() }
              }}/>
            <div className="actions">
              {desktop&&<button className="icon" disabled={!!pending} title={u.shortcuts} aria-label={u.shortcuts} onClick={()=>open('actions')}><Plus/></button>}
              {desktop&&<button className="icon" disabled={!!pending||!!recording} title={attachments.title} aria-label={attachments.title} onClick={attachments.pick}><Paperclip/></button>}
              {!desktop&&<button className="icon" title={t.library} aria-label={t.library} onClick={()=>open('library')}><BookOpen/></button>}

              {desktop&&!secret&&!hasFiles&&capture!==undefined&&<button className={'capture'+(capture?' enabled':'')} title={u.auto} disabled={!!pending} onClick={()=>open('memory')}>
                <Brain/>{u.auto} · {language==='tr'?(capture?'Açık':'Kapalı'):(capture?'On':'Off')}
              </button>}
              {desktop&&<Dictation key={chat.id} id={prefs.mic||''} mode={recording} change={setRecording} lang={language} disabled={!!pending} append={words=>{
                setText(old=>(old.trimEnd()?old.trimEnd()+' ':'')+words)
                input.current?.focus()
              }}/>}
              {pending?<button className="send"  aria-label={t.stop} onClick={()=>controller.current?.abort()}><Square/></button>:
                <button className="send" aria-label={t.send} disabled={!text.trim()||attachments.loading||!!recording} onClick={send}><ArrowUp/></button>}
            </div>
          </div>}
          {hasFiles&&!pending&&<div className="fileHint">
            <small>{secret?(tr?'Ekler bu oturumda kalır.':'Files stay in this session.'):(tr?'Eklerin metni bu sohbette saklanır.':'File text is saved in this chat.')}</small>
            <button disabled={attachments.loading} onClick={()=>{setText(tr?'Eklediğim dosyaların önemli noktalarını özetle.':'Summarize the key points of the attached files.');input.current?.focus()}}>{tr?'Özetle':'Summarize'}</button>
            <button onClick={()=>attachments.reset()}>{tr?'Ekleri kaldır':'Clear files'}</button>
          </div>}
          {!started && !secret && !hasFiles && <div className="chips"  aria-label={t.prompts}>{t.starters.slice(0,4).map(starter)}</div>}
        </section>
      </div>
      <footer><ShieldCheck/>{t.device} · Qwen3 4B</footer>
    </main>
    <dialog ref={modal} onCancel={()=>setPanel(undefined)} className={desktop&&['docs','model','memory'].includes(panel||'')?'wide':''} aria-labelledby="panelTitle"  onClick={e=>{if(e.target===modal.current)setPanel(undefined)}}>
      <div className="panel">
        <h2 id="panelTitle">{panel && (titles[panel])}<button className="icon" aria-label={t.close} onClick={()=>setPanel(undefined)}><X/></button></h2>
        {desktop&&(panel==='model'||panel==='docs'||panel==='memory'||panel==='help')&&<Workspace key={panel} page={panel} language={language} stats={stats}/>}
        {panel==='projects'&&<Projects language={language} items={projects} chats={saved} save={storeProjects} open={resume}/>}
        {panel==='actions'&&<div className="library">
          <button onClick={()=>{setPanel(undefined);attachments.pick()}}><Paperclip/>{attachments.title}</button>
          {!secret&&<>
            <button onClick={()=>open('docs')}><Files/>{u.docs}</button>
            <button onClick={()=>open('memory')}><Brain/>{u.memory}</button>
          </>}
          <button onClick={()=>open('library')}><BookOpen/>{t.library}</button>
          {started&&<button onClick={()=>{setText(u.summarize);setPanel(undefined)}}><ListChecks/>{u.summary}</button>}
          <button onClick={()=>open('model')}><Gauge/>{u.performance}</button>
          <button onClick={()=>open('help')}><CircleHelp/>{u.help}</button>
        </div>}
        {panel==='settings' && <>
          <div className="setting">{t.interface}{languageSwitch(true)}</div>
          <small>{tr?'Bu seçenek yalnızca menüleri değiştirir. MERGEN yazdığın dilde yanıt verir.':'This setting changes menus only. MERGEN replies in the language of your message.'}</small>
          {desktop&&<MicSettings id={prefs.mic||''} lang={language} choose={mic=>update({mic})}/>}
          <label className="setting">{t.name}<input value={name} maxLength={24} onChange={e=>update({name:e.target.value})}/></label>
          {desktop&&<div className="work"><label className="feature">
            <span>{language==='tr'?'Hızlı erişim':'Quick access'}<small>{language==='tr'?'Küçültünce sistem tepsisine al. Ctrl + Alt + M ile göster.':'Minimize to the system tray. Press Ctrl + Alt + M to show.'}</small></span>
            <input type="checkbox" role="switch" checked={!!prefs.tray} onChange={e=>update({tray:e.target.checked})}/>
          </label>{hotkeyError&&<small>{language==='tr'?'Kısayol kullanılamıyor.':'Shortcut unavailable.'}</small>}</div>}
          <p>{desktop?u.privacy:t.storage}</p>
          <button className="primary" onClick={()=>setPanel(undefined)}>{t.done}</button>
        </>}
        {panel==='library' && <div className="library">{t.starters.map(starter)}</div>}
        {!desktop&&panel==='model' && <><strong><Cpu/>Qwen3 4B Instruct · qwen-fast</strong><p>{t.offline}</p><p>{t.storage}</p></>}
        {panel==='search' && <>
          <input type="search" aria-label={t.search} placeholder={t.search} value={query} onChange={e=>setQuery(e.target.value)}/>
          {matches.length ? matches.map(row) : <p>{(chats.length||saved.length)?t.noMatch:t.empty}</p>}
        </>}
        {panel==='confirm' && remove && <>
          <p>{t.irreversible}</p>
          <div className="buttons"><button onClick={()=>setPanel(undefined)}>{t.cancel}</button>
            <button className="danger" onClick={async()=>{
              if(remove.id.startsWith('db:')){
                if(!await refresh(Number(remove.id.slice(3)))){setPanel(undefined);return}
              }else store(chats.filter(c=>c.id!==remove.id))
              if(projects.some(p=>p.chats.includes(remove.id)))storeProjects(projects.map(p=>({...p,chats:p.chats.filter(id=>id!==remove.id)})))
              if (remove.id===chat.id) select()
              setRemove(undefined)
              setPanel(undefined)
            }}>{t.remove}</button>
          </div>
        </>}
      </div>
    </dialog>
  </div>
}
createRoot(document.getElementById('root')!).render(<App/>)

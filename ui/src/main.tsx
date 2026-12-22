import {LocalFiles} from './LocalFiles'
import {Permissions} from './Permissions'
import {stopTools,copyText,reviewPlan,actionName} from './chat'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Folder, Brain, Files, Paperclip, CircleHelp, Gauge, GitBranch, RotateCcw, Pencil, Activity, ArrowDown, ArrowUp, Undo2, BookOpen, Check, ChevronDown, CodeXml, Copy, Cpu, Globe2, Languages, PictureInPicture2,
  Lightbulb, ListChecks, LockKeyhole, MessageSquare, PanelLeft, PenLine, Plus,
  Search, Settings2, ShieldCheck, Square, TextAlignStart, Trash2, X
} from 'lucide-react'
import { labels, languages, type Language } from './languages'
import {Workspace,type Page} from './Workspace'
import {tools} from './tools'
import {desktop, rpc, type WebMode,type Attachment,type Metrics, stream, type Turn, type Chat, type Failure, type Progress } from './chat'
import {Projects,type Project} from './Projects'
import {Answer,ReadAloud} from './Answer'
import {FileCards,Sources,useAttachments} from './Attachments'
import {ComparisonTable} from './Comparison'
import {Dictation,MicSettings,type Transcript} from './Voice'
import './composer.css'
import {WebSources} from './Web'
import { Wave } from './Wave'
import './style.css'
import './workspace.css'
import './assistant.css'
import './studio.css'
import {Ellipsis,Pin,PinOff,SquarePen,Layers,FolderOpen} from 'lucide-react'
import {LiveVoice} from './LiveVoice'
import {ScreenDesk} from './ScreenDesk'
import {Routines,namedTask} from './Routines'
import type {Step} from './intent'
import {AudioLines,Monitor,AlarmClock} from 'lucide-react'

const icons = [Lightbulb, CodeXml, PenLine, Languages, TextAlignStart, ListChecks]
const locales = ['tr','en'] as const
const historyKey = 'mergen.chats.v1'
const mobile = matchMedia('(max-width: 760px)')
type Panel = Page | 'disk' | 'projects' | 'actions' | 'settings' | 'search' | 'library' | 'model' | 'confirm'
type Preferences = {web?:WebMode,language:Language, mic?:string, name:string,tray?:boolean}
const defaults: Preferences = {language:navigator.language.startsWith('tr') ? 'tr':'en', name:'Can'}

function read<T,>(key:string, fallback:T):T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback }
  catch { return fallback }
}
function blank():Chat { return {id:crypto.randomUUID(),turns:[]} }

function App() {
  const [screenQuery,seed]=useState('')
  const [liveVoice,talk]=useState(false)
  const [dock,dockTo]=useState<''|'screen'|'tasks'>('')
  useEffect(()=>{
    const stop=()=>{talk(false);dockTo('')}
    window.addEventListener('mergen-stop',stop)
    return ()=>window.removeEventListener('mergen-stop',stop)
  },[])
  const [prefs, setPrefs] = useState(() => read('mergen.preferences',defaults))
  const {language,name} = prefs
  const t = languages[language]
  const u = tools[language]
  const [homeProject,chooseProject]=useState<string>()
  const [pins,setPins]=useState(()=>read<string[]>('mergen.pinned',[]))
  const [aliases,setAliases]=useState(()=>read<Record<string,string>>('mergen.titles',{}))
  const [menu,showMenu]=useState<string>()
  const [renaming,rename]=useState<string>()
  const [toolsOpen,expandTools]=useState(false)
  useEffect(()=>{
    const dismiss=(e:PointerEvent)=>{if(!(e.target as HTMLElement).closest('.row')){showMenu(undefined);rename(undefined)}}
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'){showMenu(undefined);rename(undefined)}}
    window.addEventListener('pointerdown',dismiss)
    window.addEventListener('keydown',escape)
    return ()=>{window.removeEventListener('pointerdown',dismiss);window.removeEventListener('keydown',escape)}
  },[])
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
  const [review,setReview]=useState<{before:string,after:string,other?:string,language:string}>()
  const [away,setAway]=useState(false)
  const follow=useRef(true)
  const [pending,setPending] = useState<Turn>()
  const [error,setError] = useState<Failure>()
  const [saveError,setSaveError] = useState(false)
  const [copied,setCopied] = useState<number>()
  const controller = useRef<AbortController | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const modal = useRef<HTMLDialogElement>(null)
  const feed = useRef<HTMLDivElement>(null)
  const [halted,halt]=useState(false)
  useEffect(()=>{
    if(!desktop)return
    const sync=(e:Event)=>halt((e as CustomEvent).detail)
    const emergency=()=>{
      void stopTools().then(()=>{
        halt(true)
        window.dispatchEvent(new Event('mergen-refresh'))
      }).catch(()=>setError('permission'))
      controller.current?.abort()
    }
    void rpc<{paused:boolean}>({op:'permissions'}).then(p=>halt(p.paused)).catch(()=>{})
    window.addEventListener('mergen-emergency',emergency)
    window.addEventListener('mergen-policy',sync)
    return ()=>{
      window.removeEventListener('mergen-emergency',emergency)
      window.removeEventListener('mergen-policy',sync)
    }
  },[])
  const started = !!(chat.turns.length || pending)

  const archived = desktop && chats.some(c=>c.id===chat.id)
  const tr=language==='tr'
  const waveActivity=useRef({lastKey:-Infinity,volume:0})
  const [recording,setRecording]=useState('')
  const [device,setDevice]=useState('')
  const [analysisOverride,setAnalysis]=useState<boolean>()
  const [compareOverride,setCompare]=useState<boolean>()
  const analysis=analysisOverride??/(?:özetle|ozetle|summari[sz]e|full document analysis|tüm belgeyi analiz)/i.test(text)
  const [progress,setProgress]=useState<Progress>()
  const attachments=useAttachments(language,desktop,!!pending||archived||!!panel||!!recording,()=>input.current?.focus())
  const hasFiles=attachments.files.length>0
  const [detail,setDetail]=useState(false)
  const web:WebMode=(!desktop||secret||hasFiles)?'off':prefs.web||'auto'
  const visual=attachments.files.some(f=>f.vision)
  useEffect(()=>{if(!visual)setDetail(false)},[visual])
  const canCompare=!visual&&attachments.files.length>=2
  const [forking,setForking]=useState(false)
  const [retry,setRetry]=useState(false)
  const [origin,setOrigin]=useState<string>()
  const projectItems=secret?[]:projects.filter(p=>p.id===homeProject||p.chats.includes(origin||chat.id))
  const project=projectItems.map(p=>p.context?.trim()?p.name+' — '+p.context.trim():'').filter(Boolean).join('\n')
  const actions=tr?{auto:'Otomatik',fast:'Hızlı',thinking:'Düşünme',vision:'Görsel',edit:'Düzenle ve dallandır',again:'Yeniden yanıtla',fork:'Buradan dallandır'}:
    {auto:'Auto',fast:'Fast',thinking:'Thinking',vision:'Vision',edit:'Edit in new branch',again:'Regenerate',fork:'Branch from here'}
  const compare=canCompare&&(compareOverride??/(karşılaştır|karsilastir|farkları|farklari|kıyasla|\bcompare\b|\bdifferences\b|\bcontrast\b)/i.test(text))
  useEffect(()=>{if(!canCompare)setCompare(undefined)},[canCompare])
  useEffect(()=>{if(!hasFiles)setAnalysis(undefined)},[hasFiles])
  const attachHint=tr?'Dosyaların hakkında bir soru sor…':'Ask about your files…'
  const stats = chat.turns.at(-1)?.meta
  const titles={...t,...u,disk:tr?'Dosya yöneticisi':'File manager',projects:language==='tr'?'Projeler':'Projects',confirm:t.confirm,actions:u.shortcuts}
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
    talk(false);dockTo('')
    if(recording)return
    setQuery('')
    setPanel(which)
    if (mobile.matches) setSide(false)
  }
  function select(next=blank(), isPrivate=false) {
    if (controller.current) return
    talk(false);dockTo('')
    if(isPrivate&&desktop)void rpc({op:'private'}).catch(()=>setError('engine'))
    window.speechSynthesis?.cancel()
    attachments.reset(next.turns.at(-1)?.meta?.files)
    setCompare(undefined)
    setAnalysis(undefined)
    setRecording('')
    setReview(undefined)
    follow.current=true
    setAway(false)
    setOrigin(undefined)
    chooseProject(undefined)
    showMenu(undefined);rename(undefined)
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
      if(event.ctrlKey&&event.shiftKey&&event.key.toLowerCase()==='x'&&desktop){
        event.preventDefault()
        window.dispatchEvent(new Event('mergen-emergency'))
        return
      }
      if(event.key==='Escape'&&!modal.current?.open&&!document.querySelector('dialog.panel[open]')){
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
    if (feed.current&&follow.current) feed.current.scrollTop = feed.current.scrollHeight
  },[chat,pending])

  function insertSpeech(result:Transcript){
    const box=input.current
    if(!box)return
    const before=box.value
    const left=before.slice(0,box.selectionStart)
    const right=before.slice(box.selectionEnd)
    const prefix=left&& !/\s$/.test(left)?left+' ':left
    const suffix=right&&!/^[\s.,!?;:]/.test(right)?' '+right:right
    const after=prefix+result.text+suffix
    setText(after)
    setReview({before,after,language:result.language,other:result.alternative?prefix+result.alternative+suffix:undefined})
    requestAnimationFrame(()=>{
      box.focus()
      const end=prefix.length+result.text.length
      box.setSelectionRange(end,end)
    })
  }
  const fileBytes=hasFiles?new TextEncoder().encode(text.trim()).length:0
  const tooLong=fileBytes>480
  // A branch always preserves its source. Never copy off-the-record turns.
  async function fork(index:number,kind:'edit'|'again'|'fork'){
    if(forking||recording||pending||secret||text||attachments.loading)return
    const item=chat.turns[index]
    const turns=chat.turns.slice(0,index+Number(kind==='fork')).filter(t=>!t.meta?.unsaved)
    const db=desktop&&chat.id.startsWith('db:')
    const id=Number(chat.id.slice(3))
    setForking(true)
    try{
      let files:Attachment[]=[]
      if(db&&kind!=='fork'&&item.meta?.files){
        for(const f of item.meta.files){
          const inherited=turns.some(t=>t.meta?.files?.some(file=>file.key===f.key))
          files.push(inherited?f:await rpc<Attachment>({op:'reuseFile',id,key:f.key}))
        }
      }
      const next={...blank(),turns}
      if(db&&turns.length){
        const branch=await rpc<{id:number}>({op:'branch',id,count:turns.length})
        next.id='db:'+branch.id
        await refresh()
      }else if(!desktop&&turns.length)store([next,...chats])
      select(next)
      if(db&&turns.length)storeProjects(projects.map(p=>p.chats.includes(chat.id)?{...p,chats:[...p.chats,next.id]}:p))
      else if(db)setOrigin(chat.id)
      if(kind!=='fork'){
        attachments.reset(files)
        setText(item.question)
        setCompare(!!item.meta?.comparison)
        setAnalysis(!!item.meta?.sources?.some(s=>s.sections))
        setRetry(kind==='again')
      }
    }catch{setError('historyError')}
    finally{setForking(false)}
  }
  useEffect(()=>{
    if(retry){setRetry(false);void send(true)}
  },[retry])
  async function send(regenerate=false,provided?:string,steps?:Step[],spoken=false):Promise<string|undefined> {
    let question = (provided??text).trim()
    if (forking || !question || controller.current || recording || attachments.loading) return
    if(tooLong){setError('fileQuestion');return}
    setReview(undefined)
    follow.current=true
    setAway(false)
    if(provided&&question.startsWith('/'))return
    const task=desktop&&!secret&&!halted&&!hasFiles&&!regenerate&&(!provided||spoken)?namedTask(question):undefined
    if(task===null){talk(false);dockTo('tasks');return}
    if(task){
      const guard=controller.current=new AbortController()
      const preview=[task.title,task.prompt,...(task.steps||[]).map(step=>actionName(step.op,tr)+' · '+(step.app||step.path||step.command||''))]
      const approved=await reviewPlan(preview.join('\n'),guard.signal,tr)
      controller.current=null
      if(!approved||guard.signal.aborted)return
      question=task.prompt
      steps=task.steps
      provided=question
      if(question.startsWith('/'))return
    }
    const screenRequest=question.match(/^(?:ekranda|ekranımda|ekranda şunu yap|on screen|in this window)[,:]?\s+(.+)/iu)
    if(desktop&&!regenerate&&!hasFiles&&!halted&&screenRequest){
      talk(false);seed(screenRequest[1]);dockTo('screen');setText('');return
    }
    if(!provided&&!regenerate&&desktop&&!hasFiles&&!halted&&/^(ekranımı gör|ekranı incele|ekran yardımı|see my screen|screen assistance)[.!]?$/iu.test(question)){
      talk(false);seed('');dockTo('screen');setText('');return
    }
    if(desktop&&question.startsWith('/')){
      const cmd=question.split(/\s/)[0].toLocaleLowerCase('tr')
      const pages:Record<string,Panel>={'/yardım':'help','/help':'help','/':'actions','/durum':'model','/status':'model',
        '/hafıza':'memory','/memory':'memory','/hatırla':'memory','/unut':'memory','/otomatik':'memory',
        '/dosyalar':'disk','/files':'disk','/belge':'docs','/documents':'docs','/geçmiş':'search','/aç':'search','/history':'search',
        '/hafiza':'memory','/hatirla':'memory','/remember':'memory','/forget':'memory','/auto':'memory',
        '/gecmis':'search','/list':'search','/ac':'search','/open':'search'}
      if(['/gizli','/private','/yeni','/new'].includes(cmd)){select(blank(),cmd==='/gizli'||cmd==='/private');return}
      setText('')
      if(cmd==='/temizle'||cmd==='/clear'){
        if(secret){select(blank(),true);return}
        if(chat.id.startsWith('db:')){setRemove(chat);open('confirm')}
        return
      }
      if(cmd==='/sil'||cmd==='/delete'){open(secret?'actions':'search');return}
      if(cmd==='/oku'||cmd==='/read'){feed.current?.scrollTo({top:0});return}
      const page=pages[cmd]||'help'
      open(secret&&['docs','memory','search'].includes(page)?'actions':page)
      return
    }
    const abort = new AbortController()
    controller.current = abort
    setError(undefined)
    setText('')
    const files=attachments.files
    const full=!!files.length && !visual&&analysis&&!compare
    setProgress(full||compare?{phase:'scan',percent:0}:undefined)
    setDevice('')
    setPending({question,answer:'',files})
    let answer = ''
    let meta:Metrics|undefined
    let failure:Failure | undefined
    try {
      const result = await stream(question,chat,files,secret,abort.signal,chunk=>{
        answer += chunk
        setPending({question,answer,files})
      },setDevice,full,compare,p=>{setDevice('');setProgress(p)},
        {steps,spoken,web,lang:language,detail:visual&&detail,regenerate,project:project?new TextDecoder().decode(new TextEncoder().encode(project).slice(0,316)):undefined})
      if(result && 'action' in result){
        controller.current=null
        setPending(undefined)
        switch(result.action){
          case 'private': if(!secret) select(blank(),true); return
          case 'leave': if(secret) select(); return
          case 'new': {select(blank(),secret);return}
          default: {open(secret?'actions':result.action);return}
        }
      }
      meta=result
    } catch(e) { failure=e==='history'?'historyError':e==='permission'||e==='engine'||e==='length'||e==='busy'||e==='invalidFile'||e==='fileQuestion'?e:'network' }
    if (abort.signal.aborted || failure || !answer) {
      if(!spoken)setText(question)
      if (!abort.signal.aborted) setError(failure || 'engine')
    } else {
      const next = {...chat,id:meta?.id?'db:'+meta.id:chat.id,turns:[...chat.turns,{question,answer,meta}]}
      if(homeProject&&meta?.id){
        storeProjects(projects.map(p=>p.id===homeProject&&!p.chats.includes(next.id)?{...p,chats:[...p.chats,next.id]}:p))
        chooseProject(undefined)
      }
      if(origin&&meta?.id){
        storeProjects(projects.map(p=>p.chats.includes(origin)?{...p,chats:[...p.chats,next.id]}:p))
        setOrigin(undefined)
      }
      setChat(next)
      setCompare(undefined)
      setAnalysis(undefined)
      if(meta?.id && meta.files)attachments.reset(meta.files)
      if(!secret&&!desktop)store([next,...chats.filter(c=>c.id!==chat.id)])
      if(meta?.id)void refresh()
    }
    controller.current = null
    setPending(undefined)
    if(!spoken)requestAnimationFrame(()=>input.current?.focus())
    return !failure&&!abort.signal.aborted?answer:undefined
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
  function projectChat(id:string){
    if(controller.current||recording||secret)return
    select(blank());chooseProject(id)
    requestAnimationFrame(()=>input.current?.focus())
  }
  function row(item:Chat) {
    const title=aliases[item.id]||item.title||item.turns[0]?.question||t.newChat
    const pinned=pins.includes(item.id)
    const trigger=tr?'Sohbet seçenekleri':'Chat options'
    return <div className="row" key={item.id}>
      {renaming===item.id?<form className="renameChat" onSubmit={e=>{
        e.preventDefault()
        const name=String(new FormData(e.currentTarget).get('name')).trim()
        if(name){
          const titles={...aliases,[item.id]:name}
          setAliases(titles);save('mergen.titles',titles)
        }
        rename(undefined)
      }}><input name="name" autoFocus onFocus={e=>e.target.select()} aria-label={tr?'Sohbet adı':'Chat name'} defaultValue={title} maxLength={90}/><button><Check/></button></form>:<>
        <button disabled={!!pending} aria-current={item.id===chat.id} title={title} onClick={()=>void resume(item)}>
          {pinned&&<Pin/>}<span>{title}</span>
        </button>
        <button className="icon more" aria-expanded={menu===item.id} aria-label={trigger} disabled={!!pending} onClick={()=>showMenu(menu===item.id?undefined:item.id)}><Ellipsis/></button>
        {menu===item.id&&<div className="rowMenu">
          <button onClick={()=>{rename(item.id);showMenu(undefined)}}><Pencil/>{tr?'Yeniden adlandır':'Rename'}</button>
          <button onClick={()=>{
            const next=pinned?pins.filter(id=>id!==item.id):[item.id,...pins]
            setPins(next);save('mergen.pinned',next);showMenu(undefined)
          }}>{pinned?<PinOff/>:<Pin/>}{pinned?(tr?'Sabitlemeyi kaldır':'Unpin'):(tr?'Sabitle':'Pin')}</button>
          <button className="removeRow" onClick={()=>{showMenu(undefined);setRemove(item);open('confirm')}}><Trash2/>{t.remove}</button>
        </div>}
      </>}
    </div>
  }
  function languageSwitch(full=false) {
    return <div className="switch" role="group" aria-label={t.interface}>
      {locales.map(l=><button key={l} lang={l} aria-label={labels[l]} title={labels[l]} aria-pressed={language===l}
        onClick={()=>update({language:l})}>{full? labels[l] : l.toUpperCase()}</button>)}
    </div>
  }
  const matches = [...saved.filter(c=>!query.trim()||aliases[c.id]?.toLocaleLowerCase(language).includes(query.trim().toLocaleLowerCase(language))||found.includes(Number(c.id.slice(3)))), ...chats.filter(c=>aliases[c.id]?.toLocaleLowerCase(language).includes(query.trim().toLocaleLowerCase(language))||c.turns.some(turn=>[turn.question,turn.answer].some(s=>
    s.toLocaleLowerCase(language).includes(query.trim().toLocaleLowerCase(language)))))]
  return <div className={'app'+(secret?' private':'')}>
    {attachments.controls}
    {side && <>
      <button className="shade" aria-label={t.close} onClick={()=>setSide(false)}/>
      <aside>
        <div className="brand"><img src="/mark.svg" alt=""/>Mergen
          <button className="icon mobile" aria-label={t.close} onClick={()=>setSide(false)}><X/></button>
        </div>
        <nav>
          <button className="new" disabled={!!pending} onClick={()=>select(blank(),secret)}><SquarePen/>{t.newChat}</button>
          <button disabled={secret||!!pending} onClick={()=>open('search')}><Search/>{t.search}<kbd>Ctrl K</kbd></button>
          <button aria-pressed={secret} disabled={!!pending} onClick={()=>select(blank(),!secret)}><LockKeyhole/>{secret?t.leave:t.private}</button>
          {desktop&&<>
            <button disabled={secret||!!pending} onClick={()=>open('projects')}><FolderOpen/>{titles.projects}</button>
            <button aria-expanded={toolsOpen} onClick={()=>expandTools(!toolsOpen)}><Layers/>{tr?'Araçlar':'Tools'}<ChevronDown className="tail"/></button>
            {toolsOpen&&<div className="toolList">
              <button disabled={secret||!!pending} onClick={()=>open('docs')}><Files/>{u.docs}</button>
              <button disabled={!!pending||!!recording} onClick={()=>open('disk')}><Folder/>{titles.disk}</button>
              <button disabled={secret||!!pending} onClick={()=>open('memory')}><Brain/>{u.memory}</button>
              <button disabled={!!pending} onClick={()=>open('model')}><Cpu/>{u.model}</button>
              <button onClick={()=>open('library')}><BookOpen/>{t.library}</button>
            </div>}
          </>}
          {!desktop&&<button onClick={()=>open('library')}><BookOpen/>{t.library}</button>}
        </nav>
        {!secret&&desktop&&projects.length>0&&<div className="projectShortcuts">
          <h3>{titles.projects}</h3>
          {projects.slice(0,3).map(p=><button disabled={!!pending||!!recording} key={p.id} onClick={()=>projectChat(p.id)} title={tr?'Projede yeni sohbet':'New project chat'}><Folder/><span>{p.name}</span><Plus/></button>)}
        </div>}
        <h3>{secret?t.private:t.history}</h3>
        <section className="recent">{secret?<small>{u.privateHint}</small>:<>
          {[...saved,...chats].filter(c=>pins.includes(c.id)).map(row)}
          {saved.filter(c=>!pins.includes(c.id)).map(row)}
          {desktop&&chats.length>0&&<h3>{u.archive}</h3>}
          {chats.filter(c=>!pins.includes(c.id)).map(row)}
          {!chats.length&&!saved.length&&<small><MessageSquare/>{t.empty}</small>}
        </>}</section>
        {desktop&&<button className="support" title={u.help} onClick={()=>open('help')}><CircleHelp/>{u.help}</button>}
        <button className="profile" onClick={()=>open('settings')} aria-label={t.settings}>
          <b>{(name.trim()[0] || 'M').toLocaleUpperCase(language)}</b>
          <span>{name.trim() || 'MERGEN'}<small>{t.settings}</small></span><Settings2/>
        </button>
      </aside>
    </>}
    <main>
      <header>
        <button className="icon" aria-label={t.menu} aria-expanded={side} onClick={()=>setSide(!side)}><PanelLeft/></button>
        <button className="threadTitle" onClick={()=>open(projectItems.length?'projects':started?'search':'model')} disabled={secret||!!pending||!!recording}>
          <span>{secret?t.private:projectItems[0]?.name||aliases[chat.id]||chat.title||chat.turns[0]?.question||'Mergen'}</span><ChevronDown/>
        </button>
        {desktop&&<div className="assistBar">
          <button disabled={!!pending||!!recording||!!panel||halted} aria-pressed={dock==='screen'} aria-label={tr?'Ekran yardımı':'Screen assistance'} title={tr?'Ekran yardımı':'Screen assistance'} onClick={()=>{talk(false);seed('');dockTo(dock==='screen'?'':'screen')}}><Monitor/><span>{tr?'Ekran':'Screen'}</span></button>
          <button disabled={!!pending||!!recording||!!panel||secret} aria-pressed={dock==='tasks'} aria-label={tr?'Görevler':'Tasks'} title={tr?'Görevler':'Tasks'} onClick={()=>{talk(false);dockTo(dock==='tasks'?'':'tasks')}}><AlarmClock/><span>{tr?'Görevler':'Tasks'}</span></button>
        </div>}
        {desktop&&<button className={'icon emergency'+(halted?' halted':'')} aria-label={halted?(tr?'Araçlar durduruldu · Ayarlar':'Tools paused · Settings'):(tr?'Tüm araçları durdur':'Stop all tools')} title={halted?(tr?'Araçlar durduruldu · Ayarlar':'Tools paused · Settings'):(tr?'Tüm araçları durdur (Ctrl+Shift+X)':'Stop all tools (Ctrl+Shift+X)')} onClick={()=>halted?open('settings'):window.dispatchEvent(new Event('mergen-emergency'))}><ShieldCheck/></button>}
        <button className="status" title={tr?"Model durumu":"Model status"}  disabled={!!pending} onClick={()=>open('model')}><span/>{t.local}</button>
        {desktop&&<button className="icon compact" disabled={!!pending} title={tr?'Küçük pencere / tam görünüm':'Toggle compact window'} aria-label={tr?'Pencere boyutunu değiştir':'Toggle compact window'} onClick={()=>void rpc('compact')}><PictureInPicture2/></button>}
        {languageSwitch()}
      </header>
      <div className={started?'workspace live':'workspace'}>
        {!started ? <div className="welcome">
          {secret?<LockKeyhole className="lock"/>:<img className="heroMark" src="/mark.svg" alt=""/>}
          <h1>{secret?t.private:homeProject&&projectItems.length?projectItems[0].name:<>{t.hello}{name.trim() && <>, <em>{name.trim()}</em></>}.</>}</h1>
          {secret&&<p>{t.privateInfo}</p>}
          {homeProject&&projectItems.length>0&&<p>{projectItems[0].context||(tr?'Bu sohbet projeye kaydedilecek.':'This chat will be saved to your project.')}</p>}
        </div> : <>
          {secret && <div className="notice"><LockKeyhole/>{t.private}<button disabled={!!pending} onClick={()=>select(blank(),true)}>{u.clear}</button></div>}
          <div className="feed" ref={feed} role="log" onScroll={e=>{
            const box=e.currentTarget
            follow.current=box.scrollHeight-box.clientHeight-box.scrollTop<48
            setAway(!follow.current)
          }}>
            {[...chat.turns,...(pending?[pending]:[])].map(({question,answer,meta,files},i)=>
              <article key={i}>
                <FileCards language={language} files={files||meta?.files||[]} use={!secret&&meta?.files&&!meta.unsaved&&!pending&&attachments.files.length<4?file=>{
                  if(!attachments.files.some(a=>a.key===file.key))attachments.reset([...attachments.files,file])
                  input.current?.focus()
                }:undefined}/>
                <div className="question" aria-label={t.you}>{question}</div>
                <strong><img src="/mark.svg" alt=""/>Mergen
                  {meta?.model&&<small className="modelTag">{meta.model==='web'?(meta.web?.official||'Web'):meta.model==='qwen-vision'?actions.vision:meta.model==='qwen-chat'?actions.thinking:actions.fast}</small>}
                  {pending&&i===chat.turns.length&&!answer&&<Wave small mode="thinking"/>}
                </strong>
                {pending&&i===chat.turns.length&&progress&&!answer&&<div className="analysisProgress" role="status">
                  <span>{device?(tr?'Model yükleniyor · ':'Loading model · ')+device:
                    progress.phase==='index'?(tr?'Dizin hazırlanıyor':'Indexing file')+' · '+progress.file+'/'+progress.files:
                    progress.phase==='web'?(tr?'Web kaynakları aranıyor':'Searching the web'):
                    progress.phase==='pages'?(tr?'Kaynak sayfaları okunuyor':'Reading source pages'):
                    progress.phase==='write'?(tr?'Yanıt hazırlanıyor':'Writing answer'):
                    progress.phase==='align'?(tr?'Belgeler eşleştiriliyor':'Matching documents'):
                    progress.phase==='merge'?(tr?'Bölümler birleştiriliyor':'Combining sections'):
                    (tr?'Belge taranıyor':'Reading file')+(progress.file?' · '+progress.file+'/'+progress.files:'')}</span>
                  <b>{progress.percent}%</b><progress value={progress.percent} max={100}/>
                  <small>{progress.total&&progress.phase==='scan'?(progress.done+' / '+progress.total+(tr?' parça · ':' parts · ')):''}{tr?'İptal için Esc':'Esc to cancel'}</small>
                </div>}
                <div className="answer">{answer?meta?.windows?<div className="winResult">{answer}</div>:<Answer web={meta?.web} copy={t.copy} text={answer.replace(/\n\[Yanıt uzunluk sınırına ulaştı\.\]$/, '\n['+t.limit+']')}/>:progress?null:<small>{device==='Hermes'?(tr?'Görev planı hazırlanıyor…':'Planning task…'):device?(tr?'Model yükleniyor… ':'Loading model… ')+device:t.loading}</small>}</div>
                {meta?.webMissed&&<small className="webMissed" role="note">{tr?'Web’de yeterli kaynak bulunamadı. Bu yanıt yerel modelden, doğrulanmadı.':'No sufficient web source. This is an unverified local answer.'}</small>}
                {meta?.web&&<WebSources web={meta.web} tr={tr} ms={meta.searchMs}/>}
                {meta?.comparison&&meta.files?<ComparisonTable data={meta.comparison} files={meta.files} language={language} cached={meta.cached}/>:
                  meta?.sources&&<Sources question={question} sources={meta.sources} language={language} cached={meta.cached}/>}
                {i<chat.turns.length && <div className="meta"><button className="icon" title={copied===i?t.copied:t.copy} aria-label={t.copy} onClick={async()=>{
                  if(!await copyText(answer))return
                  setCopied(i)
                  setTimeout(()=>setCopied(undefined),1600)
                }}>{copied===i?<Check/>:<Copy/>}</button>
                  {!secret&&!archived&&!meta?.unsaved&&!meta?.windows&&(['edit','again','fork'] as const).map(kind=>{
                    const Icon=kind==='edit'?Pencil:kind==='again'?RotateCcw:GitBranch
                    return <button key={kind} className="icon" aria-label={actions[kind]}
                      title={text?(tr?'Önce taslağı gönder veya temizle':'Send or clear the draft first'):actions[kind]}
                      disabled={!!pending||!!recording||!!text||forking||attachments.loading||attachments.files.some(f=>f.parts||f.packed)}
                      onClick={()=>void fork(i,kind)}><Icon/></button>
                  })}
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
          {liveVoice&&<LiveVoice tr={tr} id={prefs.mic||''} activity={waveActivity} close={()=>talk(false)}
            interrupt={()=>controller.current?.abort()} ask={q=>send(false,q,undefined,true)}/>}
          {away&&started&&<button className="jumpLatest" onClick={()=>{
            follow.current=true
            setAway(false)
            if(feed.current)feed.current.scrollTop=feed.current.scrollHeight
          }}><ArrowDown/>{tr?'Son mesaja git':'Jump to latest'}</button>}
          {(error || saveError) && <div role="alert">{error?t[error]:t.saveError}</div>}
          {archived?<div className="archive">{u.archiveHint}<button className="soft" onClick={()=>select()}>{t.newChat}</button></div>:<div className="box">
            {!pending&&attachments.cards}
            <textarea ref={input} rows={1} readOnly={!!pending} placeholder={hasFiles?attachHint:started?t.placeholder:tr?'Bugün ne yapalım?':'What shall we work on?'} aria-label={t.placeholder}
              value={text} onChange={e=>{waveActivity.current.lastKey=performance.now();setText(e.target.value);setReview(undefined);setError(undefined)}} onKeyDown={e=>{
                if(e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault();void send() }
              }}/>
            {review&&text===review.after&&!recording&&<div className="speechReview" role="status">
              <span><Check/>{tr?'Dikte':'Dictated'} · {review.language.toUpperCase()}</span>
              {review.other&&<button onClick={()=>{
                setText(review.other!)
                setReview({...review,after:review.other!,other:text,language:review.language==='tr'?'en':'tr'})
                input.current?.focus()
              }}>{tr?'Diğer sonuç':'Alternative'}</button>}
              <button onClick={()=>{setText(review.before);setReview(undefined);input.current?.focus()}}>
                <Undo2/>{tr?'Geri al':'Undo'}</button>
              <button aria-label={t.close} onClick={()=>setReview(undefined)}><X/></button>
            </div>}
            <div className="actions">
              {desktop&&<button className="icon" disabled={!!pending} title={u.shortcuts} aria-label={u.shortcuts} onClick={()=>open('actions')}><Plus/></button>}
              {desktop&&<button className="attachAction" disabled={!!pending||!!recording} title={attachments.title} aria-label={attachments.title} onClick={attachments.pick}><Paperclip/></button>}
              {!desktop&&<button className="icon" title={t.library} aria-label={t.library} onClick={()=>open('library')}><BookOpen/></button>}

              {desktop&&!secret&&!hasFiles&&<label className="webMode" data-on={web!=='off'}
                title={tr?'Arama sırasında bu soru arama hizmetlerine gönderilir.':'When searching, this question is shared with search providers.'}>
                <Globe2/><select aria-label={tr?'Web araması':'Web search'} value={web} disabled={!!pending}
                  onChange={e=>update({web:e.target.value as WebMode})}>
                  <option value="auto">{tr?'Web · Otomatik':'Web · Auto'}</option>
                  <option value="always">{tr?'Web · Her zaman':'Web · Always'}</option>
                  <option value="off">{tr?'Web · Kapalı':'Web · Off'}</option>
                </select></label>}
              {desktop&&!secret&&!hasFiles&&capture!==undefined&&<button className={'capture'+(capture?' enabled':'')} aria-label={u.auto} title={u.auto+(capture?(tr?" açık":" on"):(tr?" kapalı":" off"))} disabled={!!pending} onClick={()=>open('memory')}>
                <Brain/>
              </button>}
              {desktop&&!liveVoice&&dock!=='screen'&&<Dictation activity={waveActivity} key={chat.id} id={prefs.mic||''} mode={recording} change={setRecording}
                lang={language} disabled={!!pending||!!panel} settings={()=>open('settings')} append={insertSpeech}/>}
              {desktop&&!text&&!recording&&!pending&&!liveVoice&&dock!=='screen'&&(
          <button className="speakNow" disabled={!!panel||archived||halted||attachments.loading} aria-pressed={liveVoice} aria-label={tr?'Sesli sohbet':'Voice chat'} title={tr?'Sesli sohbet':'Voice chat'} onClick={()=>{dockTo('');talk(!liveVoice)}}><AudioLines/></button>
              )}
              {pending?<button className="send"   aria-label={t.stop} onClick={()=>controller.current?.abort()}><Square/></button>:
                <button className="send" aria-label={t.send} title={tooLong?t.fileQuestion:t.send+' (Enter)'} disabled={!text.trim()||attachments.loading||!!recording||tooLong} onClick={()=>void send()}><ArrowUp/></button>}
            </div>
          </div>}
          {hasFiles&&!pending&&<div className="fileHint">
            <small>{visual&&!secret?(tr?'Küçültülmüş görseller sohbette saklanır.':'Resized images are kept in this chat.'):secret?(tr?'Ekler bu oturumda kalır.':'Files stay in this session.'):(tr?'Eklerin metni bu sohbette saklanır.':'File text is saved in this chat.')}</small>
            {fileBytes>320&&<span className={tooLong?'byteCount over':'byteCount'}>{fileBytes} / 480 {tr?'bayt':'bytes'}</span>}
            {canCompare&&<button disabled={attachments.loading} aria-pressed={compare} onClick={()=>{
              setCompare(!compare)
              setAnalysis(false)
              if(!compare&&!text.trim())setText(tr?'Bu belgeleri karşılaştır. Ortak noktaları ve farkları kaynaklarıyla kısaca açıkla.':'Compare these documents. Briefly explain similarities and differences with sources.')
              input.current?.focus()
            }}>{tr?'Karşılaştır':'Compare'}</button>}
            {visual&&<button aria-pressed={detail} disabled={attachments.loading} onClick={()=>setDetail(!detail)}
              title={tr?'Küçük yazılar ve hassas konumlar için daha yavaş inceleme':'Slower analysis for fine print and exact locations'}>
              {tr?'Yüksek ayrıntı':'High detail'}
            </button>}
            {!visual&&<button disabled={attachments.loading} aria-pressed={analysis&&!compare} onClick={()=>{
              setAnalysis(compare||!analysis)
              setCompare(false)
              input.current?.focus()
            }}>{tr?'Tam belge analizi':'Full document analysis'}</button>}
            <button disabled={attachments.loading} onClick={()=>{setCompare(false);setAnalysis(true);setText(tr?'Eklediğim dosyaların önemli noktalarını özetle.':'Summarize the key points of the attached files.');input.current?.focus()}}>{tr?'Özetle':'Summarize'}</button>
            <button onClick={()=>attachments.reset()}>{tr?'Ekleri kaldır':'Clear files'}</button>
            {visual&&detail&&<small className="analysisHelp">{tr?'Küçük ayrıntılar için işlem daha uzun sürebilir.':'Allow extra time for fine details.'}</small>}
            {compare?<small className="analysisHelp">{tr?'İstersen bütçe veya teslim tarihi gibi bir konu belirtip gönder.':'Optionally specify a topic such as budget or deadline, then send.'}</small>:
              !visual&&analysis&&<small className="analysisHelp">{tr?'Sorunu yaz ve gönder. Tüm metin taranır, seçilen bölümler birleştirilir.':'Ask a question and send. All text is scanned and selected passages are combined.'}</small>}
          </div>}
          {!started && !secret && !hasFiles && !recording && !text && !liveVoice && !homeProject && <div className="chips"  aria-label={t.prompts}>{t.starters.slice(0,4).map(starter)}</div>}
        </section>
      </div>
      <footer>{projectItems.length>0?<button className="activeProject" onClick={()=>open('projects')}><Folder/>{projectItems.map(p=>p.name).join(', ')}</button>:
        started?(tr?'Önemli bilgileri kaynağından kontrol et.':'Check important information at the source.'):web==='off'?t.device:tr?'Yerel model · Web araması açık':'Local model · Web search on'}
      </footer>
    </main>
    {desktop&&dock==='screen'&&<ScreenDesk initial={screenQuery} tr={tr} mic={prefs.mic||''} close={()=>dockTo('')}/>}
    {desktop&&!secret&&<Routines tr={tr} visible={dock==='tasks'} close={()=>dockTo('')} last={chat.turns.at(-1)?.question}
      blocked={!!pending||!!recording||!!panel||halted||archived||!!text||!!hasFiles||attachments.loading||liveVoice||dock==='screen'}
      run={(q,steps)=>send(false,q,steps)}/>}
    <dialog ref={modal} onCancel={()=>setPanel(undefined)} className={desktop&&['disk','docs','model','memory'].includes(panel||'')?'wide':''} aria-labelledby="panelTitle"  onClick={e=>{if(e.target===modal.current)setPanel(undefined)}}>
      <div className="panel">
        <h2 id="panelTitle">{panel && (titles[panel])}<button className="icon" aria-label={t.close} onClick={()=>setPanel(undefined)}><X/></button></h2>
        {desktop&&panel==='disk'&&<LocalFiles tr={tr} settings={()=>open('settings')}/>}
        {desktop&&panel==='docs'&&<button className="soft" onClick={()=>window.dispatchEvent(new Event('mergen-emergency'))}>{tr?'Tüm araçları durdur':'Stop all tools'}</button>}
        {desktop&&(panel==='model'||panel==='docs'||panel==='memory'||panel==='help')&&<Workspace key={panel} page={panel} language={language} stats={stats}/>}
        {panel==='projects'&&<Projects language={language} items={projects} start={projectChat} chats={saved.map(c=>({...c,title:aliases[c.id]||c.title}))} save={storeProjects} open={resume}/>}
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
          {desktop&&<small>{tr?'Web araması yalnızca mevcut soruyu DuckDuckGo, Bing, Wikipedia veya Google Haberler’e gönderebilir. Kaynak sitelerine doğrudan bağlanır. Gizli sohbetlerde ve ekli sorularda kapalıdır.':'Web search can send your current question to DuckDuckGo, Bing, Wikipedia or Google News. It connects directly to source sites. Private chats and attached files stay offline.'}</small>}
          {desktop&&<Permissions tr={tr}/>}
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
          <p>{aliases[remove.id]||remove.title||remove.turns[0]?.question}</p><p>{t.irreversible}</p>
          <div className="buttons"><button onClick={()=>setPanel(undefined)}>{t.cancel}</button>
            <button className="danger" onClick={async()=>{
              if(remove.id.startsWith('db:')){
                if(!await refresh(Number(remove.id.slice(3)))){setPanel(undefined);return}
              }else store(chats.filter(c=>c.id!==remove.id))
              if(projects.some(p=>p.chats.includes(remove.id)))storeProjects(projects.map(p=>({...p,chats:p.chats.filter(id=>id!==remove.id)})))
              const remaining=pins.filter(id=>id!==remove.id)
              setPins(remaining);save('mergen.pinned',remaining)
              const updated={...aliases};delete updated[remove.id];setAliases(updated);save('mergen.titles',updated)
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

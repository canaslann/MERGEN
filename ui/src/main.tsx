import {LocalFiles} from './LocalFiles'
import {Permissions} from './Permissions'
import {announce,stopTools,copyText,reviewPlan,actionName,contextOf,undoable} from './chat'
import {targetOf} from './actions'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  AlarmClock, ArrowDown, ArrowUp, AudioLines, BookOpen, Brain, Check, ChevronRight, CircleHelp, CodeXml, Copy, Cpu, Ellipsis,
  Files, Folder, FolderOpen, GitBranch, Globe2, Languages, Lightbulb, ListChecks, LockKeyhole, Monitor, Newspaper, OctagonX, Palette,
  PanelLeft, Paperclip, PenLine, Pencil, PictureInPicture2, Pin, PinOff, Plus, Rocket, RotateCcw, Search, Settings2,
  ShieldCheck, Square, SquarePen, TextAlignStart, Trash2, Undo2, X, Zap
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
import {WebSources} from './Web'
import {Core,Ripple,type Pulse} from './Core'
import {Result} from './Result'
import './app.css'
import {LiveVoice,type Phase} from './LiveVoice'
import {ScreenDesk} from './ScreenDesk'
import {Routines,namedTask} from './Routines'
import {plan,type Step} from './intent'
import {pressed,isStopKey,keyName,standard,type Keys} from './shortcut'
import {clock,minutes,usualQuiet,validQuiet,type Quiet} from './quiet'

const icons = [Lightbulb, CodeXml, PenLine, Languages, TextAlignStart, ListChecks]
const locales = ['tr','en'] as const
const historyKey = 'mergen.chats.v1'
const mobile = matchMedia('(max-width: 760px)')
type Panel = Page | 'disk' | 'projects' | 'permissions' | 'settings' | 'search' | 'library' | 'model' | 'confirm'
const themes=[['black','Siyah','Black'],['graphite','Grafit','Graphite'],['petrol','Petrol','Petrol'],['day','Gündüz','Day']] as const
type Theme=typeof themes[number][0]
type Preferences = {theme?:Theme,web?:WebMode,language:Language, mic?:string, name:string,tray?:boolean,stay?:boolean,stopKey?:Keys,quiet?:Quiet}
const defaults: Preferences = {language:navigator.language.startsWith('tr') ? 'tr':'en', name:'Can'}

function read<T,>(key:string, fallback:T):T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback }
  catch { return fallback }
}
function blank():Chat { return {id:crypto.randomUUID(),turns:[]} }

function App() {
  const [screenQuery,seed]=useState('')
  const [liveVoice,talk]=useState(false)
  const [voice,hearPhase]=useState<Phase>('start')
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
  // Closing the window leaves MERGEN in the tray, unless this is switched off.
  useEffect(()=>{if(desktop)void rpc('stay:'+(prefs.stay===false?'off':'on')+':'+language).catch(()=>{})},[prefs.stay,language])
  // The window keeps these hours for reminders that come before the page is loaded.
  const quiet=validQuiet(prefs.quiet)?prefs.quiet:undefined
  useEffect(()=>{if(desktop)void rpc('quiet:'+(quiet||[0,0]).join(':')).catch(()=>{})},[quiet?.join()])
  const [boot,setBoot]=useState(false)
  // The stop shortcut works in every program. While a new one is being chosen
  // the old one is released. Another program may already own the keys.
  const [choosing,choose]=useState(false)
  const [stopTaken,setStopTaken]=useState(false)
  const stopKeys=keyName(prefs.stopKey||standard)
  useEffect(()=>{
    if(!desktop)return
    let current=true
    rpc<boolean>('stopKey:'+(choosing?[0,0]:prefs.stopKey||standard).join(':')).then(ok=>{if(current&&!choosing)setStopTaken(!ok)}).catch(()=>{if(current)setStopTaken(true)})
    return ()=>{current=false}
  },[prefs.stopKey?.join(),choosing])
  const [saved,setSaved]=useState<Chat[]>([])
  const [found,setFound]=useState<number[]>([])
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
  // Carry out requests at once, or ask before the important ones.
  const [straight,allow]=useState(true)
  async function policy(tool:string,mode:string){
    try{
      const next=await rpc<{paused:boolean,confirm?:string}>({op:'setPermission',tool,mode})
      halt(next.paused);allow(next.confirm!=='critical')
      window.dispatchEvent(new Event('mergen-refresh'))
    }catch{setError('permission')}
  }
  const resumeTools=()=>policy('paused','no')
  const actMode=(on:boolean)=>policy('confirm',on?'direct':'critical')
  useEffect(()=>{
    if(!desktop)return
    const sync=(e:Event)=>{const next=(e as CustomEvent<{paused:boolean,confirm?:string}>).detail;halt(next.paused);allow(next.confirm!=='critical')}
    const emergency=()=>{
      void stopTools().then(()=>{
        halt(true)
        window.dispatchEvent(new Event('mergen-refresh'))
      }).catch(()=>setError('permission'))
      controller.current?.abort()
    }
    void rpc<{paused:boolean,confirm?:string}>({op:'permissions'}).then(p=>{halt(p.paused);allow(p.confirm!=='critical')}).catch(()=>{})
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
  const screenName=tr?'Ekran yardımı':'Screen assistance',taskName=tr?'Görevler':'Tasks'
  const titles={...t,...u,disk:tr?'Dosyalar':'Files',projects:tr?'Projeler':'Projects',confirm:t.confirm,permissions:tr?'İzinler':'Permissions',
    search:tr?'Ara veya komut ver':'Search or run'}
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
  const theme:Theme=themes.some(([id])=>id===prefs.theme)?prefs.theme!:'black'
  useLayoutEffect(()=>{
    document.documentElement.dataset.theme=theme
    // The native title bar follows the page.
    if(desktop)void rpc('theme:'+getComputedStyle(document.documentElement).getPropertyValue('--ground').trim()).catch(()=>{})
  },[theme])
  useEffect(()=>{
    document.documentElement.lang = language
    document.title = 'MERGEN · ' + (secret ? t.private : t.local)
  },[language,secret])
  useEffect(()=>{
    const resize = () => setSide(!mobile.matches)
    function shortcut(event:KeyboardEvent) {
      if(desktop&&isStopKey(event)){
        event.preventDefault()
        window.dispatchEvent(new Event('mergen-emergency'))
        return
      }
      // A reload would drop a private chat and an unsent draft.
      if(desktop&&(event.key==='F5'||event.ctrlKey&&!event.altKey&&event.key.toLowerCase()==='r')){event.preventDefault();return}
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
        if(!document.querySelector('.recording'))open('search')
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
  // The window was closed into the tray. Nothing may keep listening, and a
  // private chat must not wait there for whoever opens the window next.
  useEffect(()=>{
    if(!desktop)return
    const hide=()=>{
      window.dispatchEvent(new Event('mergen-stop'))
      setPanel(undefined);choose(false)
      if(!secret)return
      controller.current?.abort()
      setTimeout(()=>select(),50)
    }
    // Load the model while the user is still reading.
    const show=()=>void rpc({op:'permissions'}).catch(()=>{})
    window.addEventListener('mergen-hide',hide)
    window.addEventListener('mergen-show',show)
    return ()=>{window.removeEventListener('mergen-hide',hide);window.removeEventListener('mergen-show',show)}
  })
  useEffect(()=>{if(desktop&&panel==='settings')void rpc<boolean>('boot').then(setBoot).catch(()=>{});else choose(false)},[panel])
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
  async function send(regenerate=false,provided?:string,steps?:Step[],spoken=false,progress?:(answer:string)=>void,finished?:(meta?:Metrics)=>void):Promise<string|undefined> {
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
      const preview=[task.title,task.prompt,...(task.steps||[]).map(step=>actionName(step.op,tr)+' · '+targetOf(step,tr))]
      const approved=straight||await reviewPlan(preview.join('\n'),guard.signal,tr)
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
      const pages:Record<string,Panel>={'/yardım':'help','/help':'help','/':'search','/durum':'model','/status':'model',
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
      if(cmd==='/sil'||cmd==='/delete'){open('search');return}
      if(cmd==='/oku'||cmd==='/read'){feed.current?.scrollTo({top:0});return}
      const page=pages[cmd]||'help'
      open(secret&&['docs','memory'].includes(page)?'search':page)
      return
    }
    const abort = new AbortController()
    controller.current = abort
    setError(undefined)
    setText('')
    const files=attachments.files,began=Date.now()
    const full=!!files.length && !visual&&analysis&&!compare
    setProgress(full||compare?{phase:'scan',percent:0}:undefined)
    setDevice('')
    setPending({question,answer:'',files})
    let answer = ''
    let meta:Metrics|undefined
    let failure:Failure | undefined
    let cut=false
    try {
      const result = await stream(question,chat,files,secret,abort.signal,chunk=>{
        answer += chunk
        setPending({question,answer,files})
        progress?.(answer)
      },setDevice,full,compare,p=>{setDevice('');setProgress(p)},
        {steps,spoken,web,lang:language,detail:visual&&detail,regenerate,project:project?new TextDecoder().decode(new TextEncoder().encode(project).slice(0,316)):undefined})
      if(result && 'action' in result){
        controller.current=null
        setPending(undefined)
        switch(result.action){
          case 'private': if(!secret) select(blank(),true); return
          case 'leave': if(secret) select(); return
          case 'new': {select(blank(),secret);return}
          default: {open(secret?'search':result.action);return}
        }
      }
      meta=result
    } catch(e) { cut=e==='canceled';failure=e==='history'?'historyError':e==='permission'||e==='engine'||e==='length'||e==='busy'||e==='invalidFile'||e==='fileQuestion'?e:'network' }
    const analyzed=full||compare
    if(!abort.signal.aborted&&!cut&&!secret&&!spoken&&(analyzed||Date.now()-began>15000))
      announce(failure||!answer?(tr?'Yanıt tamamlanamadı.':'The reply did not finish.'):
        analyzed?(tr?'Belge analizin hazır.':'Your document analysis is ready.'):(tr?'Yanıtın hazır.':'Your reply is ready.'))
    if (abort.signal.aborted || failure || !answer) {
      if(!spoken)setText(question)
      if (!abort.signal.aborted&&!cut) setError(failure || 'engine')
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
      // A long answer that appears at once is read from its beginning.
      if(!meta?.model&&!meta?.windows&&answer.length>900){
        follow.current=false
        requestAnimationFrame(()=>feed.current?.lastElementChild?.scrollIntoView({block:'start'}))
      }
      setCompare(undefined)
      setAnalysis(undefined)
      if(meta?.id && meta.files)attachments.reset(meta.files)
      if(!secret&&!desktop)store([next,...chats.filter(c=>c.id!==chat.id)])
      if(meta?.id)void refresh()
    }
    controller.current = null
    setPending(undefined)
    if(!spoken)requestAnimationFrame(()=>input.current?.focus())
    if(!failure&&!abort.signal.aborted)finished?.(meta)
    return !failure&&!abort.signal.aborted?answer:undefined
  }

  function fill(prompt:string){
    setText(prompt);setError(undefined);setPanel(undefined)
    requestAnimationFrame(()=>{input.current?.focus();input.current?.setSelectionRange(prompt.length,prompt.length)})
  }
  function starter([title,prompt]:string[],index:number) {
    const Icon = icons[index]
    return <button key={index} disabled={!!pending} onClick={()=>fill(prompt)}><Icon/><span>{title}<small>{prompt}</small></span></button>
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
      }}><input name="name" autoFocus onFocus={e=>e.target.select()} aria-label={tr?'Sohbet adı':'Chat name'} defaultValue={title} maxLength={90}/><button aria-label={t.done}><Check/></button></form>:<>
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
  function languageSwitch() {
    return <div className="switch" role="group" aria-label={t.interface}>
      {locales.map(l=><button key={l} lang={l} aria-label={labels[l]} aria-pressed={language===l}
        onClick={()=>update({language:l})}>{labels[l]}</button>)}
    </div>
  }
  const needle=query.trim().toLocaleLowerCase(language)
  const matches = [...saved.filter(c=>!needle||aliases[c.id]?.toLocaleLowerCase(language).includes(needle)||found.includes(Number(c.id.slice(3)))), ...chats.filter(c=>aliases[c.id]?.toLocaleLowerCase(language).includes(needle)||c.turns.some(turn=>[turn.question,turn.answer].some(s=>
    s.toLocaleLowerCase(language).includes(needle))))]
  // Everything MERGEN can open, in one searchable place.
  const commands:[typeof Search,string,string,()=>void,boolean?][]=[
    [SquarePen,t.newChat,'yeni new',()=>select(blank(),secret)],
    [LockKeyhole,secret?t.leave:t.private,'gizli private',()=>select(blank(),!secret)],
    ...(desktop?[
      [Monitor,screenName,'ekran screen pencere window',()=>{setPanel(undefined);seed('');talk(false);dockTo('screen')},halted],
      [AlarmClock,taskName,'görev hatırlat task remind',()=>{setPanel(undefined);talk(false);dockTo('tasks')},secret],
      [Paperclip,attachments.title,'dosya ekle attach file',()=>{setPanel(undefined);attachments.pick()}],
      [Brain,u.memory,'hafıza memory hatırla',()=>open('memory'),secret],
      [Folder,titles.disk,'dosya klasör files folder',()=>open('disk')],
      [Files,u.docs,'belge document pdf',()=>open('docs'),secret],
      [FolderOpen,titles.projects,'proje project',()=>open('projects'),secret],
      [Cpu,u.model,'model gpu vram performans performance',()=>open('model')],
      [ShieldCheck,titles.permissions,'izin yetki permission',()=>open('permissions')]
    ] as [typeof Search,string,string,()=>void,boolean?][]:[]),
    ...(started?[[ListChecks,u.summary,'özet summary',()=>fill(u.summarize)] as [typeof Search,string,string,()=>void]]:[]),
    ...themes.filter(([id])=>needle&&id!==theme).map(([id,a,b])=>[Palette,(tr?'Tema: ':'Theme: ')+(tr?a:b),'tema theme renk color siyah gri açık koyu dark light',()=>update({theme:id})] as [typeof Search,string,string,()=>void]),
    [BookOpen,t.library,'istem öneri prompt',()=>open('library')],
    [Settings2,t.settings,'ayar settings ses voice dil language',()=>open('settings')],
    [CircleHelp,u.help,'yardım kısayol help shortcut',()=>open('help')]
  ]
  const listed=commands.filter(([,label,words,,off])=>!off&&(!needle||(label+' '+words).toLocaleLowerCase(language).includes(needle)))
  const direct=needle.length>1&&!secret?query.trim():''
  function paletteKey(e:React.KeyboardEvent){
    const items=[...modal.current!.querySelectorAll<HTMLButtonElement>('.palette button:not(.more):not(:disabled)')]
    const at=items.indexOf(document.activeElement as HTMLButtonElement)
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault()
      const next=at+(e.key==='ArrowDown'?1:-1)
      if(next<0)modal.current!.querySelector<HTMLInputElement>('input[type=search]')?.focus()
      else items[Math.min(next,items.length-1)]?.focus()
    }else if(e.key==='Enter'&&at<0&&!e.nativeEvent.isComposing){e.preventDefault();items[0]?.click()}
  }
  const acting=!!pending&&(progress?.phase==='act'||!!plan(pending.question,contextOf(chat.turns))?.length)
  const pulse:Pulse=halted?'halted':liveVoice?(voice==='record'?'hear':voice==='think'?'think':voice==='speak'?'speak':voice==='listen'?'listen':'idle')
    :recording?'hear':pending?(acting?'act':pending.answer?'write':'think'):'idle'
  const hour=new Date().getHours()
  const greeting=tr?(hour<5?'İyi geceler':hour<12?'Günaydın':hour<18?'İyi günler':'İyi akşamlar')
    :(hour<12&&hour>=5?'Good morning':hour<18&&hour>=5?'Good afternoon':'Good evening')
  const undo=pending||halted?undefined:undoable(chat.turns)
  const waiting=progress?.phase==='act'&&progress.step?actionName(progress.step.op,tr)+': '+progress.step.target:device?(tr?'Modeli hazırlıyorum':'Loading the model'):
    progress?.phase==='web'?(tr?'Web’de arıyorum':'Searching the web'):progress?.phase==='pages'?(tr?'Kaynakları okuyorum':'Reading sources'):
    progress?.phase==='index'?(tr?'Dosyayı hazırlıyorum':'Preparing the file')+' '+progress.file+'/'+progress.files:
    progress?.phase==='align'?(tr?'Belgeleri eşleştiriyorum':'Matching documents'):progress?.phase==='merge'?(tr?'Bölümleri birleştiriyorum':'Combining sections'):
    progress?.phase==='scan'?(tr?'Belgeyi okuyorum':'Reading the file'):progress?.phase==='write'?(tr?'Yanıtı yazıyorum':'Writing the answer'):
    acting?(tr?'Yapıyorum':'On it'):(tr?'Düşünüyorum':'Thinking')
  const day=(stamp?:string)=>{
    const when=stamp?new Date(stamp.replace(' ','T')+(stamp.length<20?'Z':'')):undefined
    if(!when||isNaN(+when))return 2
    const today=new Date();today.setHours(0,0,0,0)
    return +when>=+today?0:+when>=+today-864e5?1:2
  }
  const recent=saved.filter(c=>!pins.includes(c.id))
  const days=tr?['Bugün','Dün','Daha önce']:['Today','Yesterday','Earlier']
  const suggestions:[typeof Search,string,()=>void][]=desktop&&!secret?[
    [Rocket,tr?'Spotify’ı aç':'Open Spotify',()=>void send(false,tr?'Spotify\'ı aç':'Open Spotify')],
    [Newspaper,tr?'Bugün gündemde ne var?':'What is in the news today?',()=>void send(false,tr?'Bugün gündemde ne var?':'What is in the news today?')],
    [Monitor,tr?'Ekranıma bak':'Look at my screen',()=>{seed('');dockTo('screen')}],
    [Lightbulb,tr?'Neler yapabiliyorsun?':'What can you do?',()=>void send(false,tr?'Neler yapabiliyorsun?':'What can you do?')]
  ]:t.starters.slice(0,4).map(([title,prompt],i)=>[icons[i],title,()=>fill(prompt)])
  return <div className={'app'+(secret?' private':'')+(halted?' paused':'')}>
    {attachments.controls}
    {side && <>
      <button className="shade" aria-label={t.close} onClick={()=>setSide(false)}/>
      <aside>
        <div className="brand"><img src="/mark.svg" alt=""/>Mergen
          <button className="icon" aria-label={t.menu} onClick={()=>setSide(false)}><PanelLeft/></button>
        </div>
        <nav>
          <button className="new" disabled={!!pending} onClick={()=>select(blank(),secret)}><SquarePen/>{t.newChat}</button>
          <button disabled={!!pending} onClick={()=>open('search')}><Search/>{tr?'Ara veya komut ver':'Search or run'}<kbd>Ctrl K</kbd></button>
          {desktop&&<>
            <button disabled={secret||!!pending} onClick={()=>open('memory')}><Brain/>{tr?'Hafıza':'Memory'}</button>
            <button disabled={!!pending||!!recording} onClick={()=>open('disk')}><Folder/>{tr?'Dosyalar':'Files'}</button>
            <button disabled={secret||!!pending} onClick={()=>open('docs')}><Files/>{u.docs}</button>
            <button disabled={secret||!!pending} onClick={()=>open('projects')}><FolderOpen/>{titles.projects}</button>
          </>}
          {!desktop&&<button onClick={()=>open('library')}><BookOpen/>{t.library}</button>}
        </nav>
        <section className="recent">{secret?<p>{u.privateHint}</p>:<>
          {projects.length>0&&desktop&&<><h3>{titles.projects}</h3>
            {projects.slice(0,3).map(p=><button className="projectRow" disabled={!!pending||!!recording} key={p.id} onClick={()=>projectChat(p.id)} title={tr?'Projede yeni sohbet':'New project chat'}><Folder/><span>{p.name}</span><Plus/></button>)}</>}
          {[...saved,...chats].some(c=>pins.includes(c.id))&&<h3>{tr?'Sabitlenenler':'Pinned'}</h3>}
          {[...saved,...chats].filter(c=>pins.includes(c.id)).map(row)}
          {days.map((name,i)=>{
            const group=recent.filter(c=>day(c.updated)===i)
            return group.length>0&&<div key={name}><h3>{name}</h3>{group.map(row)}</div>
          })}
          {chats.some(c=>!pins.includes(c.id))&&<h3>{desktop?u.archive:t.history}</h3>}
          {chats.filter(c=>!pins.includes(c.id)).map(row)}
          {!chats.length&&!saved.length&&<p>{tr?'Sohbetlerin burada görünecek.':'Your chats will appear here.'}</p>}
        </>}</section>
        <button className="profile" onClick={()=>open('settings')} aria-label={t.settings}>
          <b>{(name.trim()[0] || 'M').toLocaleUpperCase(language)}</b>
          <span>{name.trim() || 'MERGEN'}</span><Settings2/>
        </button>
      </aside>
    </>}
    <main>
      <header>
        {!side&&<button className="icon" aria-label={t.menu} aria-expanded={side} onClick={()=>setSide(true)}><PanelLeft/></button>}
        {(started||secret||projectItems.length>0)&&<span className="threadTitle">{secret&&<LockKeyhole/>}{secret?t.private:<>{projectItems[0]&&<button onClick={()=>open('projects')} disabled={!!pending||!!recording}>{projectItems[0].name}</button>}<b>{aliases[chat.id]||chat.title||chat.turns[0]?.question||pending?.question||''}</b></>}</span>}
        <i/>
        {desktop&&<div className="assistBar">
          <button disabled={!!pending||!!recording||!!panel||halted} aria-pressed={dock==='screen'} aria-label={screenName} title={screenName} onClick={()=>{talk(false);seed('');dockTo(dock==='screen'?'':'screen')}}><Monitor/><span>{tr?'Ekran':'Screen'}</span></button>
          <button disabled={!!pending||!!recording||!!panel||secret} aria-pressed={dock==='tasks'} aria-label={taskName} title={taskName} onClick={()=>{talk(false);dockTo(dock==='tasks'?'':'tasks')}}><AlarmClock/><span>{taskName}</span></button>
        </div>}
        <button className="icon" aria-pressed={secret} disabled={!!pending} title={secret?t.leave:t.private} aria-label={secret?t.leave:t.private} onClick={()=>select(blank(),!secret)}><LockKeyhole/></button>
        {desktop&&<button className="icon" disabled={!!pending} title={tr?'Küçük pencere':'Compact window'} aria-label={tr?'Pencere boyutunu değiştir':'Toggle compact window'} onClick={()=>void rpc('compact')}><PictureInPicture2/></button>}
        {desktop&&<button className={'icon emergency'+(halted?' halted':'')} aria-label={halted?(tr?'Araçlar durduruldu':'Tools paused'):(tr?'Tüm araçları durdur':'Stop all tools')} title={halted?(tr?'Araçlar durduruldu. Yeniden açmak için tıkla.':'Tools paused. Click to turn them back on.'):(tr?'Her şeyi durdur ('+stopKeys+')':'Stop everything ('+stopKeys+')')} onClick={()=>halted?void resumeTools():window.dispatchEvent(new Event('mergen-emergency'))}><OctagonX/></button>}
      </header>
      <div className={'workspace'+(started?' live':'')+(liveVoice?' calling':'')}>
        <Core pulse={pulse} activity={waveActivity}/>
        {(liveVoice||!started&&!hasFiles)&&<div className="coreSpot"/>}
        {halted&&<div className="notice"><OctagonX/>{tr?'Araçlar kapalı. Bilgisayarında işlem yapamam.':'Tools are off. I cannot act on this computer.'}<button onClick={()=>void resumeTools()}>{tr?'Araçları aç':'Turn tools on'}</button></div>}
        {desktop&&stopTaken&&!halted&&<div className="notice" role="status"><OctagonX/>{tr?stopKeys+' başka bir programda. Acil durdurma yalnızca bu pencere öndeyken çalışır.':'Another program uses '+stopKeys+'. The emergency stop only works while this window is active.'}<button onClick={()=>open('settings')}>{tr?'Değiştir':'Change'}</button></div>}
        {!started ? <div className="welcome">
          <h1>{secret?t.private:homeProject&&projectItems.length?projectItems[0].name:greeting+(name.trim()?', '+name.trim():'')}</h1>
          <p>{secret?t.privateInfo:homeProject&&projectItems.length>0?projectItems[0].context||(tr?'Bu sohbet projeye kaydedilecek.':'This chat will be saved to your project.'):
            tr?'Söylemen yeterli, gerisini ben hallederim.':'Just say it. I will take care of the rest.'}</p>
        </div> : <>
          {secret && <div className="notice"><LockKeyhole/>{t.privateInfo}<button disabled={!!pending} onClick={()=>select(blank(),true)}>{u.clear}</button></div>}
          <div className="feed" ref={feed} role="log" onScroll={e=>{
            const box=e.currentTarget
            follow.current=box.scrollHeight-box.clientHeight-box.scrollTop<48
            setAway(!follow.current)
          }}>
            {[...chat.turns,...(pending?[pending]:[])].map(({question,answer,meta,files},i)=>{
              const active=!!pending&&i===chat.turns.length
              return <article key={i}>
                <FileCards language={language} files={files||meta?.files||[]} use={!secret&&meta?.files&&!meta.unsaved&&!pending&&attachments.files.length<4?file=>{
                  if(!attachments.files.some(a=>a.key===file.key))attachments.reset([...attachments.files,file])
                  input.current?.focus()
                }:undefined}/>
                <div className="question" aria-label={t.you}>{question}</div>
                {active&&!answer&&<div className={progress&&progress.phase!=='act'?'thinking analysisProgress':'thinking'} role="status">
                  <Ripple/><span>{waiting}</span>
                  {progress&&!['web','pages','act'].includes(progress.phase)&&<progress value={progress.percent} max={100}/>}
                </div>}
                {answer&&<div className="answer">{meta?.windows||active&&acting?<Result text={answer} actions={meta?.actions} undone={meta?.undone} offer={!!meta?.offer}
                  pick={i===chat.turns.length-1&&!pending?name=>void send(false,name):undefined}
                  undo={undo?.index===i?()=>void send(false,tr?'Geri al':'Undo'):undefined} tr={tr}/>:
                  <Answer web={meta?.web} copy={t.copy} text={answer.replace(/\n\[Yanıt uzunluk sınırına ulaştı\.\]$/, '\n['+t.limit+']')}/>}</div>}
                {meta?.webMissed&&<small className="webMissed" role="note">{tr?'Web’de yeterli kaynak bulamadım. Bu yanıt yerel modelden ve doğrulanmadı.':'No sufficient web source. This is an unverified local answer.'}</small>}
                {meta?.web&&<WebSources web={meta.web} tr={tr} ms={meta.searchMs}/>}
                {meta?.comparison&&meta.files?<ComparisonTable data={meta.comparison} files={meta.files} language={language} cached={meta.cached}/>:
                  meta?.sources&&<Sources question={question} sources={meta.sources} language={language} cached={meta.cached}/>}
                {!active && <div className="meta"><button className="icon" title={copied===i?t.copied:t.copy} aria-label={t.copy} onClick={async()=>{
                  if(!await copyText(answer))return
                  setCopied(i)
                  setTimeout(()=>setCopied(undefined),1600)
                }}>{copied===i?<Check/>:<Copy/>}</button>
                  {desktop&&<ReadAloud language={language} answer={answer}/>}
                  {!secret&&!archived&&!meta?.unsaved&&!meta?.windows&&(['again','edit','fork'] as const).map(kind=>{
                    const Icon=kind==='edit'?Pencil:kind==='again'?RotateCcw:GitBranch
                    return <button key={kind} className="icon" aria-label={actions[kind]}
                      title={text?(tr?'Önce taslağı gönder veya temizle':'Send or clear the draft first'):actions[kind]}
                      disabled={!!pending||!!recording||!!text||forking||attachments.loading||attachments.files.some(f=>f.parts||f.packed)}
                      onClick={()=>void fork(i,kind)}><Icon/></button>
                  })}
                  {meta&&<>
                    {meta.saveDelayed&&<small>{tr?'Sonraki mesajla kaydedilecek':'Will be saved with the next message'}</small>}
                    {meta.changed&&<button className="learned" onClick={()=>open('memory')}><Brain/>{u.memoryUpdated}</button>}
                    {meta.source&&<button onClick={()=>void resume({id:'db:'+meta.source,turns:[]})}>{u.reused} #{meta.source}</button>}
                    {meta.unsaved&&!meta.windows&&<small><LockKeyhole/>{u.unsaved}</small>}
                    {meta.model&&<button className="modelTag" title={u.performance} onClick={()=>open('model')}>{meta.model==='web'?(meta.web?.official||'Web'):meta.model==='qwen-vision'?actions.vision:meta.model==='qwen-chat'?actions.thinking:actions.fast}{meta.ms>0&&' '+(meta.ms/1000).toLocaleString(language,{maximumFractionDigits:1})+(tr?' sn':' s')}</button>}
                  </>}
                </div>}
              </article>})}
          </div>
        </>}
        <section className="compose">
          {liveVoice&&<LiveVoice tr={tr} id={prefs.mic||''} activity={waveActivity} phase={hearPhase} close={()=>talk(false)}
            interrupt={()=>controller.current?.abort()} ask={(q,progress)=>send(false,q,undefined,true,progress)}/>}
          {away&&started&&<button className="jumpLatest" onClick={()=>{
            follow.current=true
            setAway(false)
            if(feed.current)feed.current.scrollTop=feed.current.scrollHeight
          }}><ArrowDown/>{tr?'Son mesaja git':'Jump to latest'}</button>}
          {(error || saveError) && <div role="alert">{error?t[error]:t.saveError}</div>}
          {archived?<div className="archive">{u.archiveHint}<button className="soft" onClick={()=>select()}>{t.newChat}</button></div>:<div className="box">
            {!pending&&attachments.cards}
            <textarea ref={input} rows={1} readOnly={!!pending} placeholder={hasFiles?attachHint:tr?'Mergen’e söyle veya sor':'Ask or tell Mergen'} aria-label={t.placeholder}
              value={text} onChange={e=>{waveActivity.current.lastKey=performance.now();setText(e.target.value);setReview(undefined);setError(undefined)}} onKeyDown={e=>{
                if(e.key==='Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault();void send() }
              }}/>
            {review&&text===review.after&&!recording&&<div className="speechReview" role="status">
              <span><Check/>{tr?'Dikte':'Dictated'} {review.language.toUpperCase()}</span>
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
              {desktop&&<button className="icon attachAction" disabled={!!pending||!!recording} title={attachments.title} aria-label={attachments.title} onClick={attachments.pick}><Paperclip/></button>}
              {!desktop&&<button className="icon" title={t.library} aria-label={t.library} onClick={()=>open('library')}><BookOpen/></button>}
              {desktop&&!secret&&!hasFiles&&<label className="webMode" data-on={web!=='off'}
                title={tr?'Arama yapınca bu soru arama hizmetlerine gönderilir.':'When searching, this question is shared with search providers.'}>
                <Globe2/><select aria-label={tr?'Web araması':'Web search'} value={web} disabled={!!pending}
                  onChange={e=>update({web:e.target.value as WebMode})}>
                  <option value="auto">{tr?'Web gerekince':'Web when needed'}</option>
                  <option value="always">{tr?'Web her zaman':'Always use web'}</option>
                  <option value="off">{tr?'Web kapalı':'Web off'}</option>
                </select></label>}
              {desktop&&!hasFiles&&<button className="actMode" aria-pressed={straight} disabled={!!pending} onClick={()=>void actMode(!straight)}
                title={straight?(tr?'İstediğin işlemi sormadan yapar. Değiştirmek için tıkla.':'Acts on requests without asking. Click to change.'):(tr?'Önemli işlemlerde önce sorar. Değiştirmek için tıkla.':'Asks before important actions. Click to change.')}>
                <Zap/>{straight?(tr?'Doğrudan yapar':'Acts directly'):(tr?'Önce sorar':'Asks first')}</button>}
              <i/>
              {desktop&&!liveVoice&&dock!=='screen'&&<Dictation activity={waveActivity} key={chat.id} id={prefs.mic||''} mode={recording} change={setRecording}
                lang={language} disabled={!!pending||!!panel} settings={()=>open('settings')} append={insertSpeech}/>}
              {desktop&&!text&&!recording&&!pending&&!liveVoice&&dock!=='screen'&&(
          <button className="speakNow" disabled={!!panel||archived||halted||attachments.loading} aria-label={tr?'Sesli sohbet':'Voice chat'} title={tr?'Sesli sohbet':'Voice chat'} onClick={()=>{dockTo('');talk(true)}}><AudioLines/></button>
              )}
              {pending?<button className="send stop" aria-label={t.stop} title={t.stop+' (Esc)'} onClick={()=>controller.current?.abort()}><Square/></button>:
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
          {!started && !secret && !hasFiles && !recording && !text && !liveVoice && !homeProject && <div className="chips" aria-label={t.prompts}>
            {suggestions.map(([Icon,label,run])=><button key={label} disabled={halted&&desktop} onClick={run}><Icon/>{label}</button>)}</div>}
        </section>
      </div>
    </main>
    {desktop&&dock==='screen'&&<ScreenDesk initial={screenQuery} tr={tr} mic={prefs.mic||''} close={()=>dockTo('')}/>}
    {desktop&&!secret&&<Routines tr={tr} visible={dock==='tasks'} close={()=>dockTo('')} last={chat.turns.at(-1)?.question}
      covered={dock==='screen'||liveVoice}
      blocked={!!pending||!!recording||!!panel||halted||archived||!!text||!!hasFiles||attachments.loading||liveVoice||dock==='screen'}
      run={async(q,steps)=>{
        // An answer also comes back when a step failed or a question is still open.
        let meta:Metrics|undefined
        const answer=await send(false,q,steps,false,undefined,m=>{meta=m})
        return !!answer&&!meta?.offer&&!meta?.question&&!(steps&&!meta?.actions?.length)&&!meta?.actions?.some(a=>a.status!=='ok')
      }}/>}
    <dialog ref={modal} onCancel={()=>setPanel(undefined)} className={panel==='search'?'finder':desktop&&['disk','docs','model','memory'].includes(panel||'')?'wide':''} aria-labelledby="panelTitle"  onClick={e=>{if(e.target===modal.current)setPanel(undefined)}}>
      <div className="panel">
        <h2 id="panelTitle">{panel && (titles[panel])}<button className="icon" aria-label={t.close} onClick={()=>setPanel(undefined)}><X/></button></h2>
        {desktop&&panel==='disk'&&<LocalFiles tr={tr} settings={()=>open('permissions')}/>}
        {desktop&&(panel==='model'||panel==='docs'||panel==='memory'||panel==='help')&&<Workspace key={panel} page={panel} language={language} stats={stats}/>}
        {panel==='projects'&&<Projects language={language} items={projects} start={projectChat} chats={saved.map(c=>({...c,title:aliases[c.id]||c.title}))} save={storeProjects} open={resume}/>}
        {desktop&&panel==='permissions'&&<Permissions tr={tr}/>}
        {panel==='settings' && <div className="settings">
          <label className="setting">{t.name}<input value={name} maxLength={24} onChange={e=>update({name:e.target.value})}/></label>
          <div className="themes" role="group" aria-label={tr?'Tema':'Theme'}>{themes.map(([id,a,b])=>
            <button key={id} aria-pressed={theme===id} onClick={()=>update({theme:id})}><span data-theme={id}><svg viewBox="0 0 48 16"><path d="M2 8q5-9 11 0t11 0 11 0 11 0"/></svg></span>{tr?a:b}</button>)}</div>
          <div className="setting"><span>{t.interface}<small>{tr?'Mergen yazdığın dilde yanıt verir.':'Mergen replies in the language you write in.'}</small></span>{languageSwitch()}</div>
          {desktop&&<button className="setting link" onClick={()=>open('permissions')}><span>{titles.permissions}<small>{straight?(tr?'İstediğini sormadan yapar.':'Acts on requests without asking.'):(tr?'Önemli işlemlerde önce sorar.':'Asks before important actions.')}</small></span><ChevronRight/></button>}
          {desktop&&<button className="setting link" onClick={()=>open('model')}><span>{u.model}<small>{tr?'Etkin model, ekran kartı ve hız':'Active model, graphics card and speed'}</small></span><ChevronRight/></button>}
          {desktop&&<label className="setting">
            <span>{tr?'Hızlı erişim':'Quick access'}<small>{tr?'Küçültünce tepside bekler. Ctrl + Alt + M ile açılır.':'Waits in the tray when minimized. Ctrl + Alt + M opens it.'}{hotkeyError&&' '+(tr?'Kısayol kullanılamıyor.':'Shortcut unavailable.')}</small></span>
            <input type="checkbox" role="switch" checked={!!prefs.tray} onChange={e=>update({tray:e.target.checked})}/>
          </label>}
          {desktop&&<label className="setting">
            <span>{tr?'Kapatınca tepside bekle':'Stay in the tray when closed'}<small>{prefs.stay===false?(tr?'Pencereyi kapatınca MERGEN kapanır, hatırlatmalar gelmez.':'Closing the window ends MERGEN and its reminders.'):(tr?'Hatırlatmalar gelmeye devam eder. Çıkmak için tepsideki simgeye sağ tıkla.':'Reminders keep arriving. Right-click the tray icon to exit.')}</small></span>
            <input type="checkbox" role="switch" checked={prefs.stay!==false} onChange={e=>update({stay:e.target.checked})}/>
          </label>}
          {desktop&&<label className="setting">
            <span>{tr?'Windows ile başlat':'Start with Windows'}<small>{tr?'Oturum açınca pencere açmadan tepside bekler.':'Waits in the tray after sign-in, without a window.'}</small></span>
            <input type="checkbox" role="switch" checked={boot} onChange={e=>void rpc<boolean>(e.target.checked?'bootOn':'bootOff').then(setBoot).catch(()=>{})}/>
          </label>}
          {desktop&&<label className="setting">
            <span>{tr?'Sessiz saatler':'Quiet hours'}<small>{tr?'Windows bildirimleri ve hatırlatmalar bu saatlerde bekler, bitince birlikte gelir.':'Windows notifications and reminders wait during these hours and arrive together afterwards.'}</small></span>
            <input type="checkbox" role="switch" checked={!!quiet} onChange={e=>update({quiet:e.target.checked?usualQuiet:undefined})}/>
          </label>}
          {desktop&&quiet&&<div className="setting"><span>{tr?'Başlangıç ve bitiş':'From and until'}</span>{[0,1].map(i=>
            <input key={i} type="time" required aria-label={i?(tr?'Sessiz saat bitişi':'Quiet hours end'):(tr?'Sessiz saat başlangıcı':'Quiet hours start')} value={clock(quiet[i])} onChange={e=>{
              const next:Quiet=[...quiet],value=minutes(e.target.value)
              if(value===undefined)return
              next[i]=value
              if(validQuiet(next))update({quiet:next})
            }}/>)}</div>}
          {desktop&&<div className="setting"><span>{tr?'Acil durdurma kısayolu':'Emergency stop shortcut'}<small role="status">{choosing?(tr?'Yeni tuşlara bas: Ctrl, Alt, Shift’ten ikisi ve bir harf, rakam veya F tuşu. Vazgeçmek için Esc.':'Press the new keys: two of Ctrl, Alt, Shift and a letter, digit or F key. Esc cancels.'):stopTaken?(tr?'Bu kısayolu başka bir program kullanıyor.':'Another program uses this shortcut.'):(tr?'Her programda çalışır ve o programın aynı kısayolunun yerine geçer.':'Works in every program and replaces the same shortcut there.')}</small></span>
            <button className="keys" aria-pressed={choosing} onClick={()=>choose(!choosing)} onBlur={()=>choose(false)} onKeyDown={e=>{
              if(!choosing||e.key==='Tab')return
              e.preventDefault();e.stopPropagation()
              const keys=pressed(e.nativeEvent)
              if(keys)update({stopKey:keys})
              if(keys||e.key==='Escape')choose(false)
            }}>{choosing?'…':stopKeys}</button></div>}
          {desktop&&<MicSettings id={prefs.mic||''} lang={language} choose={mic=>update({mic})}/>}
          {desktop&&<details><summary>{tr?'Gizlilik ve web':'Privacy and web'}</summary><p>{u.privacy}</p>
            <p>{tr?'Web araması yalnızca mevcut soruyu DuckDuckGo, Bing, Wikipedia veya Google Haberler’e gönderebilir. Kur, hava ve sürüm soruları Merkez Bankası, Frankfurter, Open-Meteo ve endoflife.date’ten yanıtlanır. Kaynak sitelerine doğrudan bağlanır. Gizli sohbetlerde ve ekli sorularda kapalıdır.':'Web search can send your current question to DuckDuckGo, Bing, Wikipedia or Google News. Rates, weather and versions come from the Turkish central bank, Frankfurter, Open-Meteo and endoflife.date. It connects directly to source sites. Private chats and attached files stay offline.'}</p></details>}
          {!desktop&&<p>{t.storage}</p>}
          <button className="primary" onClick={()=>setPanel(undefined)}>{t.done}</button>
        </div>}
        {panel==='library' && <div className="library">{t.starters.map(starter)}</div>}
        {!desktop&&panel==='model' && <><strong>Qwen3 4B Instruct</strong><p>{t.offline}</p><p>{t.storage}</p></>}
        {panel==='search' && <div className="palette" onKeyDown={paletteKey}>
          <label><Search/><input type="search" aria-label={t.search} placeholder={tr?'Sohbet, araç veya komut':'Chat, tool or command'} value={query} onChange={e=>setQuery(e.target.value)}/></label>
          <div className="paletteList">
            {direct&&<button className="tell" onClick={()=>{setPanel(undefined);void send(false,direct)}}><img src="/mark.svg" alt=""/><span>{direct}</span><small>{tr?'Mergen’e söyle':'Tell Mergen'}</small></button>}
            {listed.length>0&&(needle?listed:listed.slice(0,8)).map(([Icon,label,,run])=><button key={label} onClick={()=>{setPanel(undefined);run()}}><Icon/><span>{label}</span></button>)}
            {!secret&&matches.length>0&&<><h3>{t.history}</h3>{matches.slice(0,needle?40:6).map(row)}</>}
          </div>
        </div>}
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

import {useCallback,useEffect,useRef,useState} from 'react'
import {AlarmClock,Check,Play,Plus,Trash2,X} from 'lucide-react'
import {rpc,taskRpc,onTasksDue,actionName,onlyNote,oneTime,type TaskList} from './chat'
import {fold} from './screenPlan'
import type {Step} from './intent.ts'
import {targetOf} from './actions.ts'

type Routine={id:string,title:string,prompt:string,steps?:Step[],due?:number,daily?:boolean,auto?:boolean,last?:string}
type Due=TaskList['due'][number]
type Props={tr:boolean,blocked:boolean,close:()=>void,visible:boolean,covered:boolean,last?:string,run:(q:string,steps?:Step[])=>Promise<boolean>}
// Earlier versions kept tasks in the browser profile.
const key='mergen.routines.v1',backup='mergen.routines.v1.backup'
function initial():Routine[]{
  try{const rows=JSON.parse(localStorage.getItem(key)||'[]')
    return Array.isArray(rows)?rows.filter(row=>row&&typeof row.title==='string'&&typeof row.prompt==='string'&&row.prompt.trim()&&typeof row.id==='string'&&(!row.steps||validSteps(row.steps))&&(!row.due||Number.isFinite(row.due))).slice(0,50):[]
  }catch{return []}
}
// The last list from the scheduler, for starting a task by its name.
let known:Routine[]|undefined
async function load(){
  const old=localStorage.getItem(key)
  if(old===null)return taskRpc({op:'list'})
  const list=await taskRpc({op:'import',tasks:initial()})
  try{localStorage.setItem(backup,old);localStorage.removeItem(key)}catch{/* The import ignores rows it already has. */}
  return list
}
// Actions that are safe to start at a set time without anyone watching.
const unattended=new Set(['openApp','webLink','openFolder','openSettings','volume','media'])
const allowed=new Set([...unattended,'closeApp','createText','createFolder','listFolder','readText','editText','copyDocument','moveDocument','terminalInfo','recycleDocument',
  'openDocument','windowAction','lockScreen','screenshot','typeText','systemInfo','musicSearch'])
const places=['desktop','documents','downloads','pictures','music','videos']
export function validSteps(steps:Step[]|undefined):steps is Step[]{
  return !!steps&&Array.isArray(steps)&&steps.length>0&&steps.length<=6&&steps.every(s=>s&&allowed.has(s.op)&&
    Object.entries(s).every(([key,v])=>['op','app','command','path','to','content','url','label'].includes(key)?typeof v==='string':
      ['place','toPlace'].includes(key)?places.includes(String(v)):
      key==='value'?Number.isInteger(v)&&Number(v)>=0&&Number(v)<=100:
      ['desktop','append','unnamed','english','exact','folder'].includes(key)&&typeof v==='boolean')&&
    (s.url===undefined||s.url.startsWith('https://'))&&
    (!['openApp','closeApp','typeText'].includes(s.op)||!!s.app?.trim())&&(s.op!=='musicSearch'||!!s.content?.trim()))
}
// Saved steps are checked again. A changed file must not start anything new.
const runnable=(row:Routine)=>row.steps===undefined||validSteps(row.steps)
const automatable=(steps?:Step[])=>!!steps?.length&&validSteps(steps)&&steps.every(s=>unattended.has(s.op))
export function namedTask(input:string){
  const words=fold(input).replace(/[.!?]+$/,'')
  const name=words.match(/^(.+?) gorevini (?:calistir|baslat)$/)?.[1]||words.match(/^run task (.+)$/)?.[1]
  if(!name)return
  const rows=(known||initial()).filter(r=>fold(r.title)===name)
  return rows.length===1?rows[0]:null
}
export function Routines({tr,blocked,covered,close,visible,last,run}:Props){
  const t=(a:string,b:string)=>tr?a:b
  const [rows,set]=useState<Routine[]>(()=>known||[])
  const [dues,wait]=useState<Due[]>([])
  const [offline,lose]=useState(false)
  const [title,name]=useState('')
  const [prompt,type]=useState('')
  const [due,schedule]=useState('')
  const [daily,repeat]=useState(false)
  const [auto,automatic]=useState(false)
  const [note,warn]=useState('')
  const [candidate,learn]=useState<{prompt:string,steps:Step[]}>()
  const [steps,choose]=useState<Step[]>()
  const [trouble,tell]=useState('')
  const running=useRef(false)
  const [active,work]=useState(false)
  const current=useRef(run)
  current.current=run
  useEffect(()=>{
    function completed(event:Event){
      const detail=(event as CustomEvent).detail
      if(validSteps(detail.steps)&&JSON.stringify(detail).length<6000)learn(detail)
    }
    window.addEventListener('mergen-completed',completed)
    return ()=>window.removeEventListener('mergen-completed',completed)
  },[])
  const show=useCallback((list:TaskList)=>{
    known=list.tasks as Routine[]
    set(known);wait(list.due);lose(false)
    return list
  },[])
  useEffect(()=>{
    let open=true
    const off=onTasksDue(show)
    const added=(e:Event)=>show((e as CustomEvent<TaskList>).detail)
    window.addEventListener('mergen-tasks',added)
    const start=(tries:number)=>void load().then(list=>{
      if(!open)return
      show(list)
      if(list.skipped)warn(t(list.skipped+' eski görev aktarılamadı.',list.skipped+' older tasks could not be moved.'))
    }).catch(()=>{
      if(!open)return
      lose(true)
      if(tries<5)setTimeout(()=>{if(open)start(tries+1)},2000*(tries+1))
    })
    start(0)
    return ()=>{open=false;off();window.removeEventListener('mergen-tasks',added)}
  },[])
  async function change(request:object){
    try{show(await taskRpc(request));return true}
    catch(e){
      warn(e==='duplicate'?t('Bu ad zaten var. Başka bir ad seç.','Choose a unique name.'):
        e==='full'?t('En fazla 50 görev.','Maximum 50 tasks.'):
        e==='length'?t('Görev çok uzun.','The task is too long.'):t('Yerel kayıt başarısız.','Local storage unavailable.'))
      return false
    }
  }
  const failure=(row:Routine)=>t('“'+row.title+'” tamamlanamadı. Sohbetteki sonuca bak.','“'+row.title+'” did not finish. See the result in the chat.')
  async function execute(row:Routine,due?:Due,automatically=false){
    if(blocked||running.current||document.querySelector('dialog[open]'))return
    running.current=true
    work(true);tell('')
    let begun=false
    try{
      const policy=await rpc<{paused:boolean}>({op:'permissions'})
      if(policy.paused){tell(t('Araçlar durduruldu.','Tools paused.'));return}
      if(!runnable(row)){tell(t('Bu görevin adımları geçersiz. Görevi yeniden oluştur.','This task has invalid steps. Create it again.'));return}
      if(due){
        // Claim it first, so a reload cannot run the same reminder twice.
        show(await taskRpc({op:'begin',firing:due.id,again:!automatically}))
        begun=true
      }
      close()
      const ok=await current.current(row.prompt,row.steps)
      if(due)show(await taskRpc({op:'seen',firing:due.id,result:ok?'ok':'failed'}))
      if(!ok)tell(failure(row))
    }catch(e){
      if(e==='handled')return
      if(begun)void taskRpc({op:'seen',firing:due!.id,result:'failed'}).then(show).catch(()=>{})
      tell(t('Görev başlatılamadı.','Task unavailable.'))
    }
    finally{running.current=false;work(false)}
  }
  const queue=dues.flatMap(due=>{const row=rows.find(r=>r.id===due.task);return row?[{due,row}]:[]})
  const unattendedDue=()=>queue.find(({due,row})=>!due.result&&row.auto===true&&automatable(row.steps)&&Date.now()-due.due<120000)
  useEffect(()=>{
    if(blocked||visible||!unattendedDue())return
    // An open question or another task may still be in the way.
    const attempt=()=>{const next=unattendedDue();if(next)void execute(next.row,next.due,true)}
    attempt()
    const timer=setInterval(attempt,3000)
    return ()=>clearInterval(timer)
  },[blocked,visible,dues,rows])
  const first=queue[0]
  const status=first&&(first.due.result==='failed'?t('Tamamlanamadı','Did not finish'):
    first.due.result==='started'?active?t('Çalışıyor','Running'):t('Yarıda kalmış olabilir','May have been interrupted'):
    Date.now()-first.due.due>120000?new Date(first.due.due).toLocaleString(tr?'tr-TR':'en-US',{dateStyle:'short',timeStyle:'short'}):'')
  const bar=!covered&&(first||trouble)?<div className={visible?'taskDue inPanel':'taskDue'} role="status"><AlarmClock/>
    <span>{first?first.row.title:trouble}<small>{first&&[status,trouble&&!first.due.result&&trouble,queue.length>1&&'+'+(queue.length-1)].filter(Boolean).join(' · ')}</small></span>
    {first&&!onlyNote(first.row.id)&&<button disabled={blocked||active} title={blocked?t('Önce açık işi veya taslağı bitir.','Finish the current reply or draft first.'):undefined} onClick={()=>void execute(first.row,first.due)}><Play/>{t('Başlat','Start')}</button>}
    <button aria-label={t('Kapat','Dismiss')} disabled={!!first&&active} onClick={()=>{tell('');if(first)void change(oneTime(first.row.id)?{op:'remove',id:first.row.id}:{op:'seen',firing:first.due.id,result:'dismissed'})}}><X/></button></div>:null
  if(!visible)return bar
  return <section className="desk">
    <div className="deskHead"><AlarmClock/><b>{t('Görevler','Tasks')}</b><button onClick={close} aria-label={t('Kapat','Close')}><X/></button></div>
    <div className="deskBody">
      {bar}
      {offline&&<small role="alert">{t('Zamanlayıcıya ulaşılamıyor. Hatırlatmalar şu an çalışmıyor.','The scheduler is unavailable. Reminders are not running.')}</small>}
      <small>{t('Bu cihazda saklanır, MERGEN tepside beklerken de çalışır. Sohbete “10 dakika sonra su içmemi hatırlat” da yazabilirsin.','Saved locally. Also runs while MERGEN waits in the tray. You can also write “Remind me to drink water in 10 minutes” in a chat.')}</small>
      {candidate&&<button className="suggest" onClick={()=>{type(candidate.prompt);choose(candidate.steps);name(candidate.prompt.slice(0,42));automatic(false)}}><Plus/>{t('Başarılı adımları kullan','Reuse successful steps')}</button>}
      {last&&<button className="suggest" onClick={()=>{type(last);choose(undefined);automatic(false)}}>{t('Son isteği kullan','Use last request')}</button>}
      <form onSubmit={async e=>{
        e.preventDefault()
        const stamp=due?Date.parse(due):undefined
        if(due&&(!stamp||stamp<=Date.now()))return warn(t('Gelecek bir zaman seç.','Select a future time.'))
        if(rows.length>=50)return warn(t('En fazla 50 görev.','Maximum 50 tasks.'))
        const label=title.trim()||prompt.trim().slice(0,45)
        if(rows.some(r=>fold(r.title)===fold(label)))return warn(t('Bu ad zaten var. Başka bir ad seç.','Choose a unique name.'))
        const row={id:crypto.randomUUID(),title:label,prompt:prompt.trim(),steps,due:stamp,daily,auto}
        if(!row.prompt||!await change({op:'add',task:row}))return
        name('');type('');schedule('');choose(undefined);repeat(false);automatic(false);warn(t('Kaydedildi.','Saved.'))
      }}>
        <input placeholder={t('Görev adı','Task title')} maxLength={65} value={title} onChange={e=>name(e.target.value)}/>
        <textarea placeholder={t('Örn. Bugünün teknoloji haberlerini araştır','e.g. Research today’s tech news')} required maxLength={800} value={prompt} onChange={e=>{choose(undefined);automatic(false);type(e.target.value)}}/>
        {steps?.map((s,i)=><small key={i}>{i+1}. {actionName(s.op,tr)} · {targetOf(s,tr)}</small>)}
        <label>{t('İsteğe bağlı zaman','Optional time')}<input type="datetime-local" value={due} onChange={e=>schedule(e.target.value)}/></label>
        {due&&<label><input type="checkbox" checked={daily} onChange={e=>repeat(e.target.checked)}/>{t('Her gün','Daily')}</label>}
        {due&&automatable(steps)&&<label><input type="checkbox" checked={auto} onChange={e=>automatic(e.target.checked)}/>{t('Saati gelince otomatik çalıştır','Run automatically on time')}</label>}
        <button className="go" disabled={!prompt.trim()}><Check/>{t('Kaydet','Save')}</button>
      </form>
      <small role="status">{note}</small>
      {rows.map(row=><div key={row.id} className="chosen">
        <b>{row.title}</b>{!onlyNote(row.id)&&<p>{row.prompt}</p>}
        {runnable(row)&&row.steps?.map((s,i)=><small key={i}>{i+1}. {actionName(s.op,tr)} · {targetOf(s,tr)}</small>)}
        {!onlyNote(row.id)&&<small>{tr?'“'+row.title+' görevini çalıştır”':'“Run task '+row.title+'”'}</small>}
        {row.last==='failed'&&<small>{t('Son çalıştırma tamamlanamadı','The last run did not finish')}</small>}
        {!runnable(row)&&<small>{t('Adımlar geçersiz, çalıştırılamaz','Invalid steps, cannot run')}</small>}
        {row.auto&&row.due&&<small>{t('Otomatik başlatma açık','Auto-start on')}</small>}
        {row.due&&<small>{new Date(row.due).toLocaleString(tr?'tr-TR':'en-US')} {row.daily?'↻':''}</small>}
        <div className="duo">{!onlyNote(row.id)&&<button disabled={blocked} onClick={()=>void execute(row)}><Play/>{t('Başlat','Run')}</button>}
        <button onClick={()=>void change({op:'remove',id:row.id})} aria-label={t('Görevi kaldır','Remove task')}><Trash2/></button></div>
      </div>)}
    </div>
  </section>
}
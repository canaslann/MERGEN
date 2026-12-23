import {useEffect,useRef,useState} from 'react'
import {AlarmClock,Check,Play,Plus,Trash2,X} from 'lucide-react'
import {rpc,actionName} from './chat'
import {fold} from './screenPlan'
import type {Step} from './intent.ts'
import {targetOf} from './actions.ts'

type Routine={id:string,title:string,prompt:string,steps?:Step[],due?:number,daily?:boolean,auto?:boolean}
type Props={tr:boolean,blocked:boolean,close:()=>void,visible:boolean,last?:string,run:(q:string,steps?:Step[])=>Promise<string|undefined>}
const key='mergen.routines.v1'
function initial():Routine[]{
  try{const rows=JSON.parse(localStorage.getItem(key)||'[]')
    return Array.isArray(rows)?rows.filter(row=>row&&typeof row.title==='string'&&typeof row.prompt==='string'&&row.prompt.trim()&&typeof row.id==='string'&&(!row.steps||validSteps(row.steps))&&(!row.due||Number.isFinite(row.due))).slice(0,50):[]
  }catch{return []}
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
const automatable=(steps?:Step[])=>!!steps?.length&&validSteps(steps)&&steps.every(s=>unattended.has(s.op))
export function namedTask(input:string){
  const words=fold(input).replace(/[.!?]+$/,'')
  const name=words.match(/^(.+?) gorevini (?:calistir|baslat)$/)?.[1]||words.match(/^run task (.+)$/)?.[1]
  if(!name)return
  const rows=initial().filter(r=>fold(r.title)===name)
  return rows.length===1?rows[0]:null
}
export function Routines({tr,blocked,close,visible,last,run}:Props){
  const t=(a:string,b:string)=>tr?a:b
  const [rows,set]=useState(initial)
  const [title,name]=useState('')
  const [prompt,type]=useState('')
  const [due,schedule]=useState('')
  const [daily,repeat]=useState(false)
  const [auto,automatic]=useState(false)
  const [note,warn]=useState('')
  const [candidate,learn]=useState<{prompt:string,steps:Step[]}>()
  const [steps,choose]=useState<Step[]>()
  const [ready,notify]=useState<Routine>()
  const running=useRef(false)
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
  function save(next:Routine[]){
    try{localStorage.setItem(key,JSON.stringify(next));set(next);return true}
    catch{warn(t('Yerel kayıt başarısız.','Local storage unavailable.'));return false}
  }
  async function execute(row:Routine){
    if(blocked||running.current||document.querySelector('dialog[open]'))return
    running.current=true
    try{
      const policy=await rpc<{paused:boolean}>({op:'permissions'})
      if(policy.paused){notify(row);warn(t('Araçlar durduruldu.','Tools paused.'));return}
      if(row.steps&&!validSteps(row.steps))return
      notify(undefined);close()
      const reply=await current.current(row.prompt,row.steps)
      if(!reply)notify(row)
    }catch{notify(row);warn(t('Görev başlatılamadı.','Task unavailable.'))}
    finally{running.current=false}
  }
  useEffect(()=>{
    if(blocked||visible||ready)return
    const timer=setInterval(()=>{
      if(running.current||document.querySelector('dialog[open]'))return
      const row=rows.find(r=>r.due&&r.due<=Date.now())
      if(!row)return
      const next=new Date()
      const at=new Date(row.due!)
      next.setHours(at.getHours(),at.getMinutes(),0,0)
      if(next.getTime()<=Date.now())next.setDate(next.getDate()+1)
      if(!save(rows.map(r=>r===row?{...r,due:r.daily?next.getTime():undefined}:r)))return
      if(row.auto===true&&automatable(row.steps)&&Date.now()-row.due!<120000)void execute(row)
      else notify(row)
    },5000)
    return ()=>clearInterval(timer)
  },[blocked,visible,ready,rows])
  if(!visible)return ready&&!blocked?<div className="taskDue" role="status"><AlarmClock/>{ready.title}<button onClick={()=>void execute(ready)}><Play/>{t('Başlat','Start')}</button><button aria-label={t('Kapat','Dismiss')} onClick={()=>notify(undefined)}><X/></button></div>:null
  return <section className="desk">
    <div className="deskHead"><AlarmClock/><b>{t('Görevler','Tasks')}</b><button onClick={close} aria-label={t('Kapat','Close')}><X/></button></div>
    <div className="deskBody">
      <small>{t('Bu cihazda saklanır. Zamanlama MERGEN açıkken çalışır.','Saved locally. Scheduling runs while MERGEN is open.')}</small>
      {candidate&&<button className="suggest" onClick={()=>{type(candidate.prompt);choose(candidate.steps);name(candidate.prompt.slice(0,42));automatic(false)}}><Plus/>{t('Başarılı adımları kullan','Reuse successful steps')}</button>}
      {last&&<button className="suggest" onClick={()=>{type(last);choose(undefined);automatic(false)}}>{t('Son isteği kullan','Use last request')}</button>}
      <form onSubmit={e=>{
        e.preventDefault()
        const stamp=due?Date.parse(due):undefined
        if(due&&(!stamp||stamp<=Date.now()))return warn(t('Gelecek bir zaman seç.','Select a future time.'))
        if(rows.length>=50)return warn(t('En fazla 50 görev.','Maximum 50 tasks.'))
        const label=title.trim()||prompt.trim().slice(0,45)
        if(rows.some(r=>fold(r.title)===fold(label)))return warn(t('Bu ad zaten var. Başka bir ad seç.','Choose a unique name.'))
        const row={id:crypto.randomUUID(),title:label,prompt:prompt.trim(),steps,due:stamp,daily,auto}
        if(!row.prompt||!save([row,...rows]))return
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
        <b>{row.title}</b><p>{row.prompt}</p>
        {row.steps?.map((s,i)=><small key={i}>{i+1}. {actionName(s.op,tr)} · {targetOf(s,tr)}</small>)}
        <small>{tr?'“'+row.title+' görevini çalıştır”':'“Run task '+row.title+'”'}</small>
        {row.auto&&row.due&&<small>{t('Otomatik başlatma açık','Auto-start on')}</small>}
        {row.due&&<small>{new Date(row.due).toLocaleString(tr?'tr-TR':'en-US')} {row.daily?'↻':''}</small>}
        <div className="duo"><button disabled={blocked} onClick={()=>void execute(row)}><Play/>{t('Başlat','Run')}</button>
        <button onClick={()=>{if(save(rows.filter(r=>r!==row))&&ready?.id===row.id)notify(undefined)}} aria-label={t('Görevi kaldır','Remove task')}><Trash2/></button></div>
      </div>)}
    </div>
  </section>
}
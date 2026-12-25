import {useEffect,useRef,useState} from 'react'
import {ArrowDown,ArrowUp,AudioLines,Eye,Maximize2,Minimize2,MousePointer2,RefreshCw,Scan,Square,X} from 'lucide-react'
import {rpc,needsReview} from './chat'
import {parseActions,fold,controlList,mayPursue,checkStep,settle,riskyFor,type Action,type Step} from './screenPlan'
import {LiveVoice} from './LiveVoice'
import {keyName} from './shortcut'

type Target={hwnd:number,pid:number,born:number,title:string,app:string}
type Item={index:number,identity:string,label:string,role:string,clickable:boolean,writable:boolean,scroll:boolean,focused?:boolean,x:number,y:number,width:number,height:number}
type Frame={items:Item[],image:string,stamp:string}
type Point={x:number,y:number}
type Props={tr:boolean,close:()=>void,mic:string,initial?:string}
const usable=(c:Item)=>c.clickable||c.writable||c.scroll
// Overlays stay on top of every other window without being used.
const overlay=/overlay|nvidia|textinput|screenclip|widgets|rainmeter/i

export function ScreenDesk({tr,close,mic,initial}:Props){
  const t=(a:string,b:string)=>tr?a:b
  const [windows,list]=useState<Target[]>([])
  const [target,select]=useState<Target>()
  const [frame,capture]=useState<Frame>()
  const [item,pick]=useState<Item>()
  const [point,mark]=useState<Point>()
  const [busy,wait]=useState('')
  const [info,tell]=useState('')
  const [query,change]=useState(initial||'')
  const [filter,find]=useState('')
  const [value,fill]=useState('')
  const [voice,talk]=useState(false)
  const [history,record]=useState<string[]>([])
  const [wide,expand]=useState(false)
  const [live,follow]=useState(false)
  const activity=useRef({volume:0})
  const job=useRef<AbortController|null>(null)
  // A request that opened this panel runs once, after the window is read.
  const first=useRef(initial||'')
  const [queued,start]=useState('')
  useEffect(()=>{
    if(!queued||busy||!target||!frame)return
    start('')
    void execute(queued)
  },[queued,busy,target,frame])
  const stop=()=>{if(job.current)tell(t('Durduruldu. Son adımı pencerede kontrol et.','Stopped. Check the last action in the window.'));job.current?.abort();job.current=null;wait('');follow(false)}
  const reset=()=>{capture(undefined);pick(undefined);mark(undefined);fill('');find('');record([]);tell('');follow(false)}
  async function run(label:string,work:(signal:AbortSignal)=>Promise<string>){
    if(job.current)return
    const controller=job.current=new AbortController()
    wait(label);tell('')
    try{
      const answer=await work(controller.signal)
      if(!controller.signal.aborted){tell(answer);return answer}
    }catch(e){
      if(controller.signal.aborted)return
      follow(false)
      const error=String(e)
      if(error==='changed'){reset();select(undefined)}
      if(target&&frame&&(error==='operation'||error==='timeout')){
        try{await read(target,controller.signal)}catch{if(!controller.signal.aborted){reset();select(undefined)}}
        if(controller.signal.aborted)return
      }
      const note=error==='permission'?t('İzin verilmedi.','Permission denied.'):
        error==='changed'?t('Pencere kapandı veya içeriği değişti. Pencereyi tekrar seç.','The window closed or its content changed. Select it again.'):
        error==='blocked'?t('Korumalı veya salt okunur alan.','Protected or read-only control.'):
        error==='unsupported'?t('Bu öğe işlemi desteklemiyor.','This control does not support the action.'):
        error==='focus'?t('Pencere öne getirilemedi. Hedefi açıp tekrar dene.','Could not focus the window. Bring it forward and try again.'):
        t('Sonuç doğrulanamadı. Tekrar denemeden önce pencereyi kontrol et.','Could not verify the outcome. Check the window before retrying.')
      tell(note);return note
    }finally{if(job.current===controller){job.current=null;wait('')}}
  }
  function refresh(){
    stop();reset();select(undefined)
    void run(t('Pencereler aranıyor','Finding windows'),async signal=>{
      const result=await rpc<{windows:Target[]}>({op:'screenList',private:true},signal)
      list(result.windows)
      if(!result.windows.length)return t('Açık pencere bulunamadı.','No visible windows.')
      // Windows lists them front to back, so the first is the one used last.
      const recent=result.windows.find(w=>!overlay.test(w.app+' '+w.title))
      if(!recent)return ''
      select(recent)
      await read(recent,signal)
      const wanted=first.current
      first.current=''
      if(wanted&&parseActions(wanted).length&&!await needsReview())start(wanted)
      return t('Bir öğe seç veya ne yapmak istediğini söyle.','Select a control or describe the task.')
    })
  }
  useEffect(()=>{
    const exit=()=>{stop();close()}
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]')){if(job.current)stop();else if(wide)expand(false);else if(!voice)exit()}}
    window.addEventListener('mergen-stop',exit)
    window.addEventListener('keydown',key)
    return ()=>{stop();window.removeEventListener('mergen-stop',exit);window.removeEventListener('keydown',key)}
  },[voice,wide])
  useEffect(()=>{refresh()},[])
  async function read(win:Target,signal:AbortSignal){
    const next=await rpc<Frame>({op:'screenRead',target:win,private:true},signal)
    if(signal.aborted)throw 'permission'
    capture(next);pick(undefined);mark(undefined)
    return next
  }
  function load(win:Target){
    reset();select(win)
    void run(t('Pencere okunuyor','Reading window'),async signal=>{
      await read(win,signal)
      return t('Bir öğe seç veya ne yapmak istediğini söyle.','Select a control or describe the task.')
    })
  }
  useEffect(()=>{
    if(!live||!target||busy||item||point||voice)return
    const timer=setTimeout(()=>void run(t('Yenileniyor','Refreshing'),async signal=>{await read(target,signal);return ''}),3000)
    return ()=>clearTimeout(timer)
  },[live,target,busy,item,point,frame,voice])
  function choose(c:Item){
    follow(false);pick(c);mark(undefined);fill('');find('')
  }
  async function locate(snapshot:Frame,prompt:string,signal:AbortSignal,kind?:Action['kind']){
    const options=snapshot.items.filter(i=>kind==='click'?i.clickable:kind==='fill'?i.writable:kind?i.scroll:usable(i))
    const input=fold(prompt)
    // "araya" and "tamama" still name the controls Ara and Tamam.
    const named=(label:string)=>input===label||input.startsWith(label)&&/^'?(?:[yns]?[aeiu]|[yns]?[iu]n[ae])$/.test(input.slice(label.length))
    let direct=options.filter(i=>i.label&&fold(i.label)===input)
    if(!direct.length)direct=options.filter(i=>i.label&&named(fold(i.label)))
    if(direct.length===1)return direct[0]
    if(!input&&kind==='fill'){
      const focused=options.filter(i=>i.focused)
      if(focused.length===1)return focused[0]
      const search=options.filter(i=>/\b(?:ara|arama|search|adres|address)\b/.test(fold(i.label)))
      if(options.length>1&&search.length===1)return search[0]
    }
    if(direct.length>1||!options.length)return
    if(!input)return options.length===1?options[0]:undefined
    const context=controlList(options,prompt)
    const result=await rpc<{choices:number[]}>({op:'screenPlan',private:true,prompt,context},signal)
    if(result.choices.length===1)return options.find(i=>i.index===result.choices[0])
  }
  async function execute(prompt:string,spoken=false){
    if(!target||!frame)return
    change(prompt);follow(false)
    const actions=parseActions(prompt)
    if(!actions.length&&!spoken&&mayPursue(prompt))return pursue(prompt)
    if(!actions.length){
      const note=t('Bunu anlayamadım. Örnek: Arama alanına Ankara yaz ve enter’a bas.','I did not get that. Try: Type Ankara into Search and press Enter.')
      tell(note);return note
    }
    return run(t('Plan hazırlanıyor','Preparing plan'),async signal=>{
      let current=await read(target,signal)
      let done=0,uncertain=false,filled:Item|undefined
      for(const step of actions){
        const status=(done+1)+' / '+actions.length+' · '+(step.label||step.text||(step.kind==='enter'?'Enter':t('Pencere','Window')))
        wait(status)
        const aimless=step.kind==='focus'||step.kind==='enter'
        let hit=step.kind==='enter'?filled:aimless?undefined:await locate(current,step.label,signal,step.kind)
        if(!hit&&!aimless){
          await new Promise(resolve=>setTimeout(resolve,500))
          current=await read(target,signal)
          hit=await locate(current,step.label,signal,step.kind)
          if(!hit)return status+t(' · Hedef bulunamadı. Öğeyi elle seç veya isteğini değiştir.',' · No unique target. Select a control or change the task.')
        }
        if(hit)choose(hit)
        // The named control was missing and the model offered this one instead.
        if(hit&&step.kind==='click'&&riskyFor(prompt,hit.label))return status+' · '+t('En yakın öğe: ','Closest control: ')+hit.label+t('. İstediğin buysa kendin tıkla.','. Click it yourself if that is the one.')
        if(step.kind==='fill')filled=hit
        if(signal.aborted)throw 'permission'
        const result=await rpc<{verified:boolean}>({op:'screenAct',kind:step.kind,target,identity:hit?.identity,text:step.text||'',private:true},signal)
        done++
        record(old=>[...old.slice(-5),status])
        await new Promise(resolve=>setTimeout(resolve,400))
        const next=await read(target,signal)
        if(!result.verified){
          uncertain=true
          const changed=JSON.stringify(current.items)!==JSON.stringify(next.items)
          if(!changed||step.kind!=='click'&&step.kind!=='enter')return status+t(' · Sonucu doğrulayamadım. Pencereyi kontrol et.',' · Unverified. Check the window.')
          if(done===actions.length)return status+t(' · Pencere değişti. Sonucu kontrol et.',' · Window changed. Review the result.')
        }
        current=next
      }
      if(uncertain)return t('Adımlar uygulandı. Tıklamaların sonucunu pencereden kontrol et.','Actions sent. Review the clicks in the window.')
      return done+t(' adım doğrulandı.',' steps verified.')
    })
  }
  // Look, choose one step, act, look again. Every step goes through the same
  // permission and window checks as a click made by hand.
  async function pursue(goal:string){
    if(!target)return
    return run(t('Pencereye bakılıyor','Looking at the window'),async signal=>{
      const done:string[]=[]
      const tried=new Set<string>()
      let current=await read(target,signal)
      let last:Item|undefined,before=''
      const sofar=()=>done.length?t(' Yapılanlar: ',' Done so far: ')+done.length+t(' adım.',' steps.'):''
      for(let turn=1;turn<=8;turn++){
        wait(turn+' / 8 · '+t('Sonraki adım seçiliyor','Choosing the next step'))
        const context=controlList(current.items.filter(i=>usable(i)&&(i.label||i.scroll)),goal)
        if(!context)return t('Bu pencere öğelerini Windows’a bildirmiyor. ','This window does not expose its controls. ')+sofar()
        const chosen=await rpc<Step>({op:'screenStep',private:true,prompt:goal,window:target.title.slice(0,200),context,done},signal)
        if(signal.aborted)throw 'permission'
        const step=settle(goal,chosen,current.items.find(i=>i.index===chosen.index),{kind:before,item:last})
        if(step.kind==='done')return done.length?t('Bitti görünüyor. Sonucu pencereden kontrol et.','This looks finished. Check the result in the window.')+sofar():
          t('Yapılacak bir adım bulamadım. Pencere zaten istediğin durumda olabilir.','I found nothing to do. The window may already be as you want.')
        const item=step.kind==='enter'?last&&current.items.find(i=>i.identity===last!.identity)||last:current.items.find(i=>i.index===step.index)
        const verdict=step.kind==='none'?'none':checkStep(goal,step,item,last)
        const name=item?.label||item?.role||''
        if(verdict==='risky'){
          choose(item!)
          return '“'+name+'” '+t('düğmesinden önce durdum. İsteğinde bu yoktu. İstiyorsan kendin tıkla.','is where I stopped. You did not ask for it. Click it yourself if you want it.')+sofar()
        }
        if(verdict==='text')return t('Yazılacak metni isteğinde bulamadım. Metni tırnak içinde yaz.','I could not find the text to type in your request. Put it in quotes.')+sofar()
        const mark=step.kind+'|'+(item?.identity||'')+'|'+(step.text||'')+'|'+JSON.stringify(current.items)
        const again=done.slice(-2).filter(d=>d.startsWith((step.kind+' '+name).slice(0,120))).length===2&&step.kind==='click'
        if(verdict==='none'||again||tried.has(mark))return t('Sonraki adımı bulamadım. Öğeyi elle seçebilir veya isteğini daha açık yazabilirsin.','I could not find the next step. Select a control or describe it more precisely.')+sofar()
        tried.add(mark)
        const status=step.kind+' · '+name
        wait(turn+' / 8 · '+status)
        if(item)pick(item)
        const result=await rpc<{verified:boolean}>({op:'screenAct',kind:step.kind,target,identity:item?.identity,text:step.kind==='fill'?step.text!.trim():'',private:true},signal)
        await new Promise(resolve=>setTimeout(resolve,600))
        const next=await read(target,signal)
        const changed=JSON.stringify(current.items)!==JSON.stringify(next.items)
        done.push((step.kind+' '+name).slice(0,120)+(step.kind==='fill'?' = '+step.text!.trim().slice(0,80):'')+(result.verified||changed?' (worked)':' (no visible change)'))
        record(old=>[...old.slice(-7),status])
        if(item&&step.kind!=='down'&&step.kind!=='up'){last=item;before=step.kind}
        current=next
      }
      return t('8 adımda durdum. Pencereyi kontrol et, gerekirse kalan kısmı yaz.','I stopped after 8 steps. Check the window and describe what is left.')
    })
  }
  async function ask(prompt:string,visual=false){
    if(!target||!frame||!prompt.trim())return
    follow(false);change(prompt)
    return run(visual?t('Görsel inceleniyor','Analyzing image'):t('Hedef aranıyor','Locating target'),async signal=>{
      const snapshot=await read(target,signal)
      if(visual){
        if(!snapshot.image)return t('Bu pencere görüntü sağlamıyor.','No image available.')
        const result=await rpc<{answer:string}>({op:'screenVision',private:true,prompt,image:snapshot.image},signal)
        return result.answer
      }
      const match=await locate(snapshot,prompt,signal)
      if(!match)return t('Uygun bir kontrol bulamadım. Önizlemeden seçim yapabilirsin.','No clear match. Select an element in the preview.')
      choose(match)
      return t('Önerilen hedef · ','Suggested target · ')+(match.label||match.role)
    })
  }
  function act(kind:string){
    if(!target||!frame)return
    follow(false)
    void run(t('İşlem ve kontrol','Applying and checking'),async signal=>{
      const result=await rpc<{verified:boolean}>({op:'screenAct',kind,target,identity:item?.identity,
        text:kind==='fill'?value:'',stamp:frame.stamp,...point,private:true},signal)
      const name=item?.label||item?.role||target.app
      record(old=>[...old.slice(-5),name+' · '+kind])
      fill('')
      await new Promise(done=>setTimeout(done,380))
      const fresh=await read(target,signal)
      const changed=frame.image!==fresh.image||JSON.stringify(frame.items)!==JSON.stringify(fresh.items)
      return result.verified?t('Sonuç doğrulandı.','Result verified.'):changed?
        t('Pencere değişti. Sonucu önizlemeden kontrol et.','Window changed. Check the result in the preview.'):
        t('İstek gönderildi, değişiklik doğrulanamadı.','Action sent, no change confirmed.')
    })
  }
  const controls=frame?.items.filter(c=>fold(c.label+' '+c.role).includes(fold(filter)))||[]
  return <section className={wide?'desk expanded':'desk'} aria-label={t('Ekran yardımı','Screen assistance')}>
    <div className="deskHead"><Scan/><b>{t('Ekran yardımı','Screen assistance')}</b>
      <button aria-label={wide?t('Daralt','Collapse'):t('Genişlet','Expand')} onClick={()=>expand(!wide)}>{wide?<Minimize2/>:<Maximize2/>}</button>
      <button disabled={!!busy} onClick={refresh} title={t('Pencereleri yenile','Refresh windows')}><RefreshCw/></button>
      <button aria-label={t('Ekran yardımını kapat','Close screen assistance')} onClick={()=>{stop();close()}}><X/></button>
    </div>
    <div className="deskBody">
      <select aria-label={t('Hedef pencere','Target window')} disabled={!!busy} value={target?.hwnd||''} onChange={e=>{
        const win=windows.find(w=>String(w.hwnd)===e.target.value)
        if(win)load(win);else{reset();select(undefined)}
      }}>
        <option value="">{t('Bir pencere seç','Choose window')}</option>
        {windows.map(w=><option key={w.hwnd} value={w.hwnd}>{w.app} · {w.title}</option>)}
      </select>
      {!frame&&<div className="deskEmpty"><Eye/><b>{t('Yalnızca seçtiğin pencere','Only your selected window')}</b>
        <p>{t('Seçtiğinde pencere görüntüsü ve erişilebilir öğeler bu bilgisayarda işlenir. Hassas bilgileri önce gizle.','Window content and controls are processed locally on selection. Hide sensitive data first.')}</p></div>}
      {target&&<div className="duo">
        <button disabled={!!busy} onClick={()=>load(target)}><RefreshCw/>{t('Yenile','Refresh')}</button>
        <button disabled={!frame||!!busy||voice} aria-pressed={live} onClick={()=>{pick(undefined);mark(undefined);follow(!live)}}>{live?t('İzlemeyi durdur','Stop watching'):t('Canlı izle','Watch window')}</button>
        <button disabled={!frame||!!busy} onClick={()=>act('focus')}>{t('Öne getir','Focus')}</button>
      </div>}
      {frame?.image&&<div className="frame">
        <img src={'data:image/jpeg;base64,'+frame.image} alt={t('Pencere önizlemesi','Window preview')} draggable={false}
          onClick={e=>{
            if(busy)return
            const rect=e.currentTarget.getBoundingClientRect()
            const x=(e.clientX-rect.left)/rect.width,y=(e.clientY-rect.top)/rect.height
            const hit=frame.items.filter(c=>usable(c)&&x>=c.x&&x<c.x+c.width&&y>=c.y&&y<c.y+c.height).sort((a,b)=>a.width*a.height-b.width*b.height)[0]
            if(hit&&!e.shiftKey)choose(hit)
            else{follow(false);pick(undefined);mark({x,y})}
          }}/>
        {item&&<i style={{left:item.x*100+'%',top:item.y*100+'%',width:item.width*100+'%',height:item.height*100+'%'}}/>}
        {point&&<MousePointer2 style={{left:point.x*100+'%',top:point.y*100+'%'}}/>}
      </div>}
      {frame&&<><small>{t('Örn. Arama alanına Ankara yaz ve enter’a bas.','Try: Type Ankara into Search and press Enter.')}</small><input placeholder={t('Örn. Ayarlar nerede?','e.g. Where are settings?')} maxLength={300} disabled={!!busy} value={query} onChange={e=>change(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)void (parseActions(query).length?execute(query):ask(query))}}/>
        <div className="duo">
          <button disabled={!query||!!busy} className="go" onClick={()=>void ask(query)}>{t('Bana göster','Show me')}</button>
          <button disabled={!query||!!busy} onClick={()=>void execute(query)}>{t('Uygula','Run')}</button>
          <button disabled={!query||!frame.image||!!busy} onClick={()=>void ask(query,true)}>{t('Görsele sor','Ask about image')}</button>
          <button disabled={!!busy} aria-pressed={voice} onClick={()=>{follow(false);talk(!voice)}} aria-label={t('Sesle yönlendir','Voice guidance')}><AudioLines/></button>
        </div>
        {voice&&<LiveVoice tr={tr} id={mic} activity={activity} close={()=>talk(false)} interrupt={stop}
          ask={q=>parseActions(q).length?execute(q,true):ask(q,/(?:görüyorsun|açıkla|oku|describe|read|explain)/iu.test(q))}/>}
      </>}
      <div role="status" className="deskStatus">{busy||info}
        {busy&&<button onClick={stop}><Square/>{t('Durdur','Stop')}</button>}
      </div>
      {frame&&<>
        {item&&<div className="chosen"><b>{item.label||item.role}</b>
          {item.writable&&<input placeholder={t('Yeni alan değeri','Replace field value')} value={value} onChange={e=>fill(e.target.value)} maxLength={2000}/>}
          <div className="duo">{item.writable&&<button disabled={!!busy||!value} onClick={()=>act('fill')}>{t('Alanı değiştir','Replace field')}</button>}
          {item&&frame.image&&<button disabled={!!busy} onClick={()=>{pick(undefined);mark({x:item.x+item.width/2,y:item.y+item.height/2})}}>{t('Noktayı seç','Select point')}</button>}
          {item.clickable&&<button disabled={!!busy} onClick={()=>act('click')}>{t('Tıkla','Click')}</button>}
          {item.scroll&&<><button aria-label={t('Yukarı kaydır','Scroll up')} disabled={!!busy} onClick={()=>act('up')}><ArrowUp/></button><button aria-label={t('Aşağı kaydır','Scroll down')} disabled={!!busy} onClick={()=>act('down')}><ArrowDown/></button></>}</div></div>}
        {point&&<div className="duo"><button disabled={!!busy} onClick={()=>act('point')}>{t('İmleci taşı','Point')}</button><button disabled={!!busy} onClick={()=>act('clickPoint')}>{t('Noktaya tıkla','Click point')}</button></div>}
        <input placeholder={t('Öğelerde ara','Filter controls')} value={filter} onChange={e=>find(e.target.value)}/>
        <div className="nodes">{controls.map(c=><button key={c.index} disabled={!!busy} aria-pressed={c===item} onClick={()=>choose(c)}>{c.label||'—'}<small>{tr?({Button:'Düğme',Edit:'Metin alanı',TitleBar:'Başlık',MenuBar:'Menü',MenuItem:'Seçenek',Hyperlink:'Bağlantı',CheckBox:'Onay kutusu',TabItem:'Sekme',Document:'Belge'} as Record<string,string>)[c.role]||c.role:c.role}</small></button>)}</div>
        <small>{t('Nokta seçimi için Shift + tık · Acil durdurma ','Shift + click to choose a point · Emergency stop ')+keyName()}</small>
        {history.map((h,i)=><small key={i}>{i+1}. {h}</small>)}
      </>}
    </div>
  </section>
}
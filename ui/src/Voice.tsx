import {useEffect,useRef,useState} from 'react'
import {AudioLines,Mic,Check,Square,X,Pause,Play,LoaderCircle} from 'lucide-react'
import {localTool} from './chat'
import {openMicrophone,type Microphone} from './microphone'
import {Talker,voiceName,type VoiceName} from './talker'
import type {Language} from './languages'

const labels={
  tr:{microphone:'Mikrofon',default:'Sistem varsayılanı',test:'Mikrofonu dene',stop:'Durdur',dictate:'Dikte',cancel:'Vazgeç',
    pause:'Duraklat',resume:'Devam et',paused:'Duraklatıldı',decode:'Ses işlenemedi. Tekrar dene.',busy:'Mikrofon başka bir uygulamada kullanılıyor olabilir.',
    listening:'Dinliyorum',working:'Yazıya dönüştürülüyor…',permission:'Mikrofona erişilemedi. Windows izinlerini ve seçili aygıtı kontrol et.',
    empty:'Konuşma algılanmadı. Tekrar dene.',missing:'Yerel ses modeli açılamadı. Mikrofon bileşenini kontrol et.',
    hint:'Dikte ve yanıt dili otomatik. Ses bu bilgisayarda işlenir. Metni kontrol edip kendin gönderirsin.',
    devices:'Aygıt adları için mikrofonu dene.',unavailable:'Seçili aygıt bağlı değil'},
  en:{microphone:'Microphone',default:'System default',test:'Test microphone',stop:'Stop',dictate:'Dictate',cancel:'Cancel',
    pause:'Pause',resume:'Resume',paused:'Paused',decode:'Audio could not be processed. Try again.',busy:'The microphone may be in use by another app.',
    listening:'Listening',working:'Transcribing…',permission:'Cannot access the microphone. Check Windows permissions and your selected device.',
    empty:'No speech detected. Try again.',missing:'Could not load local speech recognition.',
    hint:'Speech and reply languages are automatic. Audio stays on this device. Review your text before sending.',
    devices:'Test the microphone to see device names.',unavailable:'Selected device disconnected'}
}
async function input(id:string,capture?:string){
  return localTool('microphone',()=>navigator.mediaDevices.getUserMedia({video:false,audio:{deviceId:id?{exact:id}:undefined,channelCount:1,noiseSuppression:true,echoCancellation:true,autoGainControl:true}}),capture)
}
type VolumeRef={current:{volume:number}}
function Meter({stream,activity}:{stream:MediaStream,activity?:VolumeRef}){
  const el=useRef<HTMLCanvasElement>(null)
  useEffect(()=>{
    const ctx=new AudioContext()
    const analyser=ctx.createAnalyser()
    analyser.fftSize=1024
    ctx.createMediaStreamSource(stream).connect(analyser)
    const data=new Float32Array(analyser.fftSize)
    const timer=setInterval(()=>{
      analyser.getFloatTimeDomainData(data)
      const volume=Math.min(1,6*Math.sqrt(data.reduce((sum,x)=>sum+x*x,0)/data.length))
      const canvas=el.current
      if(canvas){
        const ctx=canvas.getContext('2d')!
        ctx.clearRect(0,0,520,54)
        for(let i=0;i<104;i++){
          const h=Math.max(3,Math.min(51,Math.abs(data[i*9])*285+volume*10))
          ctx.fillStyle=getComputedStyle(canvas).color
          ctx.fillRect(i*5,27-h/2,3,h)
        }
      }
      if(activity)activity.current.volume=volume
    },75)
    return ()=>{clearInterval(timer);if(activity)activity.current.volume=0;void ctx.close()}
  },[stream,activity])
  return <canvas className="soundTrace" width={520} height={54} ref={el}/>
}
export function MicSettings({lang,id,choose}:{lang:Language,id:string,choose:(id:string)=>void}){
  const t=labels[lang]
  const [devices,setDevices]=useState<MediaDeviceInfo[]>([])
  const [stream,setStream]=useState<MediaStream>()
  const [error,warn]=useState(false)
  const alive=useRef(true)
  async function refresh(){
    const list=await navigator.mediaDevices.enumerateDevices()
    if(alive.current)setDevices(list.filter(d=>d.kind==='audioinput'&&d.deviceId&&d.deviceId!=='default'))
  }
  useEffect(()=>{
    alive.current=true
    void refresh().catch(()=>warn(true))
    navigator.mediaDevices?.addEventListener('devicechange',refresh)
    return ()=>{alive.current=false;navigator.mediaDevices?.removeEventListener('devicechange',refresh)}
  },[])
  useEffect(()=>{
    if(!stream)return
    const timeout=setTimeout(()=>setStream(undefined),15000)
    return ()=>{clearTimeout(timeout);stream.getTracks().forEach(t=>t.stop())}
  },[stream])
  useEffect(()=>{
    const stop=()=>setStream(undefined)
    window.addEventListener('mergen-stop',stop)
    return ()=>window.removeEventListener('mergen-stop',stop)
  },[])
  async function test(){
    if(stream){setStream(undefined);return}
    warn(false)
    try{
      const media=await input(id)
      if(!alive.current){media.getTracks().forEach(t=>t.stop());return}
      setStream(media);await refresh()
    }catch{warn(true)}
  }
  return <div className="micSettings">
    <label>{t.microphone}<select value={id} onChange={e=>{setStream(undefined);choose(e.target.value);warn(false)}}>
      <option value="">{t.default}</option>
      {id&&!devices.some(d=>d.deviceId===id)&&<option value={id}>{t.unavailable}</option>}
      {devices.map((d,i)=><option key={d.deviceId} value={d.deviceId}>{d.label||t.microphone+' '+(i+1)}</option>)}
    </select></label>
    <div><button className="soft" onClick={test}>{stream?<Square/>:<AudioLines/>}{stream?t.stop:t.test}</button>
      {stream?<Meter stream={stream}/>:!devices.length&&<small>{t.devices}</small>}</div>
    <VoiceChoice tr={lang==='tr'}/>
    <small>{error?t.permission:t.hint}</small>
  </div>
}

function VoiceChoice({tr}:{tr:boolean}){
  const [voice,pick]=useState(voiceName)
  const [busy,play]=useState(false)
  const talker=useRef<Talker|undefined>(undefined)
  useEffect(()=>()=>talker.current?.close(),[])
  async function listen(){
    window.dispatchEvent(new Event('mergen-quiet'))
    talker.current?.close()
    const mine=talker.current=new Talker()
    play(true);mine.begin()
    mine.say('Merhaba, ben Mergen. Sana nasıl yardımcı olabilirim?','tr')
    mine.say('I can also speak English whenever you like.','en')
    await mine.end()
    if(talker.current===mine)play(false)
  }
  return <><label>{tr?'MERGEN’in sesi':'MERGEN’s voice'}<select value={voice} onChange={e=>{
    const name=e.target.value as VoiceName
    pick(name);try{localStorage.setItem('mergen.voice',name)}catch{}
  }}>
    <option value="deep">{tr?'Derin ve sakin':'Deep and calm'}</option>
    <option value="clear">{tr?'Net ve kararlı':'Clear and confident'}</option>
    <option value="calm">{tr?'Yumuşak ve sıcak':'Soft and warm'}</option>
  </select></label>
  <div><button className="soft" disabled={busy} onClick={()=>void listen()}><Play/>{tr?'Sesi dinle':'Hear the voice'}</button></div></>
}

export type Transcript={text:string,language:'tr'|'en',alternative?:string,review?:boolean}
const LIMIT=600
export function Dictation({lang,id,append,mode,change,disabled,activity,settings}:{activity:VolumeRef,lang:Language,id:string,append:(s:Transcript)=>void,settings:()=>void,
  mode:string,change:(s:string)=>void,disabled:boolean}){
  const t=labels[lang]
  const mic=useRef<Microphone|undefined>(undefined)
  const [seconds,tick]=useState(0)
  const [error,warn]=useState('')
  const [partial,hear]=useState('')
  const version=useRef(0)
  const elapsed=useRef(0)
  const began=useRef(0)
  function release(){mic.current?.stop();mic.current=undefined;activity.current.volume=0}
  function cancel(){version.current++;release();hear('');change('')}
  useEffect(()=>{
    window.addEventListener('mergen-stop',cancel)
    return ()=>{window.removeEventListener('mergen-stop',cancel);cancel()}
  },[])
  function finish(){
    const open=mic.current
    if(!open)return
    open.enable(false)
    change('processing')
    void open.flush()
  }
  function pause(){
    if(mode==='recording'){
      elapsed.current+=performance.now()-began.current
      mic.current?.enable(false);change('paused')
    }else if(mode==='paused'){
      began.current=performance.now()
      mic.current?.enable(true);change('recording')
    }
  }
  useEffect(()=>{
    if(mode!=='recording')return
    const timer=setInterval(()=>{
      const spent=(elapsed.current+performance.now()-began.current)/1000
      tick(Math.min(LIMIT,Math.floor(spent)))
      if(spent>=LIMIT)finish()
    },200)
    return ()=>clearInterval(timer)
  },[mode])
  useEffect(()=>{
    function key(e:KeyboardEvent){
      if(disabled||e.repeat||document.querySelector('dialog[open]'))return
      if(e.key==='Escape'&&mode){e.preventDefault();cancel()}
      if(e.ctrlKey&&e.shiftKey&&e.code==='Space'){
        e.preventDefault()
        if(!mode)void start()
        else if(mode!=='processing')finish()
      }
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })
  async function start(){
    const token=++version.current
    const mine=()=>token===version.current
    window.dispatchEvent(new Event('mergen-quiet'))
    warn('');tick(0);hear('');change('starting')
    try{
      const open=await openMicrophone(id,{
        hold:true,context:()=>({}),
        level:volume=>{if(mine())activity.current.volume=volume},
        heard:result=>{
          if(!mine())return
          if(result.partial)hear(result.partial)
          if(!result.final&&!result.noise)return
          release();hear('');change('')
          if(result.final)append(result.final)
          else warn(t.empty)
          version.current++
        },
        lost:reason=>{if(mine()){cancel();warn(reason==='voiceMissing'?t.missing:reason==='unavailable'?t.unavailable:t.decode)}}
      })
      if(!mine()){open.stop();return}
      mic.current=open
      elapsed.current=0
      began.current=performance.now()
      change('recording')
    }catch(e){
      if(!mine())return
      const name=e instanceof DOMException?e.name:''
      warn(name==='OverconstrainedError'||name==='NotFoundError'?t.unavailable:name==='NotReadableError'?t.busy:t.permission)
      change('')
    }
  }
  const paused=mode==='paused'
  const waiting=mode==='starting'||mode==='processing'
  return <div className="dictation">
    {error&&<div role="alert">{error}
      <button type="button" onClick={()=>{warn('');settings()}}>{t.microphone}</button>
      <button className="icon" aria-label={t.cancel} onClick={()=>warn('')}><X/></button>
    </div>}
    {mode?<div className="recording">
      <button className="icon" title={t.cancel+' (Esc)'} aria-label={t.cancel} onClick={cancel}><X/></button>
      {waiting?<span role="status"><LoaderCircle className="spin"/>{mode==='processing'?t.working:t.microphone}</span>:<>
        <span className="voiceTime"><b>{paused?t.paused:t.listening}</b> {Math.floor(seconds/60)}:{String(seconds%60).padStart(2,'0')}</span>
        {partial?<span className="dictated" aria-live="polite">{partial.length>160?'…'+partial.slice(-160):partial}</span>
          :mic.current&&!paused?<Meter stream={mic.current.stream}/>:<div className="voiceSpacer"/>}
        <button className="icon" aria-label={paused?t.resume:t.pause} title={paused?t.resume:t.pause} onClick={pause}>
          {paused?<Play/>:<Pause/>}
        </button>
        <button className="soft" aria-label={t.stop} title={t.stop+' (Ctrl+Shift+Space)'} onClick={finish}><Check/><span>{lang==='tr'?'Metne çevir':'Transcribe'}</span></button>
      </>}
    </div>:<button className="voiceStart" title={t.dictate+' (Ctrl+Shift+Space)'} aria-keyshortcuts="Control+Shift+Space"
      aria-label={t.dictate} disabled={disabled} onClick={start}><Mic/><span>{t.dictate}</span></button>}
  </div>
}

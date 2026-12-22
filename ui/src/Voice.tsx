import {useEffect,useRef,useState} from 'react'
import {AudioLines,Mic,Check,Square,X,Pause,Play,LoaderCircle} from 'lucide-react'
import {encode} from './Attachments'
import {localTool,rpc} from './chat'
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
          ctx.fillStyle=i<52?'#9989ee':'#bea8ff'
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
    <small>{error?t.permission:t.hint}</small>
  </div>
}

async function pcm(blob:Blob){
  const context=new OfflineAudioContext(1,1,16000)
  const audio=await context.decodeAudioData(await blob.arrayBuffer())
  const samples=audio.getChannelData(0)
  const ints=new Int16Array(samples.length)
  for(let i=0;i<samples.length;i++)ints[i]=Math.max(-32768,Math.min(32767,Math.round(samples[i]*32768)))
  return encode(new Blob([ints]))
}

export type Transcript={text:string,language:'tr'|'en',alternative?:string,review?:boolean}
export function Dictation({lang,id,append,mode,change,disabled,activity,settings}:{activity:VolumeRef,lang:Language,id:string,append:(s:Transcript)=>void,settings:()=>void,
  mode:string,change:(s:string)=>void,disabled:boolean}){
  const t=labels[lang]
  const recorder=useRef<MediaRecorder|null>(null)
  const [media,setMedia]=useState<MediaStream>()
  const [seconds,tick]=useState(0)
  const [error,warn]=useState('')
  const version=useRef(0)
  function cancel(){
    version.current++
    const r=recorder.current
    if(r&&r.state!=='inactive')r.stop()
    r?.stream.getTracks().forEach(track=>track.stop())
    setMedia(undefined);change('')
  }
  useEffect(()=>{
    window.addEventListener('mergen-stop',cancel)
    return ()=>{window.removeEventListener('mergen-stop',cancel);cancel()}
  },[])
  const elapsed=useRef(0)
  const began=useRef(0)
  function finish(){
    const r=recorder.current
    if(r&&r.state!=='inactive'){
      change('processing')
      r.stop()
    }
  }
  function pause(){
    const r=recorder.current
    if(!r)return
    if(r.state==='recording'){
      elapsed.current+=performance.now()-began.current
      r.pause()
      r.stream.getAudioTracks().forEach(track=>track.enabled=false)
      change('paused')
    }else if(r.state==='paused'){
      began.current=performance.now()
      r.stream.getAudioTracks().forEach(track=>track.enabled=true)
      r.resume()
      change('recording')
    }
  }
  useEffect(()=>{
    if(mode!=='recording')return
    const timer=setInterval(()=>{
      const ms=elapsed.current+performance.now()-began.current
      tick(Math.min(60,Math.floor(ms/1000)))
      if(ms>=60000)finish()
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
        else finish()
      }
    }
    window.addEventListener('keydown',key)
    return ()=>window.removeEventListener('keydown',key)
  })
  async function start(){
    const token=++version.current
    window.dispatchEvent(new Event('mergen-quiet'))
    window.speechSynthesis?.cancel()
    warn('');tick(0);change('starting')
    let stream:MediaStream|undefined
    try{
      const capture=crypto.randomUUID()
      stream=await input(id,capture)
      if(token!==version.current){stream.getTracks().forEach(track=>track.stop());return}
      const r=recorder.current=new MediaRecorder(stream,{audioBitsPerSecond:128000})
      const interrupted=()=>{
        if(token!==version.current||r.state==='inactive')return
        cancel()
        warn(t.unavailable)
      }
      stream.getAudioTracks().forEach(track=>track.addEventListener('ended',interrupted,{once:true}))
      r.onerror=()=>{if(token===version.current){cancel();warn(t.decode)}}
      const chunks:Blob[]=[]
      r.ondataavailable=e=>chunks.push(e.data)
      r.onstop=async()=>{
        r.stream.getTracks().forEach(track=>track.stop())
        if(token!==version.current)return
        setMedia(undefined);change('processing')
        try{
          const data=await pcm(new Blob(chunks,{type:r.mimeType}))
          if(token!==version.current)return
          const result=await rpc<Transcript>({op:'dictate',data,capture})
          if(token===version.current){
            append(result)
            if(result.review)warn(lang==='tr'?'Bazı kelimeler belirsiz. Göndermeden önce metni kontrol et.':'Some words are uncertain. Check the text before sending.')
          }
        }catch(e){if(token===version.current)warn(e==='voiceMissing'?t.missing:e==='noSpeech'?t.empty:t.decode)}
        finally{if(token===version.current)change('')}
      }
      elapsed.current=0
      began.current=performance.now()
      r.start()
      setMedia(stream);change('recording')
    }catch(e){
      stream?.getTracks().forEach(track=>track.stop())
      if(token!==version.current)return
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
        {media&&!paused?<Meter stream={media} activity={activity}/>:<div className="voiceSpacer"/>}
        <button className="icon" aria-label={paused?t.resume:t.pause} title={paused?t.resume:t.pause} onClick={pause}>
          {paused?<Play/>:<Pause/>}
        </button>
        <button className="soft" aria-label={t.stop} title={t.stop+' (Ctrl+Shift+Space)'} onClick={finish}><Check/><span>{lang==='tr'?'Metne çevir':'Transcribe'}</span></button>
      </>}
    </div>:<button className="voiceStart" title={t.dictate+' (Ctrl+Shift+Space)'} aria-keyshortcuts="Control+Shift+Space"
      aria-label={t.dictate} disabled={disabled} onClick={start}><Mic/><span>{t.dictate}</span></button>}
  </div>
}

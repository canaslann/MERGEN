import {useEffect,useRef,useState} from 'react'
import {AudioLines,Mic,Square,X} from 'lucide-react'
import {encode} from './Attachments'
import {rpc} from './chat'
import type {Language} from './languages'

const labels={
  tr:{microphone:'Mikrofon',default:'Sistem varsayılanı',test:'Mikrofonu dene',stop:'Durdur',dictate:'Dikte',cancel:'Vazgeç',
    listening:'Dinliyorum',working:'Yazıya dönüştürülüyor…',permission:'Mikrofona erişilemedi. Windows izinlerini ve seçili aygıtı kontrol et.',
    empty:'Konuşma algılanmadı. Tekrar dene.',missing:'Yerel ses modeli açılamadı. Mikrofon bileşenini kontrol et.',
    hint:'Dikte ve yanıt dili otomatik. Ses bu bilgisayarda işlenir. Metni kontrol edip kendin gönderirsin.',
    devices:'Aygıt adları için mikrofonu dene.',unavailable:'Seçili aygıt bağlı değil'},
  en:{microphone:'Microphone',default:'System default',test:'Test microphone',stop:'Stop',dictate:'Dictate',cancel:'Cancel',
    listening:'Listening',working:'Transcribing…',permission:'Cannot access the microphone. Check Windows permissions and your selected device.',
    empty:'No speech detected. Try again.',missing:'Could not load local speech recognition.',
    hint:'Speech and reply languages are automatic. Audio stays on this device. Review your text before sending.',
    devices:'Test the microphone to see device names.',unavailable:'Selected device disconnected'}
}
function input(id:string){
  return navigator.mediaDevices.getUserMedia({video:false,audio:{deviceId:id?{exact:id}:undefined,channelCount:1,noiseSuppression:true}})
}
function Meter({stream}:{stream:MediaStream}){
  const el=useRef<HTMLMeterElement>(null)
  useEffect(()=>{
    const ctx=new AudioContext()
    const analyser=ctx.createAnalyser()
    analyser.fftSize=1024
    ctx.createMediaStreamSource(stream).connect(analyser)
    const data=new Float32Array(analyser.fftSize)
    const timer=setInterval(()=>{
      analyser.getFloatTimeDomainData(data)
      if(el.current)el.current.value=Math.min(1,6*Math.sqrt(data.reduce((sum,x)=>sum+x*x,0)/data.length))
    },75)
    return ()=>{clearInterval(timer);void ctx.close()}
  },[stream])
  return <meter min={0} max={1} ref={el}/>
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

export function Dictation({lang,id,append,mode,change,disabled}:{lang:Language,id:string,append:(s:string)=>void,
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
    if(r?.state==='recording')r.stop()
    r?.stream.getTracks().forEach(track=>track.stop())
    setMedia(undefined);change('')
  }
  useEffect(()=>()=>cancel(),[])
  useEffect(()=>{
    if(!media)return
    const timer=setInterval(()=>tick(s=>s+1),1000)
    const stop=setTimeout(()=>{if(recorder.current?.state==='recording')recorder.current.stop()},60000)
    return ()=>{clearInterval(timer);clearTimeout(stop)}
  },[media])
  async function start(){
    const token=++version.current
    warn('');tick(0);change('starting')
    let stream:MediaStream|undefined
    try{
      stream=await input(id)
      if(token!==version.current){stream.getTracks().forEach(track=>track.stop());return}
      const r=recorder.current=new MediaRecorder(stream)
      const chunks:Blob[]=[]
      r.ondataavailable=e=>chunks.push(e.data)
      r.onstop=async()=>{
        r.stream.getTracks().forEach(track=>track.stop())
        if(token!==version.current)return
        setMedia(undefined);change('processing')
        try{
          const data=await pcm(new Blob(chunks,{type:r.mimeType}))
          if(token!==version.current)return
          const result=await rpc<{text:string}>({op:'dictate',data})
          if(token===version.current)append(result.text)
        }catch(e){if(token===version.current)warn(e==='voiceMissing'?t.missing:t.empty)}
        finally{if(token===version.current)change('')}
      }
      r.start()
      setMedia(stream);change('recording')
    }catch{stream?.getTracks().forEach(track=>track.stop());if(token===version.current){warn(t.permission);change('')}}
  }
  return <div className="dictation">
    {error&&<div role="alert">{error}<button className="icon" aria-label={t.cancel} onClick={()=>warn('')}><X/></button></div>}
    {mode?<div className="recording">
      <button className="icon" title={t.cancel} aria-label={t.cancel} onClick={cancel}><X/></button>
      <span>{mode==='processing'?t.working:mode==='starting'?t.microphone:t.listening+' · '+seconds+' s'}</span>
      {media&&<><Meter stream={media}/><button className="soft" onClick={()=>recorder.current?.stop()}><Square/>{t.stop}</button></>}
    </div>:<button className="icon" title={t.dictate} aria-label={t.dictate} disabled={disabled} onClick={start}><Mic/></button>}
  </div>
}

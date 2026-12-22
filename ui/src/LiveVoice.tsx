import {speechParts,speechText} from './speechText'
import {useEffect,useRef,useState} from 'react'
import {AudioLines,Mic,MicOff,PhoneOff,SkipForward,Volume2,VolumeX} from 'lucide-react'
import {rpc,localTool} from './chat'
import {encode} from './Attachments'
import type {Transcript} from './Voice'

type Props={tr:boolean,id:string,close:()=>void,ask:(question:string)=>Promise<string|undefined>,interrupt:()=>void,activity:{current:{volume:number}}}
const labels={
  review:['Doğru duydum mu?','Did I hear that right?'],start:['Bağlanıyor','Connecting'],listen:['Dinliyorum','Listening'],record:['Konuşuyorsun','Hearing you'],
  decode:['Yazıya dönüştürüyorum','Transcribing'],think:['Düşünüyorum','Thinking'],speak:['Konuşuyorum','Speaking'],
  error:['Ses oturumu durdu','Voice stopped']
}
type Phase=keyof typeof labels
export function LiveVoice(props:Props){
  const latest=useRef(props)
  latest.current=props
  const [phase,set]=useState<Phase>('start')
  const [muted,mute]=useState(false)
  const [quiet,silence]=useState(false)
  const [caption,show]=useState('')
  const [draft,editDraft]=useState('')
  const [manual,confirmAll]=useState(()=>{try{return localStorage.getItem('mergen.reviewVoice')==='1'}catch{return true}})
  const check=useRef(manual)
  const accept=useRef<(value:string)=>void>(()=>{})
  const [level,measure]=useState(0)
  const controls=useRef({skip:()=>{},mute:()=>{},quiet:()=>{},finish:()=>{}})
  const {tr}=props
  const t=(a:string,b:string)=>tr?a:b
  useEffect(()=>{
    let alive=true, disabled=false, silent=false, serial=0, talking=false
    let lastSpoken='',spokenAt=-Infinity,previous='',previousAt=-Infinity
    let media:MediaStream|undefined, processor:ScriptProcessorNode|undefined, output:AudioBufferSourceNode|undefined
    const ctx=new AudioContext({sampleRate:16000})
    let chunks:BlobPart[]=[], hot=0,tail=0,stage:Phase='start',cancel:AbortController|undefined
    const state=(next:Phase)=>{stage=next;if(alive)set(next)}
    const clear=()=>{chunks=[];hot=0;tail=0;talking=false}
    function skip(){
      serial++
      if(stage==='review')accept.current('')
      if(stage==='speak')spokenAt=performance.now()
      if(stage==='think')latest.current.interrupt()
      cancel?.abort()
      output?.stop();output=undefined
      clear();state('listen')
    }
    function dispose(){
      if(!alive)return
      alive=false
      skip()
      media?.getTracks().forEach(track=>track.stop())
      processor?.disconnect()
      latest.current.activity.current.volume=0
      void ctx.close()
      void rpc({op:'voiceEnd',capture}).catch(()=>{})
    }
    function error(){
      if(!alive)return
      dispose()
      set('error')
      show(t('Mikrofonu, ses modelini ve izinleri kontrol et.','Check microphone, speech model and permissions.'))
    }
    async function finish(){
      if(!alive||!talking)return
      const turn=++serial
      const active=()=>alive&&turn===serial
      const clip=new Blob(chunks)
      clear();state('decode')
      const job=cancel=new AbortController()
      try{
        const data=await encode(clip)
        if(!active())return
        const heard=await rpc<Transcript>({op:'dictate',data,capture,live:true},job.signal)
        if(!active())return
        let question=heard.text.trim()
        const normalize=(s:string)=>s.toLocaleLowerCase('tr').replace(/[^\p{L}\p{N}]+/gu,' ').trim()
        const words=normalize(question)
        if(!words)return
        const now=performance.now()
        const echo=now-spokenAt<18000&&words.length>5&&normalize(lastSpoken).includes(words)
        const repeated=words===previous&&now-previousAt<25000
        if(echo||repeated){
          show(t('Yankı veya tekrar algılandı. Mesaj gönderilmedi.','Echo or duplicate detected. Nothing sent.'))
          return
        }
        if(heard.review||check.current||/\b(?:open|close|send|delete|run|start|click|type|remove)\b|(?:^|\s)(?:aç|sil|kapat|gönder|başlat|çalıştır|tıkla|yaz)(?:\s|[.!?]|$)/iu.test(question)){
          editDraft(question)
          state('review')
          question=await new Promise<string>(resolve=>{accept.current=resolve})
          if(!active()||!question.trim())return
          question=question.trim()
        }
        previous=normalize(question);previousAt=performance.now()
        show(question)
        if(/^(dur|sus|iptal|stop|cancel|bekle|pause)[.!?]*$/iu.test(question))return
        if(/^(görüşmeyi bitir|sesli sohbeti kapat|end voice chat)[.!?]*$/iu.test(question)){latest.current.close();return}
        state('think')
        const answer=await latest.current.ask(question)
        if(!active())return
        if(!answer){show(t('Yanıt alınamadı. Sohbeti kontrol et.','No response. Check the chat.'));return}
        if(silent){show(answer);return}
        const plain=speechText(answer,heard.language)
        for(const part of speechParts(plain)){
          const response=await rpc<{audio:string}>({op:'speak',lang:heard.language,text:part},job.signal)
          if(!active()||silent)return
          const bytes=Uint8Array.from(atob(response.audio),c=>c.charCodeAt(0))
          const buffer=await ctx.decodeAudioData(bytes.buffer)
          if(!active()||silent)return
          show(part);lastSpoken=part;spokenAt=performance.now()
          state('speak')
          const src=output=ctx.createBufferSource()
          src.buffer=buffer;src.connect(ctx.destination)
          await new Promise<void>(done=>{src.onended=()=>done();src.start()})
          if(!active())return
          spokenAt=performance.now();output=undefined
        }
      }catch(e){
        if(active()){
          if(e==='permission'||e==='voiceMissing'){error();return}
          show(stage==='speak'?t('Ses üretilemedi. Yanıt sohbette.','Audio unavailable. See the chat.'):t('Tekrar söyler misin?','Could you repeat that?'))
        }
      }finally{if(active()){clear();state('listen')}}
    }
    const capture=crypto.randomUUID()
    controls.current={
      skip,finish:()=>void finish(),
      mute:()=>{
        disabled=!disabled;mute(disabled)
        media?.getAudioTracks().forEach(track=>track.enabled=!disabled)
        clear();if(stage==='record')state('listen')
        if(disabled){measure(0);latest.current.activity.current.volume=0}
      },
      quiet:()=>{silent=!silent;silence(silent);if(stage==='speak')skip()}
    }
    async function connect(){
      window.dispatchEvent(new Event('mergen-quiet'))
      window.speechSynthesis?.cancel()
      await ctx.resume()
      const id=latest.current.id
      media=await localTool('microphone',()=>navigator.mediaDevices.getUserMedia({video:false,audio:{
        deviceId:id?{exact:id}:undefined,channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true
      }}),capture,false,true)
      if(!alive){media.getTracks().forEach(track=>track.stop());return}
      media.getAudioTracks().forEach(track=>{track.enabled=!disabled;track.onended=error})
      const source=ctx.createMediaStreamSource(media)
      processor=ctx.createScriptProcessor(1024,1,1)
      source.connect(processor);processor.connect(ctx.destination)
      state('listen')
      let noise=.003
      processor.onaudioprocess=event=>{
        if(!alive||disabled||stage==='decode'||stage==='review')return
        if(document.querySelector('dialog[open]')){if(stage==='record')state('listen');clear();return}
        const samples=event.inputBuffer.getChannelData(0)
        const rms=Math.sqrt(samples.reduce((v,x)=>v+x*x,0)/samples.length)
        const energy=Math.min(1,rms*9)
        measure(energy);latest.current.activity.current.volume=energy
        const sound=rms>Math.max(stage==='speak' ? .055 : .012,noise*3.3)
        if(!talking&&!sound)noise=noise*.96+Math.min(rms,.015)*.04
        hot=sound?hot+1:0
        chunks.push(Int16Array.from(samples,x=>Math.max(-32768,Math.min(32767,x*32768))))
        if(!talking){
          if(chunks.length>8)chunks.shift()
          if(hot<(stage==='speak'?5:3))return
          const lead=chunks
          if(stage==='think'||stage==='speak')skip()
          chunks=lead;talking=true;state('record')
        }
        tail=sound?0:tail+1
        if(tail>=18||chunks.length>=700)void finish()
      }
    }
    const stop=()=>{dispose();latest.current.close()}
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]'))stop()}
    window.addEventListener('mergen-stop',stop)
    window.addEventListener('keydown',key)
    window.addEventListener('pagehide',stop)
    void connect().catch(error)
    return ()=>{window.removeEventListener('mergen-stop',stop);window.removeEventListener('keydown',key);window.removeEventListener('pagehide',stop);dispose()}
  },[])
  return <div className="voiceStrip" data-phase={phase}>
    <div className="voiceArt" aria-hidden="true"><div style={{transform:'scale('+(1+level*.21)+')'}}/></div>
    <div className="meterRing" style={{boxShadow:'0 0 0 '+Math.round(level*11)+'px #62dfc429'}}><AudioLines/></div>
    <div className="liveCaption"><b role="status">{muted?t('Mikrofon kapalı','Muted'):labels[phase][tr?0:1]}</b>
      <small>{phase==='review'?t('Metni düzeltebilir veya silebilirsin.','Edit or discard the transcript.'):phase==='record'?t('Bitirdiğinde kısa bir ara ver.','Pause when you finish.'):phase==='decode'?t('Ses cihazında işleniyor.','Processing audio locally.'):caption||t('Konuşmaya başla. Araya girebilirsin.','Start talking. You can interrupt.')}</small></div>
    {phase==='review'&&<div className="voiceDraft">
      <textarea aria-label={t('Duyduğum metin','Heard text')} value={draft} onChange={e=>editDraft(e.target.value)}/>
      <button onClick={()=>accept.current('')}>{t('Vazgeç','Discard')}</button>
      <button disabled={!draft.trim()} onClick={()=>accept.current(draft)}>{t('Gönder','Send')}</button>
    </div>}
    <div className="callButtons">
    {phase!=='error'&&<>
    <button title={muted?t('Sesi aç','Unmute'):t('Sessize al','Mute')} aria-label={muted?t('Sesi aç','Unmute'):t('Sessize al','Mute')} aria-pressed={muted} onClick={()=>controls.current.mute()}>{muted?<MicOff/>:<Mic/>}</button>
    <button title={t('Yanıtı seslendir','Play replies')} aria-label={t('Yanıtı seslendir','Play replies')} aria-pressed={!quiet} onClick={()=>controls.current.quiet()}>{quiet?<VolumeX/>:<Volume2/>}</button>
    <button title={phase==='record'?t('Konuşmayı gönder','Send speech'):t('Yanıtı kes','Interrupt')} aria-label={phase==='record'?t('Konuşmayı gönder','Send speech'):t('Yanıtı kes','Interrupt')} disabled={phase==='listen'||phase==='start'} onClick={()=>phase==='record'?controls.current.finish():controls.current.skip()}><SkipForward/></button>
    </>}
    <button className="hang" title={t('Sesli sohbeti bitir','End voice chat')} aria-label={t('Sesli sohbeti bitir','End voice chat')} onClick={props.close}><PhoneOff/></button></div>
    {phase!=='error'&&<label className="checkVoice"><input type="checkbox" checked={manual} onChange={e=>{check.current=e.target.checked;confirmAll(e.target.checked);try{localStorage.setItem('mergen.reviewVoice',e.target.checked?'1':'0')}catch{}}}/>{t('Her mesajı göndermeden önce göster','Review every message before sending')}</label>}
  </div>
}
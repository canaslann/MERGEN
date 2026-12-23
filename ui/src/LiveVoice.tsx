import {useEffect,useRef,useState} from 'react'
import {Mic,MicOff,PhoneOff,SkipForward,Volume2,VolumeX} from 'lucide-react'
import {cutAnswer,type Heard} from './chat'
import {openMicrophone,phoneQuality,type Microphone} from './microphone'
import {Sentences,languageOf} from './speechText'
import {Talker} from './talker'

export type Phase=keyof typeof labels
type Props={phase?:(phase:Phase)=>void,tr:boolean,id:string,close:()=>void,ask:(question:string,progress:(answer:string)=>void)=>Promise<string|undefined>,interrupt:()=>void,activity:{current:{volume:number}}}
const labels={
  review:['Doğru duydum mu?','Did I hear that right?'],start:['Hazırlanıyor','Getting ready'],listen:['Dinliyorum','Listening'],record:['Konuşuyorsun','Hearing you'],
  think:['Düşünüyorum','Thinking'],speak:['Konuşuyorum','Speaking'],
  error:['Ses oturumu durdu','Voice stopped']
}
export function LiveVoice(props:Props){
  const latest=useRef(props)
  latest.current=props
  const [phase,set]=useState<Phase>('start')
  const [muted,mute]=useState(false)
  const [quiet,silence]=useState(false)
  const [caption,show]=useState('')
  const [tip,advise]=useState('')
  const [draft,editDraft]=useState('')
  const [manual,confirmAll]=useState(()=>{try{return localStorage.getItem('mergen.reviewVoice')==='1'}catch{return false}})
  const check=useRef(manual)
  const accept=useRef<(value:string)=>void>(()=>{})
  const controls=useRef({skip:()=>{},mute:()=>{},quiet:()=>{}})
  const {tr}=props
  const t=(a:string,b:string)=>tr?a:b
  useEffect(()=>{
    let alive=true,disabled=false,silent=false
    // Each question gets a number. Anything that belongs to an older one is dropped.
    let turn=0,last='',said=false,quietSince=-Infinity
    let mic:Microphone|undefined,asking:Promise<string|undefined>|undefined
    let stage:Phase='start'
    const state=(next:Phase)=>{stage=next;if(alive){set(next);latest.current.phase?.(next)}}
    const talker=new Talker({start:()=>{if(alive)state('speak')},sentence:text=>{if(alive)show(text)}})
    const beat=setInterval(()=>{if(talker.active)latest.current.activity.current.volume=talker.volume},50)
    // Stop talking at once. The answer so far stays in the chat.
    function hush(){
      turn++
      talker.stop()
      if(asking)cutAnswer()
    }
    function dispose(){
      if(!alive)return
      hush()
      if(stage==='review')accept.current('')
      alive=false
      clearInterval(beat)
      mic?.stop()
      talker.close()
      latest.current.activity.current.volume=0
    }
    function fail(reason?:unknown){
      if(!alive)return
      dispose()
      set('error')
      show(reason==='voiceMissing'?t('Yerel ses modelleri açılamadı.','Could not load the local speech models.')
        :reason==='unavailable'?t('Mikrofon bağlantısı kesildi.','The microphone was disconnected.')
        :t('Mikrofona erişilemedi. Windows izinlerini ve seçili aygıtı kontrol et.','Cannot access the microphone. Check Windows permissions and the selected device.'))
    }
    async function answer(final:NonNullable<Heard['final']>){
      let question=final.text.trim()
      if(/^(?:dur|sus|iptal|yeter|stop|cancel|bekle|pause|enough)[.!?]*$/iu.test(question)){hush();state('listen');show(question);return}
      if(/^(?:görüşmeyi bitir|sesli sohbeti (?:kapat|bitir)|end (?:the )?voice chat)[.!?]*$/iu.test(question)){latest.current.close();return}
      const mine=++turn
      const active=()=>alive&&mine===turn
      if(check.current){
        editDraft(question);state('review')
        question=(await new Promise<string>(resolve=>{accept.current=resolve})).trim()
        if(!active())return
        if(!question){state('listen');return}
      }
      // The person went on talking before any reply was heard. Treat both
      // parts as one question.
      if(asking&&!said){question=last.replace(/[.…]$/,'')+' '+question;latest.current.interrupt()}
      else if(asking)cutAnswer()
      if(asking){
        await asking.catch(()=>{})
        // Let the chat show the finished turn before it gets the next question.
        await new Promise(done=>setTimeout(done,60))
      }
      if(!active())return
      last=question;said=false
      show(question);state('think')
      talker.begin()
      const lang=final.language
      const sentences=new Sentences(lang)
      const feed=(text:string,done:boolean)=>{
        if(!active()||silent)return
        for(const sentence of sentences.take(text,done)){said=true;talker.say(sentence,languageOf(sentence,lang))}
      }
      // Never leave a long silence while the model thinks or searches.
      const filler=setTimeout(()=>{if(active()&&!said&&!silent)talker.say(lang==='tr'?'Bir saniye, bakıyorum.':'One moment, let me check.',lang)},2600)
      let text:string|undefined
      try{text=await (asking=latest.current.ask(question,part=>feed(part,false)))}
      finally{clearTimeout(filler);asking=undefined}
      if(!active())return
      if(!text){talker.stop();show(t('Yanıt alınamadı. Sohbeti kontrol et.','No response. Check the chat.'));state('listen');return}
      feed(text,true)
      if(silent){show(text);state('listen');return}
      await talker.end()
      if(!active())return
      if(talker.failed)show(t('Ses üretilemedi. Yanıt sohbette.','Audio unavailable. See the chat.'))
      quietSince=performance.now()
      state('listen')
    }
    function heard(result:Heard){
      if(!alive||stage==='review'||document.querySelector('dialog[open]'))return
      if(talker.active){
        // Lower the voice at the first unfamiliar word and stop at the second.
        talker.duck(!!result.maybe&&!result.interrupt)
        if(result.interrupt)hush()
      }
      if(!talker.active&&result.partial){show(result.partial);state('record')}
      if(result.final)void answer(result.final).catch(()=>{if(alive)state('listen')})
      else if(result.noise&&stage==='record')state(asking?'think':'listen')
    }
    controls.current={
      skip:()=>{hush();state('listen')},
      mute:()=>{disabled=!disabled;mute(disabled);mic?.enable(!disabled);if(stage==='record')state('listen')},
      quiet:()=>{silent=!silent;silence(silent);if(silent&&stage==='speak'){talker.stop();state(asking?'think':'listen')}}
    }
    async function connect(){
      window.dispatchEvent(new Event('mergen-quiet'))
      const options={
        context:()=>({spoken:talker.active||performance.now()-quietSince<1500?talker.current:''}),
        heard,level:(volume:number)=>{if(alive&&!talker.active)latest.current.activity.current.volume=disabled?0:volume},lost:fail
      }
      let id=latest.current.id
      let opened=await openMicrophone(id,options)
      if(!alive){opened.stop();return}
      if(!id&&phoneQuality(opened.label)){
        // The default is a Bluetooth headset. Listen through another microphone
        // so that the headset keeps its full sound quality.
        const other=(await navigator.mediaDevices.enumerateDevices()).find(d=>d.kind==='audioinput'&&d.label&&
          !['default','communications'].includes(d.deviceId)&&!phoneQuality(d.label))
        if(other&&alive){
          opened.stop()
          opened=await openMicrophone(other.deviceId,options)
          if(!alive){opened.stop();return}
          advise(t('Kulaklığın sesi net kalsın diye bilgisayarın mikrofonunu kullanıyorum.','Using the computer microphone so your headset keeps full sound quality.'))
        }
      }else if(phoneQuality(opened.label)){
        advise(t('Bluetooth mikrofonu açıkken Windows sesi telefon kalitesine düşürür. Ayarlardan başka bir mikrofon seçebilirsin.','Windows lowers a Bluetooth headset to phone quality while its microphone is open. You can pick another microphone in Settings.'))
      }
      mic=opened
      mic.enable(!disabled)
      state('listen')
    }
    const stop=()=>{dispose();latest.current.close()}
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!document.querySelector('dialog[open]'))stop()}
    window.addEventListener('mergen-stop',stop)
    window.addEventListener('keydown',key)
    window.addEventListener('pagehide',stop)
    void connect().catch(fail)
    return ()=>{window.removeEventListener('mergen-stop',stop);window.removeEventListener('keydown',key);window.removeEventListener('pagehide',stop);dispose()}
  },[])
  return <div className="voiceStrip" data-phase={phase}>
    <div className="liveCaption"><b role="status">{muted?t('Mikrofon kapalı','Muted'):labels[phase][tr?0:1]}</b>
      <small>{phase==='review'?t('Metni düzeltebilir veya silebilirsin.','Edit or discard the transcript.'):caption||t('Konuşmaya başla. İstediğin an sözümü kesebilirsin.','Start talking. You can interrupt me at any time.')}</small>
      {tip&&<small className="voiceTip">{tip}</small>}</div>
    {phase==='review'&&<div className="voiceDraft">
      <textarea aria-label={t('Duyduğum metin','Heard text')} value={draft} onChange={e=>editDraft(e.target.value)}/>
      <button onClick={()=>accept.current('')}>{t('Vazgeç','Discard')}</button>
      <button disabled={!draft.trim()} onClick={()=>accept.current(draft)}>{t('Gönder','Send')}</button>
    </div>}
    <div className="callButtons">
    {phase!=='error'&&<>
    <button title={muted?t('Sesi aç','Unmute'):t('Sessize al','Mute')} aria-label={muted?t('Sesi aç','Unmute'):t('Sessize al','Mute')} aria-pressed={muted} onClick={()=>controls.current.mute()}>{muted?<MicOff/>:<Mic/>}</button>
    <button title={t('Yanıtı seslendir','Play replies')} aria-label={t('Yanıtı seslendir','Play replies')} aria-pressed={!quiet} onClick={()=>controls.current.quiet()}>{quiet?<VolumeX/>:<Volume2/>}</button>
    <button title={t('Sözünü kes','Interrupt')} aria-label={t('Sözünü kes','Interrupt')} disabled={phase!=='think'&&phase!=='speak'} onClick={()=>controls.current.skip()}><SkipForward/></button>
    </>}
    <button className="hang" title={t('Sesli sohbeti bitir','End voice chat')} aria-label={t('Sesli sohbeti bitir','End voice chat')} onClick={props.close}><PhoneOff/></button></div>
    {phase!=='error'&&<label className="checkVoice"><input type="checkbox" checked={manual} onChange={e=>{check.current=e.target.checked;confirmAll(e.target.checked);try{localStorage.setItem('mergen.reviewVoice',e.target.checked?'1':'0')}catch{}}}/>{t('Her mesajı göndermeden önce göster','Review every message before sending')}</label>}
  </div>
}

import {encode} from './Attachments'
import {localTool,rpc,type Heard} from './chat'

// Windows switches Bluetooth headsets to phone quality while their microphone
// is open. It makes both directions worse, so tell the user about it.
export const phoneQuality=(label:string)=>/hands[- ]?free|bluetooth|buds|airpods|headset \(.*(?:bt|hf)/i.test(label)

export type Microphone={stop:()=>void,flush:()=>Promise<void>,enable:(on:boolean)=>void,label:string,capture:string,stream:MediaStream}
// Stream 16 kHz audio to the local speech helper. Only one request is on its
// way at a time, the next one carries everything recorded meanwhile.
export async function openMicrophone(id:string,options:{
  hold?:boolean,context:()=>{spoken?:string},heard:(result:Heard)=>void,level:(volume:number)=>void,lost:(reason:unknown)=>void
}):Promise<Microphone>{
  const capture=crypto.randomUUID()
  const stream=await localTool('microphone',()=>navigator.mediaDevices.getUserMedia({video:false,audio:{
    deviceId:id?{exact:id}:undefined,channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true
  }}),capture)
  let ctx:AudioContext|undefined
  let alive=true,enabled=true,first=true,sending=false,ending=false
  let chunks:Int16Array<ArrayBuffer>[]=[],size=0
  let finished:(()=>void)|undefined
  function stop(){
    if(!alive)return
    alive=false
    options.level(0)
    stream.getTracks().forEach(track=>track.stop())
    void ctx?.close().catch(()=>{})
    void rpc({op:'voiceEnd',capture}).catch(()=>{})
  }
  async function send(){
    if(sending||!alive)return
    // A sixth of a second is enough for the detector to react.
    if(!ending&&size<2560)return
    sending=true
    const last=ending
    const clip=new Blob(chunks)
    chunks=[];size=0
    const start=first
    first=false
    try{
      const result=await rpc<Heard|{text:string,language:'tr'|'en'}>({op:'hear',data:await encode(clip),capture,start,hold:!!options.hold,end:last,...options.context()})
      if(alive)options.heard('text' in result?{final:result}:result)
    }catch(e){
      if(alive){if(e==='noSpeech'&&last)options.heard({noise:true});else{alive&&options.lost(e);return}}
    }finally{sending=false}
    if(last){finished?.();return}
    void send()
  }
  try{
    ctx=new AudioContext({sampleRate:16000})
    await ctx.resume()
    const source=ctx.createMediaStreamSource(stream)
    const processor=ctx.createScriptProcessor(1024,1,1)
    source.connect(processor)
    processor.connect(ctx.destination)
    processor.onaudioprocess=event=>{
      if(!alive||!enabled||ending)return
      const samples=event.inputBuffer.getChannelData(0)
      options.level(Math.min(1,9*Math.sqrt(samples.reduce((sum,x)=>sum+x*x,0)/samples.length)))
      chunks.push(Int16Array.from(samples,x=>Math.max(-32768,Math.min(32767,x*32768))))
      size+=samples.length
      void send()
    }
    // Keep the node reachable, otherwise Chromium may collect it.
    Object.assign(stream,{processor})
    stream.getAudioTracks().forEach(track=>{track.onended=()=>{if(alive)options.lost('unavailable')}})
  }catch(e){stop();throw e}
  return {stop,capture,stream,label:stream.getAudioTracks()[0]?.label||'',
    enable:on=>{enabled=on;stream.getAudioTracks().forEach(track=>{track.enabled=on});if(!on)options.level(0)},
    flush:()=>new Promise<void>(done=>{
      finished=done;ending=true
      const wait=()=>{if(!alive)done();else if(sending)setTimeout(wait,30);else void send()}
      wait()
    })}
}

import {rpc} from './chat'

export type VoiceName='deep'|'clear'|'calm'
export function voiceName():VoiceName{
  try{const v=localStorage.getItem('mergen.voice');return v==='clear'||v==='calm'?v:'deep'}catch{return 'deep'}
}
type Sound={text:string,buffer:Promise<AudioBuffer|undefined>}

// Speak sentences in order without gaps. The next one is prepared while the
// current one plays. Output uses the speaker's own rate, not the microphone's.
export class Talker{
  private ctx=new AudioContext()
  private gain=this.ctx.createGain()
  private meter=this.ctx.createAnalyser()
  private wave=new Float32Array(1024)
  private queue:Sound[]=[]
  private source?:AudioBufferSourceNode
  private playing=false
  private round=0
  private open=false
  private waiting:(()=>void)[]=[]
  current=''
  failed=false
  constructor(private events:{sentence?:(text:string)=>void,start?:()=>void}={}){
    this.meter.fftSize=1024
    this.gain.connect(this.meter).connect(this.ctx.destination)
    void this.ctx.resume()
  }
  get active(){return this.playing}
  // How loud the current moment of speech is, for the wave on screen.
  get volume(){
    this.meter.getFloatTimeDomainData(this.wave)
    return Math.min(1,4*Math.sqrt(this.wave.reduce((sum,x)=>sum+x*x,0)/this.wave.length))
  }
  begin(){this.stop();this.open=true;this.failed=false}
  say(text:string,lang:'tr'|'en'){
    const round=this.round
    const buffer=rpc<{audio:string}>({op:'speak',lang,text,voice:voiceName()}).then(response=>{
      if(round!==this.round)return
      const bytes=Uint8Array.from(atob(response.audio),c=>c.charCodeAt(0))
      return this.ctx.decodeAudioData(bytes.buffer)
    }).catch(e=>{if(e!=='noSpeech'&&round===this.round)this.failed=true;return undefined})
    this.queue.push({text,buffer})
    if(!this.playing)void this.play()
  }
  // Resolves when everything that was said has been heard.
  end(){
    this.open=false
    return new Promise<void>(done=>{this.waiting.push(done);this.settle()})
  }
  duck(on:boolean){this.gain.gain.setTargetAtTime(on?.18:1,this.ctx.currentTime,.04)}
  stop(){
    this.round++
    this.queue=[]
    this.open=false
    try{this.source?.stop()}catch{}
    this.source=undefined
    this.playing=false
    this.current=''
    this.duck(false)
    this.settle()
  }
  close(){this.stop();void this.ctx.close()}
  private settle(){
    if(this.playing||this.open||this.queue.length)return
    for(const done of this.waiting.splice(0))done()
  }
  private async play(){
    const round=this.round
    this.playing=true
    while(this.queue.length){
      const sound=this.queue.shift()!
      const buffer=await sound.buffer
      if(round!==this.round)return
      if(!buffer)continue
      this.current=(this.current+' '+sound.text).slice(-600)
      this.events.start?.()
      this.events.sentence?.(sound.text)
      const source=this.source=this.ctx.createBufferSource()
      source.buffer=buffer
      source.connect(this.gain)
      await new Promise<void>(done=>{source.onended=()=>done();source.start()})
      if(round!==this.round)return
    }
    this.playing=false
    this.settle()
  }
}

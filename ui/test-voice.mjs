// Drive the real interface with a stand-in host: scripted hearing, generated
// tones as speech and a slow answer. No microphone or model is used.
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
import {build} from 'esbuild'

const bundle=await build({entryPoints:['src/speechText.ts'],bundle:true,format:'esm',write:false})
const {Sentences,languageOf,speechText}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].text).toString('base64'))
{
  // Growing text gives the same sentences as finished text, without repeats.
  const answer='Merhaba! Dr. Aslan saat 15.30’da gelecek. Sıcaklık 3.5 derece artacak.\n\n- **Birinci** adım\n- İkinci adım\n\n```py\nprint(1. )\n```\nBu kadar. Başka bir şey?'
  const whole=new Sentences('tr').take(answer,true)
  const growing=new Sentences('tr'),parts=[]
  for(let i=1;i<=answer.length;i++)parts.push(...growing.take(answer.slice(0,i)))
  parts.push(...growing.take(answer,true))
  assert.deepEqual(parts,whole)
  assert.ok(whole[0].startsWith('Merhaba! Dr. Aslan saat 15.30’da gelecek.')||whole[1].startsWith('Dr. Aslan saat 15.30’da gelecek.'),whole.join('|'))
  assert.ok(whole.includes('Sıcaklık 3.5 derece artacak.'))
  assert.ok(whole.some(s=>s.includes('Kod sohbette')))
  assert.ok(!whole.join(' ').match(/[*`]|print/))
  assert.equal(languageOf('The file is ready.','tr'),'en')
  assert.equal(languageOf('Dosyan hazır.','en'),'tr')
  assert.ok(!speechText('| A | B |\n| --- | --- |\n| 1 | 2 |','tr').includes('|'))
}

const tone=seconds=>{
  const n=Math.floor(16000*seconds),b=Buffer.alloc(44+n*2)
  b.write('RIFF');b.writeUInt32LE(36+n*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22)
  b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40)
  for(let i=0;i<n;i++)b.writeInt16LE(Math.sin(i/6)*3000,44+i*2)
  return b.toString('base64')
}
const browser=await chromium.launch({...(process.env.MERGEN_CHROMIUM?{executablePath:process.env.MERGEN_CHROMIUM}:{channel:'chrome'}),args:['--mute-audio','--autoplay-policy=no-user-gesture-required']})
try{
  const page=await browser.newPage({locale:'tr-TR',viewport:{width:1280,height:840}})
  page.setDefaultTimeout(8000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e))
  const send=data=>page.evaluate(data=>window.chrome.webview.dispatchEvent(new MessageEvent('message',{data})),data).catch(()=>{})
  const log=[]
  let hearing=[],answering,cut=false,dropped=false,label='Microphone Array (Realtek)'
  const sleep=ms=>new Promise(done=>setTimeout(done,ms))
  const words=['Birinci cümle burada bitiyor.','İkinci cümle biraz daha uzun sürüyor.','Üçüncü cümle de var.','Son cümle bu.']
  async function chat(data){
    let said=''
    if(data.prompt.includes('yavaş'))await sleep(1500)
    for(const word of words.join(' ').split(' ')){
      if(cut||dropped)break
      said+=(said?' ':'')+word
      await send({text:(said===word?'':' ')+word});await sleep(130)
    }
    log.push(['answered',Date.now(),said])
    if(!dropped)await send(said?{done:true,result:{id:7,tokens:9,ms:1,first:1,context:1}}:{error:'canceled'})
    answering=undefined
  }
  await page.exposeFunction('post',async data=>{
    if(data===null){dropped=true;return}
    if(data==='cut'){cut=true;log.push(['cut',Date.now()]);return}
    if(/^(?:notice|question):/.test(data))return
    // Reminders have their own pipe too. See test-tasks.mjs.
    if(typeof data==='string'&&data.startsWith('tasks:'))return send({lane:'tasks',done:true,result:{tasks:[],due:[]},rid:JSON.parse(data.slice(6)).rid})
    if(typeof data==='string'&&data.startsWith('speech:')){
      const request=JSON.parse(data.slice(7)),reply=result=>send({lane:'speech',done:true,result})
      if(request.op!=='hear')log.push([request.op,Date.now(),request.text])
      if(request.op==='microphone')return reply({ticket:1})
      if(request.op==='speak'){await sleep(60);return reply({audio:tone(1)})}
      if(request.op==='hear'){
        if(request.hold&&request.end)return reply({text:'Bu bir dikte denemesi.',language:'tr'})
        if(request.hold)return reply({speech:true,partial:'Bu bir dikte'})
        return reply(hearing.shift()||{speech:false,partial:''})
      }
      return reply(true)
    }
    if(typeof data==='string')return send({done:true,result:true})
    if(data.op==='chat'){
      while(answering)await sleep(10)
      cut=dropped=false;log.push(['chat',Date.now(),data.prompt,data.voice]);answering=chat(data);return
    }
    const results={models:{models:[],loaded:'qwen-main'},memory:{items:[],enabled:true},history:{items:[]},permissions:{root:'',paused:false,history:[]}}
    return send({done:true,result:results[data.op]||{}})
  })
  await page.addInitScript(()=>{
    window.chrome=window.chrome||{}
    window.chrome.webview=new EventTarget()
    window.chrome.webview.postMessage=data=>window.post(data)
    navigator.mediaDevices.enumerateDevices=async()=>window.devices||[]
    navigator.mediaDevices.getUserMedia=async options=>{
      const ctx=new AudioContext(),dest=ctx.createMediaStreamDestination(),tone=ctx.createOscillator()
      tone.connect(dest);tone.start()
      const track=dest.stream.getAudioTracks()[0]
      Object.defineProperty(track,'label',{value:options.audio.deviceId?'Microphone Array (Realtek)':window.label||'Microphone Array (Realtek)'})
      ;(window.opened=window.opened||[]).push(track)
      return dest.stream
    }
  })
  await page.route('https://mergen.local/**',route=>{
    const file={'/index.html':'index.html','/main.js':'dist/main.js','/main.css':'dist/main.css','/mark.svg':'mark.svg'}[new URL(route.request().url()).pathname]
    return file?route.fulfill({path:file}):route.abort()
  })
  await page.goto('https://mergen.local/index.html')
  const click=name=>page.getByRole('button',{name,exact:true}).first().click()
  const phase=page.locator('.voiceStrip [role=status]')
  const until=text=>phase.filter({hasText:text}).waitFor()
  const count=op=>log.filter(l=>l[0]===op).length
  const at=op=>log.find(l=>l[0]===op)?.[1]

  // 1. Speech begins while the answer is still being written.
  await click('Sesli sohbet')
  await until('Dinliyorum')
  hearing=[{speech:true,partial:'Bana bir'},{speech:false,partial:'',final:{text:'Bana bir şey anlat.',language:'tr'}}]
  await until('Konuşuyorum')
  assert.ok(!log.some(l=>l[0]==='answered'),'speech waited for the whole answer')
  assert.equal(log.find(l=>l[0]==='chat')[3],true)
  await until('Dinliyorum')
  assert.deepEqual(log.filter(l=>l[0]==='speak').map(l=>l[2]),words)
  console.log('1 speaks while writing, every sentence once')

  // 2. Our own echo does nothing. Real words stop the voice and ask again.
  log.length=0
  hearing=[{speech:false,partial:'',final:{text:'Devam et.',language:'tr'}}]
  await until('Konuşuyorum')
  hearing=[{speech:true,partial:'cümle',interrupt:false},{speech:false,partial:'',noise:true}]
  await sleep(500)
  assert.match(await phase.innerText(),/Konuşuyorum/)
  hearing=[{speech:true,partial:'peki yarın',maybe:true,interrupt:true}]
  await until('Konuşuyorsun')
  const spokenThen=count('speak')
  hearing=[{speech:false,partial:'',final:{text:'Peki yarın ne olacak?',language:'tr'}}]
  await page.waitForFunction(()=>document.querySelectorAll('.question').length>=3)
  assert.equal(count('cut'),1)
  assert.equal(log.filter(l=>l[0]==='chat').at(-1)[2],'Peki yarın ne olacak?')
  assert.ok(spokenThen<4)
  assert.ok((await page.locator('.answer').nth(1).innerText()).startsWith('Birinci'),'the interrupted answer is lost')
  await until('Dinliyorum')
  console.log('2 interruption stops the voice, keeps the partial answer')

  // 3. A continued sentence becomes one question. Long waits get a short line.
  log.length=0
  hearing=[{speech:false,partial:'',final:{text:'Bana yavaş yavaş',language:'tr'}}]
  await until('Düşünüyorum')
  hearing=[{speech:true,partial:'rüzgarı anlat'},{speech:false,partial:'',final:{text:'rüzgarı anlat.',language:'tr'}}]
  await until('Konuşuyorum')
  assert.equal(log.filter(l=>l[0]==='chat').at(-1)[2],'Bana yavaş yavaş rüzgarı anlat.')
  await click('Sözünü kes')
  await until('Dinliyorum')
  hearing=[{speech:false,partial:'',final:{text:'Dur.',language:'tr'}}]
  await sleep(400)
  assert.equal(count('chat'),2)
  console.log('3 continued speech is one question, "dur" is not a question')
  await click('Sesli sohbeti bitir')
  await page.waitForFunction(()=>window.opened.every(t=>t.readyState==='ended'))

  // 4. A Bluetooth default hands over to the built-in microphone.
  await page.evaluate(()=>{window.label='Headset (HUAWEI FreeBuds 4i Hands-Free)';window.devices=[
    {kind:'audioinput',deviceId:'default',label:'Default - Headset (HUAWEI FreeBuds 4i Hands-Free)'},
    {kind:'audioinput',deviceId:'bt',label:'Headset (HUAWEI FreeBuds 4i Hands-Free)'},{kind:'audioinput',deviceId:'pc',label:'Microphone Array (Realtek)'}]})
  await click('Sesli sohbet')
  await until('Dinliyorum')
  await page.locator('.voiceTip').filter({hasText:'bilgisayarın mikrofonunu'}).waitFor()
  assert.equal(await page.evaluate(()=>window.opened.at(-1).label),'Microphone Array (Realtek)')
  await click('Sesli sohbeti bitir')
  console.log('4 Bluetooth headset keeps its sound quality')

  // 5. Dictation shows words while speaking and inserts the final text.
  await page.locator('.compose textarea').fill('Not:')
  await click('Dikte')
  await page.locator('.dictated').filter({hasText:'Bu bir dikte'}).waitFor()
  await page.screenshot({path:'dist/dictation.png'})
  await page.getByRole('button',{name:'Durdur',exact:true}).click()
  await page.waitForFunction(()=>document.querySelector('.compose textarea').value==='Not: Bu bir dikte denemesi.')
  await page.waitForFunction(()=>window.opened.every(t=>t.readyState==='ended'))
  console.log('5 dictation streams and inserts')
  assert.deepEqual(errors,[])
  console.log('VOICE UI OK')
}finally{await browser.close()}

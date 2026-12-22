// Exercise the WebView protocol with a real worker, real local audio and a
// disposable form. The simulated microphone never opens a user input device.
import {chromium} from 'playwright'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {parseActions} from './src/screenPlan.ts'

assert.deepEqual(parseActions('Arama alanına "Elma ve Armut" yaz ve Ara düğmesine tıkla'),[
  {kind:'fill',label:'arama',text:'Elma ve Armut'},{kind:'click',label:'ara'}])
assert.deepEqual(parseActions('Type "Hello" into Search and click Go').map(s=>s.kind),['fill','click'])
for(const p of ['Click Next then do not click Buy','Click OK then run something','Sakın Sil düğmesine tıkla','open powershell'])assert.deepEqual(parseActions(p),[])

assert.equal(parseActions('Arama alanına Çiçek yaz.')[0].text,'Çiçek')
assert.equal(parseActions('Type New York into Search.')[0].text,'New York')
const home=mkdtempSync(join(tmpdir(),'mergen-assistant-'))
const title='MERGEN_TEST_'+process.pid
const formScript=readFileSync('../python/check_assistant.py','utf8').split('source="""')[1].split('"""')[0].replace('TITLE',title)
const form=spawn('powershell.exe',['-NoProfile','-Command',formScript],{windowsHide:true})
const audio=JSON.parse(execFileSync('../target/release/examples/mergen_assistant.exe',[],{
  input:JSON.stringify({op:'speak',text:'Merhaba, bugün hava çok güzel. Bana bir hikaye anlatır mısın?',lang:'tr'}),
  windowsHide:true,encoding:'utf8',maxBuffer:5000000})).audio
const worker=spawn(resolve('../target/release/examples/desktop_worker.exe'),[],{
  cwd:resolve('..'),windowsHide:true,env:{...process.env,MERGEN_CHAT_HOME:home,MERGEN_DESKTOP:home,MERGEN_GPU_BACKEND:'vulkan',OLLAMA_VULKAN:'true',CUDA_VISIBLE_DEVICES:'-1'},stdio:['pipe','pipe','inherit']
})
let browser
try{
  browser=await chromium.launch({channel:'chrome',args:['--mute-audio']})
  const page=await browser.newPage({locale:'tr-TR',viewport:{width:1360,height:840}})
  page.setDefaultTimeout(30000)
  const errors=[],calls=[]
  let uncertain=false
  const questions=[]
  page.on('pageerror',e=>{console.error(e);errors.push(e)})
  page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,240))})
  const send=data=>page.evaluate(data=>window.chrome.webview.dispatchEvent(new MessageEvent('message',{data})),data)
  createInterface({input:worker.stdout}).on('line',line=>{
    const data=JSON.parse(line)
    if(Array.isArray(data.result?.windows))data.result.windows=data.result.windows.filter(w=>w.title===title&&w.pid===form.pid)
    if(data.result?.verified!==undefined)console.log('verified',data.result.verified)
    if(data.error)console.log('worker:',data.error)
    void send(data).catch(()=>{})
  })
  await page.exposeFunction('post',async data=>{
    if(!data)return
    calls.push(data.op)
    console.log(data.op,data.kind||'',data.identity||'')
    if(typeof data==='string')return send({done:true,result:true})
    if(data.op==='screenAct')assert.equal(data.target.pid,form.pid)
    if(data.op==='dictate'&&uncertain)return send({done:true,result:{text:'Duymadığım bir cümle',review:true,language:'tr'}})
    if(data.op==='chat')questions.push(data.prompt)
    if(data.op==='chat'&&data.prompt.includes('deprem')&&!process.argv.includes('--model')){
      await send({text:'21.12.2026 · Van\n\n## Örnek kayıtlar\n\n| İlçe | Değer |\n| --- | --- |\n| Muradiye | 1.3 |\n\n- Kayıt [1]'})
      return send({done:true,result:{unsaved:true,tokens:0,ms:1,context:0,first:0,web:{official:'AFAD',day:'2026-12-21',items:[{title:'Örnek',page:true,host:'deprem.afad.gov.tr',url:'https://deprem.afad.gov.tr/last-earthquakes.html',date:'2026-12-21',text:'Deneme'}]}}})
    }
    if(data.op==='chat'&&!process.argv.includes('--model')){
      assert.match(data.prompt,/merhaba|hikaye/i)
      await send({text:'Merhaba. Bir gün küçük bir kuş ormanda dolaşırken rengârenk çiçekler gördü. Sonra gökyüzüne doğru uçtu.'})
      return send({done:true,result:{unsaved:true,tokens:20,ms:10,context:1,first:1}})
    }
    if(data.op==='chat')data.web='off'
    if(data.op==='openApp')return send({done:true,result:{status:'simulated'}})
    worker.stdin.write(JSON.stringify(data)+'\n')
  })
  await page.addInitScript(()=>{
    window.chrome.webview=new EventTarget()
    window.chrome.webview.postMessage=window.post
    navigator.mediaDevices.getUserMedia=async()=>{
      const ctx=new AudioContext()
      await ctx.resume()
      const dest=ctx.createMediaStreamDestination()
      window.simulate=async audio=>{
        const src=ctx.createBufferSource()
        src.buffer=await ctx.decodeAudioData(Uint8Array.from(atob(audio),c=>c.charCodeAt(0)).buffer)
        src.connect(dest);src.start()
      }
      window.tracks=dest.stream.getTracks()
      return dest.stream
    }
  })
  await page.route('https://mergen.local/**',route=>{
    const file={'/index.html':'index.html','/main.js':'dist/main.js','/main.css':'dist/main.css','/mark.svg':'mark.svg'}[new URL(route.request().url()).pathname]
    return file?route.fulfill({path:file}):route.abort()
  })
  await page.goto('https://mergen.local/index.html')
  const click=name=>page.getByRole('button',{name,exact:true}).first().click()
  const shot=name=>page.screenshot({path:'dist/'+name+'.png'})
  await shot('fresh-home')
  await click('Ekran yardımı')
  const select=page.getByLabel('Hedef pencere')
  await select.selectOption({label:'powershell · '+title})
  await page.locator('.nodes button').filter({hasText:'Apply'}).first().waitFor()
  await page.locator('.frame img').evaluate(i=>i.decode())
  await page.locator('.desk input').first().fill('Test input alanına "42" yaz ve Apply düğmesine tıkla')
  await shot('screen-assistance')
  for(const width of [1360,1140,470]){
    await page.setViewportSize({width,height:820})
    assert.ok(await page.locator('header').first().evaluate(h=>h.scrollWidth<=h.clientWidth+1),'header overflows at '+width)
  }
  await page.setViewportSize({width:1360,height:840})
  await click('Genişlet')
  await page.locator('.desk.expanded').waitFor()
  await click('Daralt')
  await click('Uygula')
  await click('Reddet')
  await page.locator('.deskStatus').filter({hasText:'İzin verilmedi'}).waitFor()
  await click('Uygula')
  await click('Bir kez izin ver')
  await click('Bir kez izin ver')
  await page.waitForFunction(()=>document.querySelector('.nodes')?.textContent.includes('Success 42')||document.querySelector('.deskStatus')?.textContent.includes('doğrulanamadı'))
  if(!await page.locator('.nodes').filter({hasText:'Success 42'}).count()){
    await click('Yenile')
    await page.locator('.nodes button').filter({hasText:'Success 42'}).waitFor({timeout:5000})
    throw Error('Action succeeded with an unexpected error')
  }
  console.log('Real guarded screen sequence OK')
  if(process.argv.includes('--model')){
    await page.locator('.desk input').first().fill('Which button shows the number 42?')
    await click('Bana göster')
    await page.locator('.chosen').filter({hasText:'Success 42'}).waitFor({timeout:180000})
    console.log('Hermes chose the expected window control')
    await click('Görsele sor')
    await page.locator('.deskStatus').filter({hasText:'42'}).waitFor({timeout:180000})
    console.log('Visual analysis OK')
  }
  await click('Ekran yardımını kapat')
  await page.locator('.compose textarea').fill('Not Defteri aç')
  await page.locator('.compose textarea').press('Enter')
  await page.locator('.winResult').first().waitFor()
  await shot('fresh-chat')
  await click('Görevler')
  await click('Başarılı adımları kullan')
  await page.getByPlaceholder('Görev adı').fill('Ders')
  await click('Kaydet')
  await shot('routines')
  await page.locator('.desk .chosen button').first().click()
  await page.locator('.winResult').nth(1).waitFor()
  assert.equal(calls.filter(op=>op==='openApp').length,2)
  await page.locator('.compose textarea').fill('Ders görevini çalıştır')
  await page.locator('.compose textarea').press('Enter')
  await click('Planı uygula')
  await page.locator('.winResult').nth(2).waitFor()
  assert.equal(calls.filter(op=>op==='openApp').length,3)
  console.log('Successful step reuse by name OK')
  await page.evaluate(()=>{
    const key='mergen.routines.v1'
    const [row]=JSON.parse(localStorage.getItem(key))
    row.due=Date.now()-1000;row.auto=false;row.daily=true
    localStorage.setItem(key,JSON.stringify([row]))
  })
  await page.reload()
  await page.locator('.taskDue').waitFor()
  assert.equal(calls.filter(op=>op==='openApp').length,3)
  await page.locator('.taskDue button').last().click()
  await page.evaluate(()=>{
    const key='mergen.routines.v1'
    const [row]=JSON.parse(localStorage.getItem(key))
    if(row.due<=Date.now())throw new Error('Daily reminder not advanced')
    row.due=Date.now()-1000;row.auto=true;row.daily=false
    localStorage.setItem(key,JSON.stringify([row]))
  })
  await page.reload()
  await page.locator('.winResult').first().waitFor()
  assert.equal(calls.filter(op=>op==='openApp').length,4)
  console.log('Daily reminder and opt-in app launch OK')
  await click('Yeni sohbet')
  await click('Sesli sohbet')
  const phase=page.locator('.voiceStrip [role=status]')
  await phase.filter({hasText:'Dinliyorum'}).waitFor()
  await click('Sessize al')
  assert.equal(await page.evaluate(()=>window.tracks[0].enabled),false)
  await click('Sesi aç')
  await page.evaluate(a=>window.simulate(a),audio)
  await phase.filter({hasText:'Konuşuyorsun'}).waitFor()
  await shot('voice-live')
  await phase.filter({hasText:'Konuşuyorum'}).waitFor({timeout:200000})
  await page.waitForFunction(()=>document.querySelector('.voiceStrip .hang'))
  await page.waitForTimeout(1900)
  assert.match(await phase.innerText(),/Konuşuyorum/)
  assert.ok(calls.includes('speak')&&calls.includes('dictate'))
  await page.evaluate(a=>window.simulate(a),audio)
  await phase.filter({hasText:'Konuşuyorsun'}).waitFor()
  await click('Sesli sohbeti bitir')
  await page.waitForFunction(()=>window.tracks.every(t=>t.readyState==='ended'))
  if(!process.argv.includes('--model')){
    uncertain=true
    const before=calls.filter(x=>['chat','openApp','hermesPlan'].includes(x)).length
    await click('Sesli sohbet')
    await phase.filter({hasText:'Dinliyorum'}).waitFor()
    await page.evaluate(a=>window.simulate(a),audio)
    await phase.filter({hasText:'Doğru duydum mu?'}).waitFor()
    await page.waitForTimeout(750)
    await page.locator('.voiceDraft textarea').fill('Düzeltilmiş metin')
    await click('Vazgeç')
    await phase.filter({hasText:'Dinliyorum'}).waitFor()
    await click('Sesli sohbeti bitir')
    assert.equal(calls.filter(x=>['chat','openApp','hermesPlan'].includes(x)).length,before)
    console.log('Discarded uncertain speech emitted no chat or action')
    await click('Yeni sohbet')
    for(const q of ['vanda deprem olmus bugun','bir sey olmus mu arastir']){
      await page.locator('.compose textarea').fill(q)
      await page.locator('.compose textarea').press('Enter')
      await page.locator('.question').filter({hasText:q}).waitFor()
      await page.locator('.speakNow').waitFor()
    }
    assert.equal(questions.at(-1),'Van deprem bugün bir sey olmus mu arastir')
    assert.equal(await page.locator('.answer table').count(),2)
    await page.locator('.webRef').last().click()
    assert.equal(await page.locator('.webSources details[open]').count(),1)
    await shot('search-check')
    await page.getByRole('button',{name:'Sesli oku',exact:true}).last().click()
    await page.getByRole('button',{name:'Okumayı durdur',exact:true}).last().waitFor()
    await page.waitForTimeout(1100)
    await page.getByRole('button',{name:'Okumayı durdur',exact:true}).last().click()
    assert.ok(calls.filter(k=>k==='speak').length>=2)
    console.log('Follow-up, table formatting and citations OK')
  }
  assert.equal(errors.length,0)
  console.log('Voice activity, local transcription, response audio, interruption and release OK')
}finally{
  form.kill()
  worker.stdin.end()
  await browser?.close()
  if(worker.exitCode===null)await once(worker,'exit')
  rmSync(home,{recursive:true,force:true})
}
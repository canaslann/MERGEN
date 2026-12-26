// Reminders in the real page with the real reminder process. No model needed.
// Usage: node test-tasks.mjs [path of desktop_worker.exe]
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {once} from 'node:events'
import assert from 'node:assert/strict'

const home=mkdtempSync(join(tmpdir(),'mergen-tasks-'))
const exe=resolve(process.argv[2]||'../target/release/desktop_worker.exe')
let browser,scheduler,send=()=>Promise.resolve()
function start(){
  const child=spawn(exe,['--tasks'],{cwd:resolve('..'),windowsHide:true,env:{...process.env,MERGEN_CHAT_HOME:home},stdio:['pipe','pipe','inherit']})
  createInterface({input:child.stdout}).on('line',line=>void send({lane:'tasks',...JSON.parse(line)}).catch(()=>{}))
  return child
}
try{
  scheduler=start()
  browser=await chromium.launch({channel:'chrome',args:['--mute-audio']})
  const page=await browser.newPage({locale:'tr-TR',viewport:{width:1280,height:820}})
  page.setDefaultTimeout(12000)
  const errors=[],opened=[]
  let opens='simulated',taken=false,chats=0,permissions=0
  const plain=[],notices=[]
  page.on('pageerror',e=>errors.push(e))
  send=data=>page.evaluate(data=>window.chrome.webview.dispatchEvent(new MessageEvent('message',{data})),data)
  await page.exposeFunction('post',async data=>{
    if(!data)return
    if(typeof data==='string'&&data.startsWith('tasks:'))return void scheduler.stdin.write(data.slice(6)+'\n')
    if(/^(?:notice|question):/.test(data))return void notices.push(data)
    const answer=result=>send({rid:data.rid,done:true,result})
    if(typeof data==='string'){plain.push(data);return answer(data.startsWith('stopKey:')?!taken||data==='stopKey:0:0':data==='boot'?false:true)}
    if(data.op==='permissions')permissions++
    if(data.op==='permissions')return answer({paused:false,confirm:'direct',root:''})
    if(data.op==='openApp'){opened.push(data.app);return answer({status:opens})}
    if(data.op==='actionTurn')return answer({windows:true,unsaved:true,tokens:0,ms:0,first:0,context:0,actions:data.actions})
    if(data.op==='chat'){chats++;if(data.prompt==='Uzun soru')await page.clock.fastForward(20000);await send({rid:data.rid,text:'Tamam.'});return answer({unsaved:true,tokens:1,ms:1,first:1,context:1})}
    return answer(data.op==='history'||data.op==='search'?[]:{})
  })
  await page.addInitScript(()=>{
    window.chrome.webview=new EventTarget()
    window.chrome.webview.postMessage=window.post
  })
  await page.route('https://mergen.local/**',route=>{
    const file={'/index.html':'index.html','/main.js':'dist/main.js','/main.css':'dist/main.css','/mark.svg':'mark.svg'}[new URL(route.request().url()).pathname]
    return file?route.fulfill({path:file}):route.abort()
  })
  const old=[
    {id:'one',title:'Su iç',prompt:'Su içmeyi hatırlat',due:Date.now()-3600000},
    {id:'two',title:'Defter',prompt:'Not Defteri aç',steps:[{op:'openApp',app:'Not Defteri'}],due:Date.now()-60*60000,daily:true}]
  await page.goto('https://mergen.local/index.html')
  await page.evaluate(old=>localStorage.setItem('mergen.routines.v1',JSON.stringify(old)),old)
  await page.reload()

  // Moved out of the browser profile. Both missed reminders wait in line.
  const bar=page.locator('.taskDue'),dismiss=bar.getByRole('button',{name:'Kapat'}),go=bar.getByRole('button',{name:'Başlat'})
  await bar.filter({hasText:'+1'}).waitFor()
  assert.deepEqual(await page.evaluate(()=>[localStorage.getItem('mergen.routines.v1'),JSON.parse(localStorage.getItem('mergen.routines.v1.backup')).length]),[null,2])
  // A draft holds the start button, it does not hide the reminder.
  const box=page.locator('.compose textarea')
  await box.fill('Taslak')
  assert.ok(await go.isDisabled())
  assert.ok(await bar.isVisible())
  await box.fill('')
  await dismiss.click()
  await bar.filter({hasText:'+1'}).waitFor({state:'detached'})

  // Not seen yet, so a crash and a new start still show it.
  scheduler.kill();await once(scheduler,'exit')
  scheduler=start()
  await page.reload()
  await bar.waitFor()
  assert.equal(opened.length,0)
  const title=await bar.locator('span').innerText()
  console.log('Import, queue, draft and restart OK')

  // Failure is told and kept. A second try that works clears it.
  if(!title.includes('Defter')){await dismiss.click();throw Error('Unexpected order: '+title)}
  opens='missing'
  await go.click()
  await bar.filter({hasText:'Tamamlanamadı'}).waitFor()
  assert.equal(opened.length,1)
  opens='simulated'
  await go.click()
  await bar.waitFor({state:'detached'})
  assert.equal(opened.length,2)
  console.log('Failed and repeated run OK')

  // By name, from the scheduler's rows.
  await box.fill('Defter görevini çalıştır');await box.press('Enter')
  await page.locator('.winResult').nth(2).waitFor()
  assert.equal(opened.length,3)

  // New ones through the panel. The panel stays open when it is time.
  const add=async(task)=>send({lane:'tasks',event:'none'}).then(()=>scheduler.stdin.write(JSON.stringify({op:'add',task})+'\n'))
  await page.getByRole('button',{name:'Görevler',exact:true}).first().click()
  await page.getByPlaceholder('Görev adı').fill('Elle')
  await page.locator('.desk textarea').fill('Bir şey yap')
  await page.locator('.desk').getByRole('button',{name:'Kaydet'}).click()
  await page.locator('.chosen').filter({hasText:'Elle'}).waitFor()
  await page.getByPlaceholder('Görev adı').fill('ELLE')
  await page.locator('.desk textarea').fill('Başka')
  await page.locator('.desk').getByRole('button',{name:'Kaydet'}).click()
  await page.getByText('Bu ad zaten var').waitFor()
  await add({id:'p',title:'Panel açık',prompt:'x',due:Date.now()+600})
  await page.locator('.desk .taskDue').filter({hasText:'Panel açık'}).waitFor()
  await page.locator('.deskHead').getByRole('button').click()
  await dismiss.click()
  await bar.waitFor({state:'detached'})

  // Opt-in start: once, at its time, also after a reload.
  await add({id:'a',title:'Otomatik',prompt:'Not Defteri aç',steps:[{op:'openApp',app:'Not Defteri'}],due:Date.now()+800,auto:true})
  await page.locator('.winResult').nth(3).waitFor()
  assert.equal(opened.length,4)
  await page.reload()
  await page.waitForTimeout(1500)
  assert.equal(opened.length,4)
  // Neither old nor unsafe steps start by themselves.
  await add({id:'late',title:'Geç',prompt:'x',steps:[{op:'openApp',app:'Paint'}],due:Date.now()-300000,auto:true})
  await add({id:'bad',title:'Sil',prompt:'x',steps:[{op:'recycleDocument',path:'a.txt'}],due:Date.now()-1000,auto:true})
  await add({id:'odd',title:'Bozuk',prompt:'x',steps:[{op:'format'}],due:Date.now()-900,auto:true})
  await bar.filter({hasText:'+2'}).waitFor()
  await page.waitForTimeout(3500)
  assert.equal(opened.length,4)
  await dismiss.click();await bar.filter({hasText:'Sil'}).waitFor()
  await dismiss.click();await bar.filter({hasText:'Bozuk'}).waitFor()
  await go.click();await bar.filter({hasText:'adımları geçersiz'}).waitFor()
  await dismiss.click()
  console.log('Panel, automatic start and step checks OK')

  // A private chat hides it, leaving the chat shows it again.
  await page.getByRole('button',{name:/^Gizli/}).first().click()
  await add({id:'g',title:'Gizlide',prompt:'x',due:Date.now()+300})
  await page.waitForTimeout(900)
  assert.equal(await bar.count(),0)
  await page.getByRole('button',{name:/Gizli/}).first().click()
  await bar.filter({hasText:'Gizlide'}).waitFor()
  await dismiss.click();await bar.waitFor({state:'detached'})

  // From a sentence: no model request, and gone once it has been read.
  const say=async(text,reply)=>{await box.fill(text);await box.press('Enter');await page.locator('.answer').last().filter({hasText:reply}).waitFor();await box.waitFor()}
  const asked=chats
  await say('Su içmemi hatırlat','Ne zaman')
  await say('2 saniye sonra',/için hatırlatma kurdum: Su iç/)
  await bar.filter({hasText:'Su iç'}).waitFor()
  assert.equal(await go.count(),0)
  await dismiss.click();await bar.waitFor({state:'detached'})
  await say('Yarın 9\'da su içmemi hatırlat',/yarın 09:00.*Su iç/)
  await say('Yarın 10\'da su içmemi hatırlat',/yarın 10:00.*Su iç/)
  await say('Bugün 00:01\'de fişi çekmemi hatırlat','geçmişte')
  await say('3 gün sonra',/Fişi çek/)
  await say('Her pazartesi 9\'da çöpü çıkarmamı hatırlat','kurmadım')
  await say('Yağmur yağarsa haber ver','takip edemem')
  await say('Hatırlatmalarım neler?',/yarın 09:00 · Su iç \(2\)[\s\S]*yarın 10:00 · Su iç \(3\)[\s\S]*Fişi çek/)
  assert.equal(await page.locator('.answer').last().locator('li').count(),4)
  assert.doesNotMatch(await page.locator('.answer').last().innerText(),/\*\*/)
  await page.getByRole('button',{name:'Görevler',exact:true}).first().click()
  const saved=page.locator('.chosen').filter({hasText:'Su iç'})
  assert.equal(await saved.count(),3)
  assert.equal(await saved.first().getByRole('button',{name:'Başlat'}).count(),0)
  await page.screenshot({path:'dist/reminders.png'})
  await page.locator('.deskHead').getByRole('button').click()
  await page.getByRole('button',{name:/^Gizli/}).first().click()
  await say('5 dakika sonra beni uyar','Gizli sohbette')
  assert.equal(chats,asked)

  // Closing into the tray ends the private chat. Opening it warms the model up.
  await box.fill('gizli taslak')
  await page.evaluate(()=>window.dispatchEvent(new Event('mergen-hide')))
  await page.locator('.app:not(.private)').waitFor()
  assert.equal(await box.inputValue(),'')
  const before=permissions
  await page.evaluate(()=>window.dispatchEvent(new Event('mergen-show')))
  await page.waitForTimeout(200)
  assert.equal(permissions,before+1)

  // The stop shortcut: a warning while it is taken, and a new one.
  const settings=()=>page.locator('.profile').click()
  assert.equal(await page.locator('.notice').count(),0)
  taken=true
  await page.reload()
  await page.locator('.notice').filter({hasText:'Ctrl + Shift + X başka bir programda'}).getByRole('button',{name:'Değiştir'}).click()
  await page.screenshot({path:'dist/settings.png'})
  taken=false
  const keys=page.locator('.keys')
  await keys.click()
  await page.keyboard.press('Control+C')
  assert.equal(await keys.innerText(),'…')
  await page.keyboard.press('Control+Alt+Q')
  await keys.filter({hasText:'Ctrl + Alt + Q'}).waitFor()
  await page.waitForTimeout(200)
  assert.deepEqual(plain.filter(x=>x.startsWith('stopKey:')).slice(-2),['stopKey:0:0','stopKey:3:81'])
  await keys.click();await page.keyboard.press('Escape')
  await keys.filter({hasText:'Ctrl + Alt + Q'}).waitFor()
  assert.ok(await page.locator('.settings').isVisible())
  await page.getByRole('switch',{name:/Windows ile başlat/}).click()
  await page.getByRole('switch',{name:/^Kapatınca tepside/}).click()
  await page.waitForTimeout(200)
  assert.ok(plain.includes('bootOn'))
  assert.equal(plain.findLast(x=>x.startsWith('stay:')),'stay:off:tr')
  await page.getByRole('button',{name:'Tamam'}).click()
  assert.equal(await page.locator('.notice').count(),0)
  // Quiet hours: off at first, sent to the window, mentioned by new reminders.
  assert.equal(plain.findLast(x=>x.startsWith('quiet:')),'quiet:0:0')
  await settings()
  await page.getByRole('switch',{name:/^Sessiz saatler/}).click()
  await page.getByLabel('Sessiz saat başlangıcı').fill('22:30')
  await page.getByLabel('Sessiz saat bitişi').fill('22:30')
  await page.getByLabel('Sessiz saat bitişi').fill('07:15')
  await page.waitForTimeout(200)
  assert.equal(plain.findLast(x=>x.startsWith('quiet:')),'quiet:1350:435')
  assert.ok(!plain.includes('quiet:1350:1350'))
  await page.screenshot({path:'dist/quiet.png'})
  await page.getByRole('button',{name:'Tamam'}).click()
  await say('Yarın 23\'te ilacımı almamı hatırlat','bildirimi 07:15 olunca')
  await say('Yarın 21\'de çayı kapatmamı hatırlat',/için hatırlatma kurdum/)
  assert.doesNotMatch(await page.locator('.answer').last().innerText(),/Sessiz/)

  // Long replies are announced without their content. Short and private ones are not.
  assert.deepEqual(notices,[])
  await page.clock.install()
  await say('Kısa soru','Tamam')
  assert.deepEqual(notices,[])
  await say('Uzun soru','Tamam')
  await page.waitForTimeout(100)
  assert.deepEqual(notices,['notice:Yanıtın hazır.'])
  await page.getByRole('button',{name:/^Gizli/}).first().click()
  await say('Uzun soru','Tamam')
  await page.waitForTimeout(100)
  assert.equal(notices.length,1)
  await page.getByRole('button',{name:/Gizli/}).first().click()
  console.log('Quiet hours and notices OK')
  let stops=0
  await page.exposeFunction('stopped',()=>{stops++})
  await page.evaluate(()=>window.addEventListener('mergen-emergency',()=>window.stopped()))
  await page.keyboard.press('Control+Shift+X')
  await page.keyboard.press('Control+Alt+Q')
  await page.waitForTimeout(200)
  assert.equal(stops,1)
  console.log('Sentences, tray and stop shortcut OK')
  assert.deepEqual(errors,[])
  console.log('Reminders OK')
}finally{
  await browser?.close()
  scheduler.stdin.end()
  if(scheduler.exitCode===null&&scheduler.signalCode===null)await once(scheduler,'exit')
  rmSync(home,{recursive:true,force:true})
}

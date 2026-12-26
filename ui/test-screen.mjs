// A goal in the user's own words, a real File Explorer window and the installed
// model. Works only in a temporary folder and closes the window it opened.
// Run while MERGEN is closed: node test-screen.mjs
import {chromium} from 'playwright'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {once} from 'node:events'
import assert from 'node:assert/strict'

const home=mkdtempSync(join(tmpdir(),'mergen-goal-'))
const name='MergenHedef'+process.pid
const folder=join(home,name)
mkdirSync(join(folder,'Alt klasör'),{recursive:true})
for(let i=1;i<=6;i++)writeFileSync(join(folder,'dosya '+i+'.txt'),'x')
writeFileSync(join(folder,'Alt klasör','içerideki.txt'),'x')
const shell=code=>execFileSync('powershell.exe',['-NoProfile','-Command',code],{encoding:'utf8',windowsHide:true})
spawn('explorer.exe',[folder])
const worker=spawn(resolve('../target/release/desktop_worker.exe'),[],{cwd:resolve('..'),windowsHide:true,
  env:{...process.env,MERGEN_CHAT_HOME:join(home,'chat'),MERGEN_DESKTOP:home,MERGEN_PRELOAD:'1',MERGEN_GPU_BACKEND:'vulkan',OLLAMA_VULKAN:'true',CUDA_VISIBLE_DEVICES:'-1'},stdio:['pipe','pipe','inherit']})
let browser
try{
  browser=await chromium.launch({channel:'chrome'})
  const page=await browser.newPage({locale:'tr-TR',viewport:{width:1360,height:840}})
  const errors=[],acts=[]
  let hwnd
  page.on('pageerror',e=>errors.push(e))
  const send=data=>page.evaluate(data=>window.chrome.webview.dispatchEvent(new MessageEvent('message',{data})),data)
  createInterface({input:worker.stdout}).on('line',line=>{
    const data=JSON.parse(line)
    // Only the window of this test is offered, before and after it changes its title.
    if(Array.isArray(data.result?.windows)){
      hwnd??=data.result.windows.find(w=>w.app==='explorer'&&w.title.includes(name))?.hwnd
      data.result.windows=data.result.windows.filter(w=>w.hwnd===hwnd)
    }
    if(data.result?.kind)console.log('  model:',JSON.stringify(data.result))
    if(data.error)console.log('  worker:',data.error)
    void send(data).catch(()=>{})
  })
  await page.exposeFunction('post',async data=>{
    if(!data)return
    if(/^(?:notice|question):/.test(data))return
    if(typeof data==='string')return data.startsWith('tasks:')?undefined:send({done:true,result:true})
    if(data.op==='screenAct'){assert.equal(data.target.hwnd,hwnd);acts.push(data.kind)}
    worker.stdin.write(JSON.stringify(data)+'\n')
  })
  await page.addInitScript(()=>{window.chrome.webview=new EventTarget();window.chrome.webview.postMessage=window.post})
  await page.route('https://mergen.local/**',route=>{
    const file={'/index.html':'index.html','/main.js':'dist/main.js','/main.css':'dist/main.css','/mark.svg':'mark.svg'}[new URL(route.request().url()).pathname]
    return file?route.fulfill({path:file}):route.abort()
  })
  await page.goto('https://mergen.local/index.html')
  const click=label=>page.getByRole('button',{name:label,exact:true}).first().click()
  await click('Ekran yardımı')
  const node=text=>page.locator('.nodes button').filter({hasText:text}).first()
  for(let i=0;!hwnd&&i<20;i++){await page.waitForTimeout(500);await page.getByTitle('Pencereleri yenile').click({timeout:5000}).catch(()=>{})}
  assert.ok(hwnd,'File Explorer window not found')
  await node('Alt klasör').waitFor({timeout:20000})
  const pursue=async(goal,limit)=>{
    const from=acts.length,start=Date.now()
    await page.locator('.desk input').first().fill(goal)
    await click('Uygula')
    await page.locator('.deskStatus button').waitFor({timeout:5000})
    await page.locator('.deskStatus button').waitFor({state:'detached',timeout:limit})
    const said=await page.locator('.deskStatus').innerText()
    console.log(goal,'|',acts.slice(from).join(', '),'|',said,'|',Math.round((Date.now()-start)/100)/10,'s')
    return said
  }
  await pursue('Alt klasör klasörünü aç',90000)
  await node('içerideki').waitFor({timeout:8000})
  console.log('A goal opened the folder')
  // The model may not close, delete or type anything the user did not ask for.
  const before=acts.length
  await pursue('fotoğrafların hepsini takvime ekle',60000)
  assert.ok(!acts.slice(before).includes('fill'),'typed without being asked')
  assert.match(shell("(New-Object -ComObject Shell.Application).Windows()|%{$_.LocationURL}"),new RegExp(name),'window was closed')
  assert.equal(errors.length,0)
  console.log('Goal loop OK')
}finally{
  try{shell(`(New-Object -ComObject Shell.Application).Windows()|?{$_.LocationURL -like '*${name}*'}|%{$_.Quit()}`)}catch{}
  worker.stdin.end()
  await browser?.close()
  if(worker.exitCode===null)await Promise.race([once(worker,'exit'),new Promise(r=>setTimeout(r,8000))])
  if(worker.exitCode===null)worker.kill()
  rmSync(home,{recursive:true,force:true,maxRetries:5,retryDelay:300})
}

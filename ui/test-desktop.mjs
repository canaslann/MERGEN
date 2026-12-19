// Render the desktop frontend in an isolated browser with a WebView2-compatible
// message transport, backed by the real Rust worker and a temporary history.
import {chromium} from 'playwright'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join} from 'node:path'
import {once} from 'node:events'
import assert from 'node:assert/strict'
const home=mkdtempSync(join(tmpdir(),'mergen-ui-'))
const note=join(home,'Deneme.md')
writeFileSync(note,'Teslim tarihi 24 Mayıs 2029. Referans KUZEY-18.')
const worker=spawn(resolve('../target/release/examples/desktop_worker.exe'),[],{
  cwd:resolve('..'),windowsHide:true,env:{...process.env,MERGEN_CHAT_HOME:home,MERGEN_GPU_BACKEND:'vulkan',OLLAMA_VULKAN:'true',CUDA_VISIBLE_DEVICES:'-1'},stdio:['pipe','pipe','inherit']
})
let browser
try{
  browser=await chromium.launch({channel:'chrome',args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
  const page=await browser.newPage({locale:'tr-TR',viewport:{width:1320,height:810}})
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>console.error(e))
  const send=data=>page.evaluate(data=>window.chrome.webview.dispatchEvent(new MessageEvent('message',{data})),data)
  createInterface({input:worker.stdout}).on('line',line=>void send(JSON.parse(line)))
  let incoming=''
  await page.exposeFunction('post',data=>{
    if(typeof data==='string' && data.startsWith('part:')){
      incoming+=data.slice(5)
      return send({more:true})
    }
    if(typeof data==='string' && data.startsWith('end:')){
      data=JSON.parse(incoming+data.slice(4))
      incoming=''
    }
    if(typeof data==='string')return send({done:true,result:data==='document'?note:true})
    worker.stdin.write(JSON.stringify(data)+'\n')
  })
  await page.addInitScript(()=>{
    window.chrome.webview=new EventTarget()
    window.chrome.webview.postMessage=window.post
  })
  await page.route('https://mergen.local/**',route=>{
    const path=new URL(route.request().url()).pathname
    const file={'/index.html':'index.html','/main.js':'dist/main.js','/main.css':'dist/main.css','/mark.svg':'mark.svg'}[path]
    return file?route.fulfill({path:file}):route.abort()
  })
  await page.goto('https://mergen.local/index.html')
  const click=name=>page.getByRole('button',{name,exact:true}).first().click()
  const check=text=>page.getByText(text,{exact:true}).first().waitFor()
  const shot=name=>page.screenshot({path:'dist/'+name+'.png'})
  await check('Yeni sohbet')
  await shot('desktop')
  await click('Ayarlar')
  await click('Mikrofonu dene')
  await page.locator('meter').waitFor()
  await page.locator('.micSettings option:nth-child(2)').waitFor({state:'attached'})
  const device=await page.locator('.micSettings select').selectOption({index:1})
  await shot('settings')
  await click('Tamam')
  await page.reload()
  await click('Ayarlar')
  assert.equal(await page.locator('.micSettings select').inputValue(),device[0])
  await click('Tamam')
  await click('Dikte')
  await page.locator('.recording meter').waitFor()
  await click('Vazgeç')
  assert.equal(await page.locator('textarea').inputValue(),'')
  if(process.argv.includes('--voice')){
    // Supply short local speech samples through a MediaStream. Exercise the
    // recorder, resampling, worker and editable draft without opening a mic.
    for(const [fixture,expected] of [['tr-test',/merhaba|istanbul/iu],['voice-test',/local project/i]]){
      const wav=readFileSync('../target/desktop/'+fixture+'.wav').toString('base64')
      await page.evaluate(async data=>{
        const ctx=new AudioContext()
        await ctx.resume()
        const source=ctx.createBufferSource()
        source.buffer=await ctx.decodeAudioData(Uint8Array.from(atob(data),ch=>ch.charCodeAt(0)).buffer)
        const output=ctx.createMediaStreamDestination()
        source.connect(output)
        navigator.mediaDevices.getUserMedia=async()=>{
          source.start(ctx.currentTime+.25)
          return output.stream
        }
        window.sampleEnded=new Promise(resolve=>source.onended=()=>resolve(true))
        window.sampleContext=ctx
      },wav)
      await click('Dikte')
      await page.locator('.recording meter').waitFor()
      await page.evaluate(()=>window.sampleEnded)
      await click('Durdur')
      await page.locator('.recording').waitFor({state:'hidden',timeout:60000})
      const draft=await page.locator('textarea').inputValue()
      console.log('Draft',draft)
      assert.match(draft,expected)
      assert.equal(await page.locator('article').count(),0)
      await page.locator('textarea').fill('')
      await page.evaluate(()=>window.sampleContext.close())
    }
    await page.reload()
  }
  await click('Kişisel hafıza')
  await click('Ekle')
  await page.getByPlaceholder('Ör. Yanıt tercihim').fill('Renk')
  await page.getByPlaceholder('Ör. Kısa ve net yanıtlar').fill('Turkuaz')
  await click('Kaydet')
  await page.locator('.entry').filter({hasText:'Turkuaz'}).waitFor()
  await shot('memory')
  await click('Kapat')
  await click('Belgeler')
  await page.locator('dialog').getByRole('button',{name:'Dosya ekle'}).click()
  await page.locator('.entry').filter({hasText:'Deneme.md'}).waitFor()
  await page.getByPlaceholder('Belgelerinde ne arıyorsun?').fill('KUZEY-18')
  await click('Metinde ara')
  await check('Kaynaklar')
  await shot('docs')
  await click('Kapat')
  await click('Model yöneticisi')
  await page.locator('.modelRow').filter({hasText:'qwen-fast'}).waitFor()
  await shot('models')
  await click('Kapat')
  await click('English')
  await click('Projects')
  await page.getByPlaceholder('New project name').fill('Sky')
  await click('Create')
  assert.equal(await page.locator('dialog option:checked').textContent(),'Sky')
  await click('Close')
  await page.locator('textarea').fill('Gizli moda geç')
  await page.locator('textarea').press('Enter')
  await check('Exit private chat')
  assert(await page.getByRole('button',{name:'Documents'}).first().isDisabled())
  await page.locator('textarea').fill('Exit private mode')
  await page.locator('textarea').press('Enter')
  await check('Private chat')
  // Finish the history and memory requests before reloading the mock bridge.
  // Its worker survives navigation and could otherwise reply to the next page.
  await page.locator('.capture').waitFor()
  assert.equal(await page.locator('[role=alert]').count(),0)
  await page.reload()
  await check('New chat')
  await page.locator('.capture').waitFor()
  assert.equal(await page.locator('[role=alert]').count(),0)
  await shot('desktop-en')
  await page.locator('input[type=file]').setInputFiles({name:'bad.exe',mimeType:'text/plain',buffer:Buffer.from('test')})
  await page.locator('.fileError').waitFor()
  await page.locator('.fileError button').click()
  const drop=await page.evaluateHandle(()=>{
    const dt=new DataTransfer()
    dt.items.add(new File(['Aquila projesinin teslim tarihi 17 Eylül 2029. Proje kodu DENIZ-379.'],'Proje notları.md'))
    return dt
  })
  await page.locator('main').dispatchEvent('dragenter',{dataTransfer:drop})
  await page.locator('.dropZone').waitFor()
  await shot('drop')
  await page.locator('main').dispatchEvent('drop',{dataTransfer:drop})
  await page.locator('.fileCard').waitFor()
  await page.locator('.spin').waitFor({state:'hidden'})
  await page.locator('input[type=file]').setInputFiles(note)
  await page.locator('.fileCard').nth(1).waitFor()
  await page.locator('.spin').waitFor({state:'hidden'})
  await click('Remove attachment Deneme.md')
  await page.locator('textarea').fill('Proje kodu nedir?')
  await shot('attached')
  if(process.argv.includes('--live')){
    async function ask(question,n){
      await page.locator('textarea').fill(question)
      await page.locator('.send').click()
      await page.locator('article .meta, [role=alert]').nth(n).waitFor({timeout:180000})
      assert.equal(await page.locator('[role=alert]').count(),0)
      const answer=await page.locator('.answer').last().innerText()
      console.log(answer)
      return answer
    }
    assert.match(await ask('Proje kodu nedir?',0),/379/)
    await page.locator('details.sources summary').click()
    await shot('answer')
    await page.reload()
    await page.locator('.recent .row button').first().click()
    await page.locator('.compose .fileCard').waitFor()
    assert.match(await ask('When is the project due? Use a full sentence.',1),/September/i)
    await click('Clear files')
    const tr=await ask('Türkiye’nin başkentini bir cümleyle açıkla.',2)
    assert.match(tr,/Ankara/)
    assert.match(tr,/başkent/i)
    const en=await ask('What is the capital of France? Please write a complete sentence.',3)
    assert.match(en,/Paris/)
    assert.match(en,/capital/i)
  }
  console.log('Desktop panels OK')
}finally{
  worker.stdin.end()
  if(worker.exitCode===null)await once(worker,'exit')
  await browser?.close()
  rmSync(home,{recursive:true,force:true})
}

import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
const port = '4326'
const server = spawn(process.execPath, ['server.mjs'],{env:{...process.env,MERGEN_UI_PORT:port},stdio:['ignore','pipe','inherit']})
let browser
try {
  await Promise.race([once(server.stdout,'data'),once(server,'exit').then(()=>{throw Error('Server exited')})])
  browser = await chromium.launch({channel:'chrome'})
  const page = await browser.newPage({locale:'en-US',viewport:{width:1360,height:840}})
  page.setDefaultTimeout(5000)
  page.on('pageerror',e=>console.error(e))
  const button = name=>page.getByRole('button',{name,exact:true}).first().click()
  const input = page.locator('textarea')
  const history = ()=>page.evaluate(()=>localStorage.getItem('mergen.chats.v1'))
  await page.goto('http://127.0.0.1:'+port)
  await page.getByText('New chat').waitFor()
  await page.screenshot({path:'dist/english.png'})
  await input.fill('Şimdi Çeşme, ıİğüşöç')
  await button('Türkçe')
  assert.equal(await input.inputValue(),'Şimdi Çeşme, ıİğüşöç')
  await button('Ayarlar')
  assert.equal(await page.locator('dialog select').count(),0)
  await button('Tamam')
  await page.reload()
  await page.getByText('Yeni sohbet').waitFor()
  assert.equal(await page.locator('html').getAttribute('lang'),'tr')
  assert.equal(await page.locator('.actions select').count(),0)
  await page.screenshot({path:'dist/turkish.png'})
  await page.setViewportSize({width:375,height:750})
  await page.locator('aside').waitFor({state:'hidden'})
  await page.screenshot({path:'dist/mobile.png'})
  assert(await page.evaluate(()=>document.querySelector('.workspace').scrollWidth <= window.innerWidth))
  await button('Kenar çubuğu')
  await button('Gizli sohbet')
  const live = process.argv.includes('--live')
  if (!live) await page.route('**/chat',route=>{
    const {prompt,reply} = route.request().postDataJSON()
    assert.equal(reply,undefined)
    return route.fulfill({body:'{"text":"Mer"}\n{"text":"haba!"}\n{"done":true}\n'})
  })
  async function ask(question) {
    await input.fill(question)
    await button('Gönder')
    await page.locator('article button,[role=alert]').first().waitFor({timeout:live?230000:5000})
    assert.equal(await page.locator('[role=alert]').count(),0)
    console.log('Reply:',await page.locator('.answer').last().innerText())
  }
  await ask(live?'Kısaca kendini tanıt.':'İzmir')
  assert.equal(await history(),null)
  await button('Kenar çubuğu')
  await button('Gizli sohbetten çık')

  await ask('What is the capital of Türkiye?')
  assert.equal(JSON.parse(await history()).length,1)
  await button('English')
  await page.keyboard.press('Control+k')
  await page.locator('input[type=search]').fill('Türkiye')
  await page.locator('dialog .row button').first().click()
  await button('Toggle sidebar')
  await button('Delete')
  await page.locator('.danger').click()
  assert.equal(await history(),'[]')
  console.log('Bilingual UI checks passed')
} finally {
  await browser?.close()
  server.kill()
}

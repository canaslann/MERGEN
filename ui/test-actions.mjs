// The real action code with the real worker. Only the Windows shell and the
// page are simulated, so this also runs without a browser or a model.
import {build} from 'esbuild'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {existsSync,mkdtempSync,mkdirSync,readFileSync,readdirSync,writeFileSync,rmSync,copyFileSync,chmodSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {resolve,join,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {once} from 'node:events'
import assert from 'node:assert/strict'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..')
const suffix=process.platform==='win32'?'.exe':''
const exe=['release','debug'].map(kind=>join(root,'target',kind,'desktop_worker'+suffix)).find(existsSync)
assert.ok(exe,'Build desktop_worker first')
const home=mkdtempSync(join(tmpdir(),'mergen-actions-'))
const places={DESKTOP:'Desktop',DOCUMENTS:'Documents',DOWNLOADS:'Downloads',PICTURES:'Pictures',MUSIC:'Music',VIDEOS:'Videos'}
const env={...process.env,MERGEN_CHAT_HOME:join(home,'chats'),MERGEN_PRELOAD:'0'}
for(const [key,name] of Object.entries(places)){mkdirSync(join(home,name));env['MERGEN_'+key]=join(home,name)}
const here=(...parts)=>join(home,...parts)
// Outside Windows a stand-in moves deleted items to a folder.
let worker=exe
const bin=here('bin'),canDelete=process.platform!=='win32'
if(canDelete){
  mkdirSync(bin);mkdirSync(here('recycled'))
  worker=join(bin,'desktop_worker')
  copyFileSync(exe,worker)
  writeFileSync(join(bin,'mergen_recycle.exe'),'#!/bin/sh\nbin="'+here('recycled')+'"\nif [ "$1" = --restore ]; then mv "$bin/$(basename "$2")" "$2"; else mv "$1" "$bin/"; fi\n')
  chmodSync(join(bin,'mergen_recycle.exe'),0o755)
}
const child=spawn(worker,[],{cwd:root,env,stdio:['pipe','pipe','inherit']})

// The page: one ordered pipe like WebView2, no dialog may open in direct mode.
const listeners=new Set(),calls=[],asked=[],planned=[]
const plans={}
const installed=['Spotify','Steam','Not Defteri','Filmler ve TV','Google Chrome']
const running=new Set()
const same=(a,b)=>a.toLowerCase()===b.toLowerCase()
let level=50,plays=true
function shell(result){
  if(result.appAction){
    const {appAction:op,name,direct,exact}=result
    calls.push([op,name,direct,exact].slice(0,2))
    assert.equal(typeof direct,'boolean')
    const app=installed.find(a=>same(a,name))
    if(op==='openApp'){
      if(!app)return {status:'missing',near:name==='Film'?['Filmler ve TV']:[]}
      const status=running.has(app)?'focused':'started'
      running.add(app)
      return {status,name:app}
    }
    if(name==='Taslak')return {status:'stillOpen'}
    if(!app||!running.delete(app))return {status:'missing'}
    return {status:'exited'}
  }
  if(result.act){
    calls.push([result.act,result.command??result.path??result.app??''])
    if(result.act==='volume'){const before=level;level=result.command==='set'?result.value:level;return {status:'done',value:level,before,muted:false,wasMuted:false}}
    if(result.act==='screenshot')return {status:'done',name:'Ekran.png',location:join(result.path,'Ekran.png')}
    if(result.act==='musicSearch'){calls.at(-1)[1]=result.text;return installed.includes('Spotify')?plays?{status:'done',name:'Spotify',...(result.command==='play'?{playing:'Motive - EXORCIST',matched:plays!=='other'}:{})}:{status:'notPlaying',name:'Spotify'}:{status:'missing'}}
    if(result.act==='media')return {status:'sent'}
    if(result.act==='windowAction'&&result.app==='Yok')return {status:'missing'}
    return {status:'done'}
  }
  if(result.external){calls.push(['external',result.external]);return {opened:true}}
}
const post=data=>{for(const listener of [...listeners])listener({data})}
createInterface({input:child.stdout}).on('line',line=>{
  const data=JSON.parse(line)
  const reply=data.done&&data.result&&shell(data.result)
  if(reply)data.result={...reply,ticket:data.result.ticket}
  setTimeout(post,0,data)
})
const webview={
  postMessage(data){
    if(typeof data==='string'&&data.startsWith('end:'))data=JSON.parse(data.slice(4))
    if(data?.op==='chat'){asked.push(data.prompt);setTimeout(()=>{post({text:'Model'});post({done:true,result:{tokens:1,ms:1,first:1,context:1,unsaved:true}})});return}
    // The planner's own reading is tested in Rust. Here it is what it returns.
    if(data?.op==='actionPlan'){planned.push(data);const plan=plans[data.prompt];setTimeout(post,0,plan?{done:true,result:plan}:{done:true,result:{kind:'chat'}});return}
    if(data?.op==='compose'){setTimeout(post,0,{done:true,result:{content:'1. Koşu\n2. Şınav'}});return}
    if(data&&typeof data==='object')child.stdin.write(JSON.stringify(data)+'\n')
  },
  addEventListener:(_,f)=>listeners.add(f),removeEventListener:(_,f)=>listeners.delete(f)}
let dialogs=[]
const element=()=>({style:{},append(...items){this.items=[...this.items||[],...items]},remove(){},showModal(){dialogs.push(this)}})
globalThis.window=Object.assign(new EventTarget(),{chrome:{webview}})
globalThis.location={origin:'https://mergen.local'}
globalThis.document={querySelector:()=>null,createElement:element,body:element(),documentElement:{lang:'tr'}}

try{
  const file=here('chat.mjs')
  await build({entryPoints:[join(root,'ui/src/chat.ts')],bundle:true,format:'esm',platform:'neutral',outfile:file,logLevel:'error'})
  const {stream,rpc,undoable,directMode,needsReview}=await import(pathToFileURL(file))
  let chat={id:'new',turns:[]},live=[]
  const fresh=()=>{chat={id:'new',turns:[]}}
  // The question goes through the same function as a typed message.
  async function say(prompt,{lang='tr',secret=false}={}){
    let answer='';live=[]
    const signal=new AbortController().signal
    const meta=await stream(prompt,chat,[],secret,signal,part=>{answer+=part},()=>{},false,false,p=>live.push(p),{web:'off',lang,detail:false,regenerate:false})
    chat={...chat,id:meta?.id?'db:'+meta.id:chat.id,turns:[...chat.turns,{question:prompt,answer,meta}]}
    return {answer,meta}
  }
  async function expect(prompt,pattern,status='ok',options){
    const {answer,meta}=await say(prompt,options)
    assert.match(answer,pattern,prompt)
    if(status)assert.deepEqual(meta.actions?.map(a=>a.status).join()||'none',status,prompt+' -> '+answer)
    return {answer,meta}
  }
  assert.equal((await rpc({op:'permissions'})).confirm,'direct')
  // Only a song that really started counts as done.
  await expect('Spotifydan Motive Exorcist sarkisini ac',/^Spotify’da çalıyor: Motive - EXORCIST\.$/)
  assert.deepEqual(calls.splice(0),[['musicSearch','Motive Exorcist']])
  await expect("Spotify'da lofi ara",/aramasını açtım\.$/)
  plays='other'
  await expect("Spotify'dan Duman çal",/ilk sonucu başlattım\. Şu an çalan: Motive - EXORCIST/)
  plays=false
  await expect("Spotify'dan Duman çal",/çalmaya başlatamadım/,'fail')
  plays=true;calls.length=0
  installed.splice(installed.indexOf('Spotify'),1)
  await expect('Spotifyi ac ve KAOS playlistini calistir',/Spotify üzerinde “KAOS” aramasını açtım/)
  assert.deepEqual(calls.splice(0),[['musicSearch','KAOS'],['external','https://open.spotify.com/search/KAOS']])
  installed.unshift('Spotify')
  await expect('geri dönüşüm kutusunu aç',/Geri Dönüşüm Kutusu’nu açtım/)
  assert.deepEqual(calls.splice(0),[['openBin','']])
  fresh()
  assert.ok(directMode())

  // Failures taken from the owner's own chats
  await expect('Spotify uygulamasini ac',/^Spotify'ı açtım\.$/)
  await expect('Close',/Spotify'ı tamamen kapattım/)
  assert.deepEqual(calls.splice(0),[['openApp','Spotify'],['closeApp','Spotify']])
  await expect('uygulamayi da kapat',/Spotify açık görünmüyor/,'fail')
  await expect('Open Steam app',/^Opened Steam\.$/,'ok',{lang:'en'})
  await expect('Steam uygulamasini ac',/zaten açıktı/)
  calls.splice(0)
  const film=await expect('Film uygulamasını açar mısın?',/bulamadım\. Şunlar var: Filmler ve TV/,'fail')
  assert.deepEqual(film.meta.actions[0].suggest,['Filmler ve TV'])
  await expect('evet',/Filmler ve TV'i açtım/)
  await expect('Zzqq uygulamasını aç',/yüklü değil.*Google’da Zzqq ara/,'fail')
  await expect('Steam uygulaması',/Steam zaten açıktı/)
  calls.splice(0)
  fresh()
  await expect('Boş klasörü nereye oluşturdun?',/oluşturmadım/,'none')
  await expect('Masaüstüne boş bir dosya açmanı istiyorum.',/Masaüstünde “Yeni Dosya\.txt” dosyasını oluşturdum/)
  await expect('Tamam, şimdi boş bir, Foldra.',/“Yeni Klasör” klasörünü oluşturdum/)
  assert.ok(existsSync(here('Desktop','Yeni Klasör'))&&existsSync(here('Desktop','Yeni Dosya.txt')))
  const where=await expect('Nereye oluşturdun?',/“Yeni Klasör” şurada \(Masaüstü\): .+Yeni Klasör$/,'none')
  assert.ok(where.answer.includes(join('Desktop','Yeni Klasör')))
  await expect('Boş dosyayı nereye oluşturdun?',/Yeni Dosya\.txt$/,'none')
  await expect('ne yaptın',/klasörünü oluşturdum/,'none')
  await expect('Klasör oluşturdun mu?',/^Evet\./,'none')
  assert.deepEqual(asked,[],'the chat model must not see any of these')

  // Results stay with the saved chat
  const reopened=await rpc({op:'open',id:Number(chat.id.slice(3))})
  const saved=reopened.findLast(t=>t.meta?.actions)
  assert.equal(saved.meta.actions[0].op,'createFolder')
  assert.equal(saved.meta.actions[0].undo,true)
  chat={id:chat.id,turns:reopened}

  // Undo, one step at a time, never a changed file
  if(canDelete){
    assert.equal(undoable(chat.turns).actions[0].op,'createFolder')
    await expect('geri al',/“Yeni Klasör” klasörünü geri aldım/)
    assert.equal(existsSync(here('Desktop','Yeni Klasör')),false)
    writeFileSync(here('Desktop','Yeni Dosya.txt'),'elle yazıldı')
    await expect('Son işlemi geri al',/değişmiş, dokunmadım/,'fail')
    assert.ok(existsSync(here('Desktop','Yeni Dosya.txt')))
  }
  fresh()
  await expect('Kapat',/Neyi kapatayım/,'none')
  await expect('Geri al',/geri alabileceğim bir işlem yok/,'none')
  writeFileSync(here('Documents','Ödev.txt'),'bir')
  await expect('odev dosyasını masaüstüne taşı',/“Ödev\.txt” dosyasını “Masaüstü” klasörüne taşıdım/)
  writeFileSync(here('Documents','Plan.txt'),'bir')
  await expect('Plan.txt dosyasını masaüstüne taşı',/“Plan\.txt” dosyasını “Masaüstü” klasörüne taşıdım/)
  assert.ok(existsSync(here('Desktop','Plan.txt'))&&!existsSync(here('Documents','Plan.txt')))
  await expect('geri al',/taşıdım/)
  assert.ok(!existsSync(here('Desktop','Plan.txt'))&&existsSync(here('Documents','Plan.txt')))
  await expect('Belgelerdeki Plan.txt dosyasına "iki" yaz',/içeriğini değiştirdim.*yedekledim/)
  assert.equal(readFileSync(here('Documents','Plan.txt'),'utf8'),'iki')
  assert.equal(readdirSync(here('chats','yedekler')).length,1)
  await expect('bunu geri al',/önceki hâlini geri getirdim/)
  assert.equal(readFileSync(here('Documents','Plan.txt'),'utf8'),'bir')
  await expect('plan dosyasını aç',/Belgeler\/Plan\.txt\nbir/)
  writeFileSync(here('Desktop','Plan.txt'),'başka')
  await expect('plan dosyasını sil',/birden fazla yerde var: Masaüstü\/Plan\.txt, Belgeler\/Plan\.txt/,'fail')
  await expect('Belgelere Dersler adında bir klasör oluştur',/Belgeler’de “Dersler” klasörünü oluşturdum/)
  await expect('Klasörün adını Notlar yap',/“Dersler” adını “Notlar” yaptım/)
  assert.ok(existsSync(here('Documents','Notlar')))
  await expect('Yok klasörünü aç',/klasörünü Masaüstü, Belgeler.*bulamadım/,'fail')

  // Several steps report as they finish. One failure does not hide another result.
  calls.splice(0)
  const many=await expect("Spotify'ı aç, sesi %30 yap ve Taslak'ı kapat",/Spotify'ı açtım\.\nSesi %30 yaptım\.\nTaslak hâlâ açık/,'ok,ok,fail')
  assert.deepEqual(live.filter(p=>p.phase==='act').map(p=>p.actions.length),[0,1,2])
  assert.equal(many.meta.actions[1].undo,true)
  await expect('geri al',/Sesi %50 yaptım\.\nSpotify'ı tamamen kapattım/,'ok,ok')
  await expect('wezterne merhaba yazar mısın',/Terminal pencerelerine yazı göndermiyorum/,'none')
  await expect("Taslak'ı kapat",/hâlâ açık/,'fail')
  await expect('tekrar dan dene',/hâlâ açık/,'fail')
  await expect('hayır kapattın dostum çalışt',/Haklısın, Taslak kapanmış/,'none')
  calls.splice(0)
  await expect("YouTube'u aç",/YouTube sitesini açtım/)
  assert.deepEqual(calls.splice(0),[['openApp','YouTube'],['external','https://www.youtube.com/']])
  await expect("YouTube'da Barış Manço ara",/YouTube üzerinde “Barış Manço” aramasını açtım/)
  await expect('github.com aç',/github\.com sayfasını açtım/)
  await expect('İndirilenleri aç',/İndirilenler klasörünü açtım/)
  await expect('Bluetooth’u aç',/doğrudan değiştiremiyorum.*Bluetooth/)
  await expect('Ekran görüntüsü al',/Resimler klasörüne kaydettim/)
  await expect('Nereye kaydettin?',/Ekran\.png$/,'none')
  await expect("Not Defteri'ne merhaba dünya yaz",/penceresine “merhaba dünya” yazdım/)
  await expect('Saat kaç?',/^Saat \d\d[.:]\d\d/)
  assert.equal(calls.filter(([op])=>op==='external').length,2)

  // Deleting: everyday words, full folders, any file type, and back again
  if(canDelete){
    fresh()
    await expect('Masaüstünde Deneme adında bir klasör oluştur',/oluşturdum/)
    await expect('Masaüstüne bos bir dosya ac',/oluşturdum/)
    const made=chat.turns.at(-1).meta.actions[0].item.path
    await expect('masaustunde olusturdugun dosyayi sil',/sildim\. Geri Dönüşüm Kutusu’nda/)
    assert.equal(existsSync(here('Desktop',made)),false)
    await expect('sildigini geri getir',/geri getirdim/)
    assert.ok(existsSync(here('Desktop',made)))
    // A new chat still knows what was made a moment ago.
    fresh()
    await expect('olusturdugun klasoru sil',/“Deneme” klasörünü sildim/)
    assert.equal(existsSync(here('Desktop','Deneme')),false)
    mkdirSync(here('Desktop','Dolu Klasör'));writeFileSync(here('Desktop','Dolu Klasör','a.zip'),'x');writeFileSync(here('Downloads','kurulum.exe'),'x')
    fresh()
    await expect("masaustundeki dolu klasor'u sil",/“Dolu Klasör” klasörünü içindeki 1 öğeyle birlikte sildim/)
    await expect('geri al',/“Dolu Klasör” klasörünü geri getirdim/)
    assert.ok(existsSync(here('Desktop','Dolu Klasör','a.zip')))
    await expect('indirilenlerdeki kurulum.exe dosyasını sil',/sildim/)
    // One similar name is offered, not taken.
    const close=await expect('dolu dosyasını sil',/bulamadım/,'fail')
    assert.equal(close.meta.offer,undefined)
    writeFileSync(here('Documents','Bitirme Raporu.docx'),'x')
    const near=await expect('bitirme dosyasını sil',/benzeyen bir tane var\. “Belgeler\/Bitirme Raporu\.docx” dosyasını sileyim mi\?/,null)
    assert.equal(near.meta.offer.length,1)
    await expect('hayır',/yapmadım/,'none')
    await expect('bitirme dosyasını sil',/sileyim mi/,null)
    await expect('evet',/“Bitirme Raporu\.docx” dosyasını sildim/)
    assert.equal(existsSync(here('Documents','Bitirme Raporu.docx')),false)
  }
  // What no rule reads goes to the planner, with what happened before
  fresh();calls.splice(0);planned.splice(0)
  plans['hesap makinesi lazım']={kind:'act',steps:[{op:'openApp',app:'Not Defteri'}]}
  await expect('hesap makinesi lazım',/Not Defteri'ni açtım/)
  plans['youtubedan lofi ac']={kind:'act',steps:[{op:'webLink',app:'youtube',label:'lofi'}]}
  await expect('youtubedan lofi ac',/YouTube üzerinde “lofi” aramasını açtım/)
  assert.equal(calls.at(-1)[1],'https://www.youtube.com/results?search_query=lofi')
  plans['masaüstüne spor programı yazıp kaydet']={kind:'act',steps:[{op:'createText',path:'Spor.txt',place:'desktop',content:'',write:'spor programı'}]}
  await expect('masaüstüne spor programı yazıp kaydet',/“Spor\.txt” dosyasını yazıp kaydettim/)
  assert.equal(readFileSync(here('Desktop','Spor.txt'),'utf8'),'1. Koşu\n2. Şınav')
  plans['müzik açsana biraz']={kind:'offer',steps:[{op:'openApp',app:'Spotify'}]}
  await expect('müzik açsana biraz',/^Spotify'ı açayım mı\?$/,'none')
  await expect('olur',/Spotify'ı açtım/)
  plans['onu taşı']={kind:'ask',question:'Nereye taşıyayım?'}
  plans['onu taşı → belgelere']={kind:'act',steps:[{op:'moveDocument',path:'Spor.txt',place:'desktop',to:'Spor.txt',toPlace:'documents'}]}
  await expect('onu taşı',/Nereye/,'none')
  assert.deepEqual(planned.at(-1).recent.at(-1),{did:'created',path:'Spor.txt',place:'desktop',folder:false})
  await expect('belgelere',/“Spor\.txt” dosyasını “Belgeler” klasörüne taşıdım/)
  await expect('çöp kutusunu boşalt',/boşaltayım mı\? İçindekiler kalıcı/,'none')
  assert.ok(!calls.some(([op])=>op==='emptyBin'))
  await expect('evet',/boşalttım/)
  await expect('bilgisayarı kapat',/20 saniye içinde kapanacak/)
  await expect('vazgeç',/İptal ettim/)
  assert.deepEqual(calls.filter(([op])=>op==='power').map(c=>c[1]),['shutdown','cancel'])

  // Honest answers for everything that cannot run
  asked.splice(0);calls.splice(0)
  for(const [text,pattern] of [["Yarın saat 9'da Chrome'u aç",/şimdi çalıştırmadım/],
    ['tüm uygulamaları kapat',/hiçbir işlem yapmadım/],['Chrome ayarlarını aç',/hiçbir işlem yapmadım/],['Dosyayı kaydet',/hiçbir işlem yapmadım/],
    ["Word'e iş başvurusu için bir dilekçe yaz",/tırnak içinde/]])await expect(text,pattern,null)
  assert.deepEqual(asked,[])
  assert.equal(calls.filter(([op])=>op==='openApp').length,0)
  await expect('Selam nasılsın',/^Model$/,null)
  await expect('Bu konuyu aç',/^Model$/,null)
  assert.equal(asked.length,2)
  assert.equal(dialogs.length,0,'direct mode opened a dialog')

  // A private chat leaves no record
  const count=(await rpc({op:'history'})).length
  fresh()
  const hidden=await expect('Masaüstüne Gizli adında bir klasör oluştur',/oluşturdum/,'ok',{secret:true})
  assert.equal(hidden.meta.unsaved,true)
  assert.equal((await rpc({op:'history'})).length,count)

  // With confirmations on, a refusal stops everything after it
  await rpc({op:'setPermission',tool:'confirm',mode:'critical'})
  assert.equal(await needsReview(),true)
  fresh();calls.splice(0)
  const pending=say("Masaüstünde Onay adında bir klasör oluştur ve Spotify'ı aç")
  for(let i=0;i<100&&!dialogs.length;i++)await new Promise(done=>setTimeout(done,20))
  assert.equal(dialogs.length,1)
  dialogs[0].items.find(item=>item.className==='buttons').items[0].onclick()
  const refused=await pending
  assert.deepEqual(refused.meta.actions.map(a=>a.status),['fail','skip'])
  assert.ok(!existsSync(here('Desktop','Onay')))
  assert.deepEqual(calls,[])
  await rpc({op:'setPermission',tool:'confirm',mode:'direct'})
  await rpc({op:'setPermission',tool:'apps',mode:'block'})
  await expect("Spotify'ı aç",/İzin verilmedi/,'fail')
  assert.deepEqual(calls,[])
  console.log('Action checks passed')
}finally{
  child.stdin.end()
  if(child.exitCode===null)await once(child,'exit')
  rmSync(home,{recursive:true,force:true})
}

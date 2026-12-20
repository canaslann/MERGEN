import {plan,type Step} from './intent'
export type Mode='auto'|'fast'|'thinking'
export type Attachment={vision?:boolean,image?:string,name:string,key:string,size:number,parts?:[number,string][],packed?:string,busy?:boolean,ocr?:number,chart?:boolean,indexed?:boolean,dimensionsOnly?:boolean,partialOcr?:boolean}
export type Section={start:number,end:number,heading:string,page:number,part:number,text:string,context:string}
export type WebMode='off'|'auto'|'always'
export type WebResult={cached?:boolean,day?:string,query?:string,items:{page?:boolean,title:string,url:string,host:string,text:string,date:string}[]}
export type Progress={phase:'web'|'pages'|'index'|'scan'|'merge'|'align'|'write',percent:number,file?:number,files?:number,done?:number,total?:number}
export type Match={value:string,text:string,context:string,page:number,part:number,multiple?:boolean}
export type Comparison={semantic:boolean,rows:{kind:'same'|'different'|'related'|'single',title:[string,string]|null,cells:(Match|null)[]}[]}
export type Source={name:string,page:number,part:number,text:string,sections?:Section[],reranked?:boolean,mode?:'hybrid'|'sampled'|'keyword'|'summary'|'excerpt'|'analysis'}
export type Metrics = {createdFile?:{path:string,desktop:boolean,root?:string},windows?:boolean,searchMs?:number,web?:WebResult,model?:string,comparison?:Comparison,cached?:boolean,files?:Attachment[],sources?:Source[],id?:number, source?:number, unsaved?:boolean, tokens:number, ms:number, first:number, context:number, changed?:boolean}
type Action = {action:'private'|'leave'|'new'|'search'|'memory'|'help'}
export type Turn = {question:string,answer:string,meta?:Metrics,files?:Attachment[]}
export type Chat = {id:string,turns:Turn[],title?:string,updated?:string}
export type Failure = 'permission'|'engine'|'busy'|'length'|'network'|'historyError'|'fileQuestion'|'invalidFile'

interface Desktop {
  postMessage(data: unknown):void
  addEventListener(name:'message',listener:(e:MessageEvent)=>void):void
  removeEventListener(name:'message',listener:(e:MessageEvent)=>void):void
}

const host = (window as Window & {chrome?:{webview?:Desktop}}).chrome?.webview
export const desktop = !!host && location.origin === 'https://mergen.local'

// WebView2 uses one ordered pipe. Never let a search consume a chat's stream.
let queue = Promise.resolve()
let generation=0
let interrupt:(()=>void)|undefined
export function stopTools(){
  generation++
  interrupt?.()
  window.dispatchEvent(new Event('mergen-stop'))
  window.speechSynthesis?.cancel()
  return rpc<{paused:boolean}>({op:'setPermission',tool:'paused',mode:'yes'})
}
export async function localTool<T>(op:'microphone'|'clipboard'|'paste',work:(text?:string)=>Promise<T>,capture?:string,readText=false){
  const epoch=generation
  const {ticket,text}=await rpc<{ticket:number,text?:string}>({op,capture,text:readText})
  if(epoch!==generation)throw 'permission'
  try{
    const result=await work(text)
    if(epoch!==generation){
      if(result instanceof MediaStream)result.getTracks().forEach(t=>t.stop())
      throw 'permission'
    }
    if(ticket)void rpc({op:'toolResult',ticket,ok:true}).catch(()=>{})
    return result
  }catch(e){
    if(ticket&&epoch===generation)void rpc({op:'toolResult',ticket,ok:false}).catch(()=>{})
    throw e
  }
}
export function rpc<T>(request:object|string, signal?:AbortSignal, append?:(text:string)=>void,loading?:(device:string)=>void,progress?:(p:Progress)=>void):Promise<T> {
  const epoch=generation
  if(typeof request==='object' && document.querySelector('.app.private'))request={...request,private:true}
  function run() {
    return new Promise<T>((resolve,reject)=>{
      if (epoch!==generation || !desktop || !host || signal?.aborted) return reject('network')
      // Limit each WebView message. Wait for the host before sending the next part.
      const limit=4*1024*1024
      const body=typeof request==='object' && 'op' in request &&
        (request.op==='extract'||request.op==='chat')?JSON.stringify(request):''
      let offset=0
      function post(){
        if(body.length<=limit)return host!.postMessage(request)
        let end=Math.min(offset+limit,body.length)
        if(end<body.length && /[\uD800-\uDBFF]/.test(body[end-1]))end--
        const part=body.slice(offset,end)
        offset=end
        host!.postMessage((end===body.length?'end:':'part:')+part)
      }
      let dismiss:(()=>void)|undefined
      function cleanup(){
        if(interrupt===stop)interrupt=undefined
        dismiss?.()
        host!.removeEventListener('message',receive)
        signal?.removeEventListener('abort',stop)
      }
      function stop(){
        cleanup()
        host!.postMessage(null)
        reject('network')
      }
      function receive({data}:MessageEvent){
        if(data.more && offset<body.length){post();return}
        if(data.done && data.result?.challenge){
          const {tool,detail,action}=data.result.challenge
          const tr=document.documentElement.lang==='tr'
          const dialog=document.createElement('dialog')
          dialog.className='panel'
          const heading=document.createElement('h2')
          heading.textContent=(tr?'İzin verilsin mi? ':'Allow access? ')+toolName(tool,tr)
          const description=document.createElement('p')
          description.style.cssText='overflow-wrap:anywhere;white-space:pre-wrap;max-height:45vh;overflow:auto'
          description.textContent=actionName(action,tr)+(detail?' · '+detail:'')
          const buttons=document.createElement('div')
          buttons.className='buttons'
          const timer=setTimeout(()=>finish(false),120000)
          dismiss=()=>{clearTimeout(timer);dialog.remove();dismiss=undefined}
          function finish(approve:boolean){
            if(!dismiss)return
            dismiss()
            host!.postMessage({op:'decision',approve})
          }
          for(const approve of [false,true]){
            const b=document.createElement('button')
            b.textContent=approve?(tr?'Bir kez izin ver':'Allow once'):(tr?'Reddet':'Deny')
            b.onclick=()=>finish(approve)
            buttons.append(b)
          }
          dialog.oncancel=()=>finish(false)
          const emergency=document.createElement('button')
          emergency.textContent=tr?'Tüm araçları durdur':'Stop all tools'
          emergency.onclick=()=>window.dispatchEvent(new Event('mergen-emergency'))
          dialog.append(heading,description,buttons,emergency)
          document.body.append(dialog)
          dialog.showModal()
          return
        }
        if (data.done || data.error) {
          cleanup()
          if(data.error) reject(data.error)
          else resolve(data.result)
        } else if(data.progress) progress?.(data.progress)
        else if(data.loading) loading?.(data.loading)
        else if(typeof data.text==='string')append?.(data.text)
      }
      if(typeof request==='object')interrupt=stop
      host.addEventListener('message',receive)
      signal?.addEventListener('abort',stop)
      post()
    })
  }
  const job=queue.then(run)
  queue=job.then(()=>{},()=>{})
  return job
}

export async function stream(prompt:string,chat:Chat,files:Attachment[],secret:boolean,
  signal:AbortSignal,append:(chunk:string)=>void,loading:(device:string)=>void,analysis:boolean,compare:boolean,progress:(p:Progress)=>void,options:{web:WebMode,lang:string,mode:Mode,detail:boolean,project?:string,regenerate:boolean}):Promise<Metrics|Action|undefined> {
  if(desktop&&!files.length){
    const previousFile=chat.turns.at(-1)?.meta?.createdFile
    if(/^(?:(?:az önce |şimdi )?(?:oluşturduğun |açtığın |bu |o )?(?:boş )?dosyayı|onu|bunu) (?:sil|geri dönüşüm kutusuna (?:gönder|taşı|at))[.!]?$/iu.test(prompt)
      ||/^delete (?:it|the file you just created|that file)[.!]?$/i.test(prompt)){
      if(!previousFile||options.regenerate){
        append(options.lang==='tr'?'Hangi dosyayı kastettiğini doğrulayamadım. Dosya adını uzantısıyla yazar mısın?':'Please specify the exact file name and extension.')
        return {windows:true,unsaved:true,tokens:0,context:0,first:0,ms:0}
      }
      return windowsTurn([{op:'recycleDocument',path:previousFile.path,desktop:previousFile.desktop}],prompt,chat,secret,signal,append,options.lang==='tr',false,previousFile.root)
    }
    const actions=plan(prompt)
    if(actions)return windowsTurn(actions,prompt,chat,secret,signal,append,options.lang==='tr',options.regenerate)
  }
  const turns=chat.turns.filter(t=>!t.meta?.unsaved&&!t.meta?.files).slice(-12)
  const last=chat.turns.at(-1)
  const previous=last?.meta?.files?.some(f=>files.some(file=>file.key===f.key))&&!last.meta.unsaved?last.question:''
  if (desktop) return rpc<Metrics|Action>({op:'chat',...options,prompt,files,previous,private:secret,analysis,compare,
    id:chat.id.startsWith('db:')?Number(chat.id.slice(3)):null,turns:secret?turns:[]},signal,append,loading,progress)
  const response = await fetch('/chat', {
    method: 'POST', headers: {'Content-Type':'application/json'}, signal,
    body: JSON.stringify({prompt,turns})
  })
  if (response.status === 409) throw 'busy'
  if (response.status === 413) throw 'length'
  if (!response.ok || !response.body) throw 'network'
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let tail = ''
  while (true) {
    const {done, value} = await reader.read()
    if (done) throw 'network'
    const lines = (tail + value).split('\n')
    tail = lines.pop()!
    for (const line of lines) {
      const event = JSON.parse(line)
      if (event.done) return
      if (event.error) throw event.error
      append(event.text)
    }
  }
}

export function toolName(tool:string,tr:boolean){
  const names:Record<string,string[]>={web:['Web','Web'],files:['Dosyalar','Files'],microphone:['Mikrofon','Microphone'],clipboard:['Pano','Clipboard'],apps:['Uygulamalar','Apps'],terminal:['Terminal','Terminal']}
  return names[tool]?.[tr?0:1]||tool
}
export function actionName(action:string,tr:boolean){
  const names:Record<string,string[]>={
    openApp:['Uygulamayı aç','Open app'],closeApp:['Pencereye kapatma isteği gönder','Request window close'],
    editText:['Dosya içeriğini değiştir','Replace file content'],recycleDocument:['Geri Dönüşüm Kutusu’na taşı','Move to Recycle Bin'],
    terminalInfo:['Sistem bilgisini oku','Read system information'],
    listFolder:['Klasörü listele','List folder'],readText:['Metin önizle','Preview text'],createFolder:['Klasör oluştur','Create folder'],
    createText:['Metin dosyası oluştur','Create text file'],moveDocument:['Dosya taşı','Move file'],copyDocument:['Dosya kopyala','Copy file'],
    webLink:['Tarayıcıda aç','Open in browser'],paste:['Yapıştır','Paste'],attachment:['Eki oku','Read attachment'],extractPath:['Dosyayı aç','Open file'],dictate:['Dikte','Dictate'],chat:['Soru işle','Process question'],files:['Dizini listele','List index'],addFile:['Dizine ekle','Index file'],dropFile:['Dizinden kaldır','Remove from index'],extract:['Eki incele','Read attachment'],reuseFile:['Eki aç','Open attachment'],searchFile:['Belge ara','Search documents'],askFile:['Belgeye sor','Query documents'],microphone:['Mikrofonu aç','Open microphone'],clipboard:['Panoya yaz','Write to clipboard']}
  return names[action]?.[tr?0:1]||action
}
export async function copyText(text:string){
  try{
    const write=()=>navigator.clipboard.writeText(text)
    await (desktop?localTool('clipboard',write):write())
    return true
  }catch{
    window.alert(document.documentElement.lang==='tr'?'Panoya yazılamadı. İzinleri kontrol et.':'Cannot copy. Check permissions.')
    return false
  }
}

type WinReply={created?:string,ticket?:number,status?:string,content?:string,entries?:{name:string,folder:boolean}[],output?:string,ok?:boolean}
async function windowsTurn(steps:Step[],prompt:string,chat:Chat,secret:boolean,signal:AbortSignal,
  append:(part:string)=>void,tr:boolean,regenerate:boolean,expectedRoot?:string):Promise<Metrics>{
  const t=(a:string,b:string)=>tr?a:b
  const lines:string[]=[]
  const local:Metrics={windows:true,tokens:0,ms:0,first:0,context:0,unsaved:true}
  const epoch=generation
  const check=()=>{if(signal.aborted||generation!==epoch)throw 'permission'}
  if(regenerate||!steps.length){
    append(regenerate?t('Tekrar çalıştırmak için isteği yeni mesaj olarak gönder.','Send a new message to repeat the action.'):
      t('İsteğin tamamını anlayamadım. Hiçbir işlem yapmadım. Uygulama veya dosya adını ve yapılacak işlemi ayrı bir cümlede belirtir misin?',
      'I could not identify every step. Nothing ran. Please specify the app or file and the action in one sentence.'))
    return local
  }
  const sensitive=steps.some(s=>['readText','editText','listFolder','terminalInfo'].includes(s.op))
  let scope:string|undefined
  for(const step of steps){
    const {op,app,command,desktop,path}=step
    const target=app||command||((desktop?t('Masaüstü/','Desktop/'):'')+(path||''))||t('Seçili klasör','Selected folder')
    const label=actionName(op,tr)+' · '+target+(step.to?' → '+step.to:'')
    try{
      check()
      if(path!==undefined&&!desktop&&scope===undefined){
        scope=(await rpc<{root:string}>({op:'permissions'},signal)).root
        if(!scope||(expectedRoot!==undefined&&expectedRoot!==scope))throw 'folder'
      }
      const request={...step,root:desktop?undefined:scope,tr,private:secret}
      let data:WinReply
      if(op==='editText'){
        const before=(await rpc<{content:string}>({op:'readText',root:request.root,path,desktop,private:secret},signal)).content
        check()
        const content=step.append?before+step.content:step.content
        data=await rpc<WinReply>({...request,before,content},signal)
      }else data=await rpc<WinReply>(request,signal)
      check()
      if(app){
        const ok=data.status==='started'||data.status==='exited'||data.status==='closed'||data.status==='background'||data.status==='simulated'
        if(data.ticket)await rpc({op:'toolResult',ticket:data.ticket,ok},signal).catch(()=>{})
        if(!ok)throw data.status||'operation'
        lines.push(data.status==='simulated'?label+' · TEST':op==='openApp'?
          t(app+' için başlatma isteği gönderdim.','Sent a launch request for '+app+'.'):
          data.status==='exited'?t('Epic Games Launcher kapandı.','Epic Games Launcher exited.'):
          data.status==='background'?
          t(app+' penceresi kapandı. Uygulama hâlâ çalışıyor.',app+' window closed. The app is still running.'):
          t(app+' penceresi kapandı.',app+' window closed.'))
      }else if(data.entries){
        lines.push(target+'\n'+(data.entries.slice(0,100).map(e=>e.name+(e.folder?'/':'')).join('\n')||t('Klasör boş.','Empty folder.'))+
          (data.entries.length>100?t('\nİlk 100 sonuç gösteriliyor.','\nShowing the first 100 entries.'):''))
      }else if(data.content!==undefined){
        lines.push(target+'\n'+(data.content.slice(0,8000)||t('Dosya boş.','Empty file.'))+(data.content.length>8000?'…':''))
      }else if(data.output!==undefined)lines.push(command+' · '+data.output)
      else if(data.created){
        if(op==='createText'&&steps.length===1)local.createdFile={path:data.created,desktop:!!desktop,root:request.root}
        const location=(desktop?t('Masaüstü/','Desktop/'):'')+data.created
        lines.push(location+t(op==='createFolder'?' klasörünü oluşturdum.':' dosyasını oluşturdum.',op==='createFolder'?' · Folder created.':' · File created.'))
      }
      else if(data.ok)lines.push(label+' · '+t('Tamamlandı','Completed'))
      else throw 'operation'
    }catch(e){
      const issues:Record<string,string>={
        permission:t('İzin verilmedi veya işlem durduruldu.','Access denied or stopped.'),
        folder:t('Konum izinli değil. Ayarlar → Araçlar ve Yetkiler bölümünde klasörü kontrol et.','Check the allowed folder in Settings → Tools and permissions.'),
        duplicate:t('Aynı ad zaten var. Üzerine yazmadım.','The name already exists. Nothing overwritten.'),
        changed:t('Dosya değişti. Güncel içeriği kontrol et.','The file changed. Review the latest version.'),
        ambiguous:t('Birden fazla uygulama eşleşti. Yanlış programı açmamak için durdum.','Several apps matched. Nothing opened.'),
        declined:t('Zorla kapatma iptal edildi. Epic Games Launcher arka planda çalışıyor.','Force quit canceled. Epic Games Launcher is still running.'),
        stillOpen:t('Pencere hâlâ açık. Uygulamada bir kaydetme veya çıkış uyarısı olabilir.','The window is still open. Check for a save or exit prompt.'),
        noWindow:t('Uygulama çalışıyor ancak kapatılabilecek bir penceresi yok.','The app is running without a window to close.'),
        accessDenied:t('Windows bu pencereyi kapatmama izin vermedi.','Windows denied access to this window.'),
        missing:op==='openApp'?t('Windows’ta bu uygulamayı bulamadım.','I could not find this app in Windows.'):t('Eşleşen açık pencere bulamadım.','No matching open window.'),
        canceled:t('Seçim iptal edildi.','Selection canceled.'),
        invalidFile:t('Dosya türü veya kodlama uygun değil.','Unsupported file type or encoding.'),
        length:t('Boyut sınırı aşıldı.','Size limit exceeded.')
      }
      lines.push(label+' · '+(issues[String(e)]||t('İşlemi doğrulayamadım.','Could not verify completion.')))
      if(step!==steps.at(-1))lines.push(t('Sonraki adımları çalıştırmadım.','Remaining steps skipped.'))
      break
    }
  }
  const answer=lines.join('\n\n')
  append(answer)
  if(secret||sensitive||epoch!==generation||signal.aborted)return local
  try{
    const saved=await rpc<Metrics>({op:'actionTurn',prompt,answer,id:chat.id.startsWith('db:')?Number(chat.id.slice(3)):null},signal)
    return {...saved,createdFile:local.createdFile}
  }catch{return local}
}

export type Mode='auto'|'fast'|'thinking'
export type Attachment={vision?:boolean,image?:string,name:string,key:string,size:number,parts?:[number,string][],packed?:string,busy?:boolean,ocr?:number,chart?:boolean,indexed?:boolean,dimensionsOnly?:boolean,partialOcr?:boolean}
export type Section={start:number,end:number,heading:string,page:number,part:number,text:string,context:string}
export type WebMode='off'|'auto'|'always'
export type WebResult={cached?:boolean,day?:string,query?:string,items:{page?:boolean,title:string,url:string,host:string,text:string,date:string}[]}
export type Progress={phase:'web'|'pages'|'index'|'scan'|'merge'|'align'|'write',percent:number,file?:number,files?:number,done?:number,total?:number}
export type Match={value:string,text:string,context:string,page:number,part:number,multiple?:boolean}
export type Comparison={semantic:boolean,rows:{kind:'same'|'different'|'related'|'single',title:[string,string]|null,cells:(Match|null)[]}[]}
export type Source={name:string,page:number,part:number,text:string,sections?:Section[],reranked?:boolean,mode?:'hybrid'|'sampled'|'keyword'|'summary'|'excerpt'|'analysis'}
export type Metrics = {searchMs?:number,web?:WebResult,model?:string,comparison?:Comparison,cached?:boolean,files?:Attachment[],sources?:Source[],id?:number, source?:number, unsaved?:boolean, tokens:number, ms:number, first:number, context:number, changed?:boolean}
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
          description.style.overflowWrap='anywhere'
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
  const names:Record<string,string[]>={webLink:['Tarayıcıda aç','Open in browser'],paste:['Yapıştır','Paste'],attachment:['Eki oku','Read attachment'],extractPath:['Dosyayı aç','Open file'],dictate:['Dikte','Dictate'],chat:['Soru işle','Process question'],files:['Dizini listele','List index'],addFile:['Dizine ekle','Index file'],dropFile:['Dizinden kaldır','Remove from index'],extract:['Eki incele','Read attachment'],reuseFile:['Eki aç','Open attachment'],searchFile:['Belge ara','Search documents'],askFile:['Belgeye sor','Query documents'],microphone:['Mikrofonu aç','Open microphone'],clipboard:['Panoya yaz','Write to clipboard']}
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

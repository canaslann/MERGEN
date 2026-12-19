export type Attachment={name:string,key:string,size:number,parts?:[number,string][],packed?:string,busy?:boolean}
export type Source={name:string,page:number,part:number,text:string,reranked?:boolean,mode?:'hybrid'|'sampled'|'keyword'|'summary'|'excerpt'}
export type Metrics = {files?:Attachment[],sources?:Source[],id?:number, source?:number, unsaved?:boolean, tokens:number, ms:number, first:number, context:number, changed?:boolean}
type Action = {action:'private'|'leave'|'new'|'search'|'memory'|'help'}
export type Turn = {question:string,answer:string,meta?:Metrics,files?:Attachment[]}
export type Chat = {id:string,turns:Turn[],title?:string,updated?:string}
export type Failure = 'engine'|'busy'|'length'|'network'|'historyError'|'fileQuestion'|'invalidFile'

interface Desktop {
  postMessage(data: unknown):void
  addEventListener(name:'message',listener:(e:MessageEvent)=>void):void
  removeEventListener(name:'message',listener:(e:MessageEvent)=>void):void
}

const host = (window as Window & {chrome?:{webview?:Desktop}}).chrome?.webview
export const desktop = !!host && location.origin === 'https://mergen.local'

// WebView2 uses one ordered pipe. Never let a search consume a chat's stream.
let queue = Promise.resolve()
export function rpc<T>(request:object|string, signal?:AbortSignal, append?:(text:string)=>void,loading?:(device:string)=>void):Promise<T> {
  function run() {
    return new Promise<T>((resolve,reject)=>{
      if (!desktop || !host || signal?.aborted) return reject('network')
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
      function cleanup(){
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
        if (data.done || data.error) {
          cleanup()
          if(data.error) reject(data.error)
          else resolve(data.result)
        } else if(data.loading) loading?.(data.loading)
        else if(typeof data.text==='string')append?.(data.text)
      }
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
  signal:AbortSignal,append:(chunk:string)=>void,loading:(device:string)=>void):Promise<Metrics|Action|undefined> {
  const turns=chat.turns.filter(t=>!t.meta?.unsaved&&!t.meta?.files).slice(-12)
  const last=chat.turns.at(-1)
  const previous=last?.meta?.files?.some(f=>files.some(file=>file.key===f.key))&&!last.meta.unsaved?last.question:''
  if (desktop) return rpc<Metrics|Action>({op:'chat',prompt,files,previous,private:secret,
    id:chat.id.startsWith('db:')?Number(chat.id.slice(3)):null,turns:secret?turns:[]},signal,append,loading)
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

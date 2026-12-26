import {read,mayAct,looksLikeAction,type Context,type Item,type Step} from './intent.ts'
import {siteOf,searchUrl,songSearch,webUrl} from './sites.ts'
import {told,failed,hint,asked,targetOf,placeName,placeOf,quoted,type ActionResult,type Reply} from './actions.ts'
import {abilities,asksAbilities,type State} from './abilities.ts'
import {readReminder,timeName} from './reminders.ts'
import {keyName} from './shortcut.ts'
import {clock,isQuiet,quietHours} from './quiet.ts'
export type {ActionResult} from './actions.ts'
export type Attachment={vision?:boolean,image?:string,name:string,key:string,size:number,parts?:[number,string][],packed?:string,busy?:boolean,ocr?:number,chart?:boolean,indexed?:boolean,dimensionsOnly?:boolean,partialOcr?:boolean}
export type Section={start:number,end:number,heading:string,page:number,part:number,text:string,context:string}
export type WebMode='off'|'auto'|'always'
export type WebResult={official?:string,fresh?:boolean,cached?:boolean,day?:string,query?:string,items:{page?:boolean,title:string,url:string,host:string,text:string,date:string}[]}
export type Progress={phase:'web'|'pages'|'index'|'scan'|'merge'|'align'|'write'|'act',percent:number,actions?:ActionResult[],step?:{op:string,target:string},file?:number,files?:number,done?:number,total?:number}
export type Match={value:string,text:string,context:string,page:number,part:number,multiple?:boolean}
export type Comparison={semantic:boolean,rows:{kind:'same'|'different'|'related'|'single',title:[string,string]|null,cells:(Match|null)[]}[]}
export type Source={name:string,page:number,part:number,text:string,sections?:Section[],reranked?:boolean,mode?:'hybrid'|'sampled'|'keyword'|'summary'|'excerpt'|'analysis'}
export type Metrics = {webMissed?:boolean,saveDelayed?:boolean,memory?:'save'|'forget'|'list',windows?:boolean,actions?:ActionResult[],undone?:boolean,offer?:Step[],question?:string,reminder?:string,searchMs?:number,web?:WebResult,model?:string,comparison?:Comparison,cached?:boolean,files?:Attachment[],sources?:Source[],id?:number, source?:number, unsaved?:boolean, tokens:number, ms:number, first:number, context:number, changed?:boolean}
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

/** Windows shows this only while nobody is looking at MERGEN. The text may appear
 * on a locked screen, so it says what happened and never what was asked. A
 * question expires, so it is not kept for the end of the quiet hours. */
export function announce(text:string,question=false){
  if(desktop&&!document.querySelector('.app.private'))host!.postMessage((question?'question:':'notice:')+text)
}

// WebView2 uses one ordered pipe. Never let a search consume a chat's stream.
let queue = Promise.resolve()
// Speech has its own worker and pipe. MERGEN can talk and listen while the
// model is still writing, and a cancelled answer never closes the microphone.
let speechQueue = Promise.resolve()
const speechOps=new Set(['microphone','hear','dictate','speak','voiceEnd'])
export type Heard={speech?:boolean,partial?:string,interrupt?:boolean,maybe?:boolean,noise?:boolean,final?:{text:string,language:'tr'|'en'}}
let generation=0
let requests=0
let interrupt:(()=>void)|undefined
// The last known answer to "may changes run without a question?".
let confirms='direct'
export const directMode=()=>confirms!=='critical'
export async function needsReview(){
  await rpc<{confirm?:string}>({op:'permissions'}).catch(()=>{})
  return !directMode()
}
export function stopTools(){
  generation++
  interrupt?.()
  window.dispatchEvent(new Event('mergen-stop'))
  window.speechSynthesis?.cancel()
  return rpc<{paused:boolean}>({op:'setPermission',tool:'paused',mode:'yes'})
}
export async function localTool<T>(op:'microphone'|'clipboard'|'paste',work:(text?:string)=>Promise<T>,capture?:string,readText=false,live=false){
  const epoch=generation
  const {ticket,text}=await rpc<{ticket:number,text?:string}>({op,capture,text:readText,live})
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
  const speech=typeof request==='object'&&'op' in request&&speechOps.has(String(request.op))
  // Answers repeat this number. The one to a cancelled request may still be on
  // its way when the next request starts. The number has to come first.
  const rid=typeof request==='object'&&!speech?++requests:undefined
  if(rid)request={rid,...request as object}
  const say=(data:object)=>host!.postMessage(speech?'speech:'+JSON.stringify(data):rid?{rid,...data}:data)
  // A speech request cannot be taken back. Forget its reply and keep the pipe in order.
  let settled=Promise.resolve()
  function run() {
    return new Promise<T>((resolve,reject)=>{
      if (epoch!==generation || !desktop || !host || signal?.aborted) return reject('network')
      // Limit each WebView message. Wait for the host before sending the next part.
      const limit=4*1024*1024
      const body=typeof request==='object' && 'op' in request &&
        (request.op==='extract'||request.op==='chat')?JSON.stringify(request):''
      let offset=0
      function post(){
        if(body.length<=limit)return host!.postMessage(typeof request==='object'&&speech?'speech:'+JSON.stringify(request):request)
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
      let over=()=>{}
      if(speech)settled=new Promise<void>(done=>{over=done})
      function stop(){
        if(speech){
          if(dismiss){dismiss();say({op:'decision',approve:false})}
          signal?.removeEventListener('abort',stop)
          reject('network')
          return
        }
        cleanup()
        host!.postMessage(null)
        reject('network')
      }
      function receive({data}:MessageEvent){
        if(data.lane==='tasks'||(data.lane==='speech')!==speech)return
        if(!speech&&data.rid!=null&&data.rid!==rid)return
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
          const kinds:Record<string,string[]>={click:['Tıkla','Click'],point:['İmleci taşı','Point'],clickPoint:['Noktaya tıkla','Click point'],fill:['Alanı değiştir','Replace field'],focus:['Öne getir','Focus'],enter:['Enter’a bas','Press Enter'],up:['Yukarı kaydır','Scroll up'],down:['Aşağı kaydır','Scroll down']}
          announce((tr?'Onayını bekliyorum: ':'Waiting for your approval: ')+actionName(action,tr),true)
          const summary=action==='screenAct'?String(detail).replace(/\n(\w+)  /,(_,kind)=>'\n'+(kinds[kind]?.[tr?0:1]||kind)+' · '):detail
          description.textContent=actionName(action,tr)+(summary?' · '+summary:'')
          const buttons=document.createElement('div')
          buttons.className='buttons'
          const timer=setTimeout(()=>finish(false),120000)
          dismiss=()=>{clearTimeout(timer);dialog.remove();dismiss=undefined}
          function finish(approve:boolean){
            if(!dismiss)return
            dismiss()
            say({op:'decision',approve})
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
          cleanup();over()
          if(typeof data.result?.confirm==='string')confirms=data.result.confirm
          if(data.error) reject(data.error)
          else resolve(data.result)
        } else if(data.progress) progress?.(data.progress)
        else if(data.loading) loading?.(data.loading)
        else if(typeof data.text==='string')append?.(data.text)
      }
      if(typeof request==='object'&&!speech)interrupt=stop
      host.addEventListener('message',receive)
      signal?.addEventListener('abort',stop)
      post()
    })
  }
  if(speech){
    const job=speechQueue.then(run)
    speechQueue=job.then(()=>{},()=>{}).then(()=>settled)
    return job
  }
  const job=queue.then(run)
  queue=job.then(()=>{},()=>{})
  return job
}
// Reminders have their own small worker. Replies carry the number of their
// request, and due reminders arrive without one.
export type TaskList={tasks:unknown[],due:{id:number,task:string,due:number,result:string|null}[],skipped?:number}
let taskCount=0
export function taskRpc(request:object):Promise<TaskList>{
  return new Promise((resolve,reject)=>{
    if(!desktop||!host)return reject('network')
    const rid=++taskCount
    const timer=setTimeout(()=>finish(()=>reject('network')),15000)
    function finish(settle:()=>void){clearTimeout(timer);host!.removeEventListener('message',receive);settle()}
    function receive({data}:MessageEvent){
      if(data.lane!=='tasks'||data.event)return
      // An error without a number means the worker itself is gone.
      if(data.rid===rid||data.error&&data.rid==null)finish(()=>data.error?reject(data.error):resolve(data.result))
    }
    host.addEventListener('message',receive)
    host.postMessage('tasks:'+JSON.stringify({...request,rid}))
  })
}
// Reminders from a sentence have nothing to run. One-time ones go away once read.
export const onlyNote=(id:string)=>/^(?:once|every)-/.test(id)
export const oneTime=(id:string)=>id.startsWith('once-')
async function remind(reading:NonNullable<ReturnType<typeof readReminder>>,prompt:string,secret:boolean,tr:boolean,
  local:(answer:string,more?:Partial<Metrics>)=>Metrics):Promise<Metrics>{
  const t=(a:string,b:string)=>tr?a:b
  if('problem' in reading)return local({
    when:t('Ne zaman hatırlatayım? Örneğin “10 dakika sonra” veya “yarın 9’da” yaz.','When should I remind you? For example “in 10 minutes” or “tomorrow at 9”.'),
    past:t('Bu zaman geçmişte kaldı. İleri bir saat yaz.','That time has passed. Give me a later one.'),
    event:t('Bunu takip edemem, yalnızca belirli bir saatte hatırlatabilirim. Hangi saatte hatırlatayım?','I cannot watch for that. I can only remind you at a set time. When should that be?'),
    repeat:t('Şimdilik yalnızca tek seferlik veya her gün aynı saatte hatırlatabilirim. Hatırlatma kurmadım.','For now I can only remind you once or daily at the same time. I did not set a reminder.')
  }[reading.problem],reading.problem==='repeat'?undefined:{reminder:reading.rest===undefined?prompt:(tr?'hatırlat':'remind me')+(reading.rest?(tr?': ':' to ')+reading.rest:'')})
  if(secret)return local(t('Gizli sohbette hiçbir şey kaydetmem, hatırlatma da kurmadım. Normal bir sohbette yazarsan kurarım.','I save nothing in a private chat, so I did not set a reminder. Ask me in a normal chat.'))
  try{
    if('list' in reading){
      const {tasks}=await taskRpc({op:'list'})
      const rows=(tasks as {title:string,due?:number,daily?:boolean}[]).filter(r=>r.due).sort((a,b)=>a.due!-b.due!)
      if(!rows.length)return local(t('Kurulu hatırlatman yok.','You have no reminders.'))
      return local(rows.map(r=>'- '+timeName(r.due!,tr)+(r.daily?t(' (her gün)',' (daily)'):'')+' · '+r.title).join('\n')+'\n\n'+
        t('Kaldırmak için **Görevler** panelini aç.','Open the **Tasks** panel to remove one.'))
    }
    const {title,due,daily}=reading.reminder,at=timeName(due,tr)
    let list:TaskList|undefined
    // Names are unique, and drinking water twice is fine.
    for(let i=1;!list;i++){
      const name=(title.slice(0,120)||t('Hatırlatma','Reminder'))+(i>1?' ('+i+')':'')
      try{list=await taskRpc({op:'add',task:{id:(daily?'every-':'once-')+crypto.randomUUID(),title:name,prompt:title||name,due,daily,auto:false}})}
      catch(e){if(e!=='duplicate'||i>50)throw e}
    }
    window.dispatchEvent(new CustomEvent('mergen-tasks',{detail:list}))
    const day=new Date(due),quiet=quietHours()
    const held=quiet&&isQuiet(day.getHours()*60+day.getMinutes(),quiet)?
      t(' Sessiz saatlerine denk geliyor, Windows bildirimi '+clock(quiet[1])+' olunca gelir.',' That is within your quiet hours, so the Windows notification arrives at '+clock(quiet[1])+'.'):''
    return local((daily?t('Tamam, her gün hatırlatacağım. İlki ','OK, I will remind you every day, first '):t('Tamam, ','OK, I will remind you '))+'**'+at+'**'+
      (daily?'':t(' için hatırlatma kurdum',''))+(title?': '+title:'')+'.'+held)
  }catch(e){
    return local(e==='full'?t('En fazla 50 görev kaydedebilirim. Görevler panelinden birini kaldır.','I can keep 50 tasks. Remove one in the Tasks panel.'):
      t('Hatırlatmayı kuramadım. Zamanlayıcıya ulaşamıyorum.','I could not set the reminder. The scheduler is unavailable.'))
  }
}
export function onTasksDue(listen:(list:TaskList)=>void){
  const receive=({data}:MessageEvent)=>{if(data.lane==='tasks'&&data.event==='due')listen(data.result)}
  host?.addEventListener('message',receive)
  return ()=>host?.removeEventListener('message',receive)
}
// Finish the current answer early but keep what was already said.
export function cutAnswer(){host?.postMessage('cut')}

export async function stream(prompt:string,chat:Chat,files:Attachment[],secret:boolean,
  signal:AbortSignal,append:(chunk:string)=>void,loading:(device:string)=>void,analysis:boolean,compare:boolean,progress:(p:Progress)=>void,options:{steps?:Step[],spoken?:boolean,web:WebMode,lang:string,detail:boolean,project?:string,regenerate:boolean}):Promise<Metrics|Action|undefined> {
  // Resolve terse earthquake follow-ups locally. Only the public province is
  // carried over, never arbitrary text, documents or a private chat.
  if(desktop&&!files.length){
    const previous=secret?undefined:chat.turns.at(-1)
    const plain=prompt.toLocaleLowerCase('tr').trim()
    const follow=/^(?:(?:peki|bir|bi|bugün|bugun|şimdi|simdi|dün|dun|orada|birşey|birsey|bir şey|bir sey|şey|sey|olmuş|olmus|oldu|mu|ne|var|mı|mi|hasar|büyüklüğü|kaç|kac|saat|kaçta|nerede|araştır|arastir|kontrol et|tekrar|bak|lütfen|webde|internetten|bakar mısın)[\s,?.!]*)+$/u
    if(previous?.meta?.web?.official==='AFAD'&&plain.length<100&&follow.test(plain)){
      const place=previous.answer.match(/^\d\d\.\d\d\.\d{4} · ([\p{L}]+)/u)?.[1]
      if(place)prompt=place+' deprem '+(!/\b(?:dün|dun)\b/u.test(plain)?'bugün ':'')+prompt
    }
    // "Hangi şehrin?" -> "Malatya", and "Peki yarın?" after a forecast.
    if(previous?.meta?.web?.official==='Weather'&&options.web!=='off'){
      const words=plain.replace(/[?.!,]/g,'').trim()
      const place=previous.meta.web.items.length?previous.answer.split('\n')[0].split(',')[0]:''
      const day=/^(?:peki |ya |and |what about )*(?:bugün|yarın|hafta sonu|bu hafta|today|tomorrow|this week|the weekend)$/u.test(words)
      if(place&&day)prompt=place+' '+words.replace(/^(?:(?:peki|ya|and|what about) )+/u,'')+(options.lang==='tr'?' hava durumu':' weather')
      else if(!previous.meta.web.items.length&&/^[\p{L}'’ ]{2,30}$/u.test(words)&&words.split(' ').length<3)
        prompt=words+(options.lang==='tr'?' hava durumu':' weather')
    }
    if((secret||options.web==='off')&&/(?:deprem|sarsıntı|earthquake)/iu.test(prompt)&&/(?:bug[uü]n|d[uü]n|son |olmu[şs]|now|today|yesterday|latest|oldu)/iu.test(prompt)){
      append(secret?(options.lang==='tr'?'Gizli sohbette web kapalı. Güncel deprem kayıtlarını doğrulayamıyorum.':'Search is off in private chats. I cannot verify recent earthquakes.'):options.lang==='tr'?'Web kapalı. Güncel deprem kayıtlarını doğrulamak için Web’i açıp tekrar sor.':'Web is off. Enable it to check current earthquake reports.')
      return {unsaved:true,tokens:0,context:0,ms:0,first:0}
    }
  }
  // "Bunu araştır" has no subject of its own. Search the previous question.
  if(desktop&&!files.length&&!secret&&options.web!=='off'){
    const before=chat.turns.at(-1)?.question
    if(before&&before.length<=300&&/^(?:peki |şimdi )?(?:bunu|şunu|onu|bu konuyu)?\s*(?:bir |bi )?(?:web['’]?[dt]e |internette |internetten )?(?:araştır|ara|kontrol et|doğrula)(?:ır mısın| mısın)?[.!?]*$/iu.test(prompt.trim())
      ||before&&before.length<=300&&/^(?:search|look up|research|check|verify) (?:it|that|this)(?: online| up)?[.!?]*$/i.test(prompt.trim())){
      prompt=before.replace(/[\s.!?]+$/,'')+(options.lang==='tr'?' araştır':' search online')
    }
  }
  const replay=options.steps
  const spoken=options.spoken
  delete options.steps
  delete options.spoken
  const voice=spoken||undefined
  if(desktop&&!files.length){
    const tr=options.lang==='tr'
    const ctx=contextOf(chat.turns,secret)
    const local=(answer:string,more?:Partial<Metrics>):Metrics=>{append(answer);return {windows:true,unsaved:true,tokens:0,context:0,first:0,ms:0,...more}}
    const run=(steps:Step[],undone=false,other?:()=>Promise<Metrics|undefined>)=>windowsTurn(steps,prompt,chat,secret,signal,append,progress,tr,undone,other)
    const back=():Metrics|Promise<Metrics>=>{
      const last=undoable(chat.turns)
      if(!last)return local(tr?'Bu sohbette geri alabileceğim bir işlem yok.':'There is no action in this chat that I can undo.')
      return run(last.actions.filter(a=>a.undo&&a.revert).map(a=>a.revert!).reverse(),true)
    }
    // The local model reads the request together with what is on the disk and
    // what MERGEN did before. Undefined means that this belongs to the chat.
    const think=async(tried?:Step[]):Promise<Metrics|undefined>=>{
      const epoch=generation
      // The answer to "Neyi sileyim?" only makes sense with the request before it.
      const before=chat.turns.at(-1)?.meta?.question
      const full=before&&prompt.length<120?before+' → '+prompt:prompt
      let plan:{kind:string,steps?:Step[],question?:string,reason?:string}
      try{plan=await rpc({op:'actionPlan',prompt:full,recent:recentItems(chat.turns,secret),app:ctx.app,private:secret},signal,undefined,loading)}
      catch(e){if(signal.aborted||epoch!==generation||e==='permission')throw e;return}
      if(signal.aborted||epoch!==generation)throw 'permission'
      const steps=plan.steps?.map(webStep)
      if(tried&&(!steps||JSON.stringify(steps.map(s=>[s.op,s.app,s.path]))===JSON.stringify(tried.map(s=>[s.op,s.app,s.path]))))return
      if(plan.kind==='ask')return local(plan.question!,{question:full})
      if(plan.kind==='fail')return local(hint(plan.reason==='item'?'item':plan.reason,tr),plan.reason==='item'?{question:full}:undefined)
      if(!steps?.length)return
      if(steps.some(s=>s.op==='undo'))return back()
      if(plan.kind==='offer')return local(asked(steps,tr),{offer:steps})
      return run(steps)
    }
    if(replay&&!options.regenerate)return run(replay)
    // "Su içmemi hatırlat" was asked "when?", and this is the answer.
    const open=chat.turns.at(-1)?.meta?.reminder
    const direct=readReminder(prompt)
    const joined=open&&prompt.length<60&&!(direct&&'reminder' in direct)?readReminder(prompt+' '+open):undefined
    const wanted=joined&&'reminder' in joined?joined:direct
    if(wanted&&options.regenerate)return local(tr?'Tekrar kurmak için isteği yeni mesaj olarak gönder.':'Send a new message to set it again.')
    if(wanted)return remind(wanted,prompt,secret,tr,(answer,more)=>local(answer,{windows:false,...more}))
    const topic=asksAbilities(prompt)
    if(topic){
      const rules=await rpc<State>({op:'permissions'},signal).catch(():State=>({}))
      const memory=secret?undefined:await rpc<{enabled:boolean}>({op:'memory'},signal).then(m=>m.enabled).catch(()=>undefined)
      const answer=abilities(topic,{...rules,stopKey:keyName(),webMode:options.web,private:secret,memory},tr,spoken)
      append(answer)
      const here:Metrics={unsaved:true,tokens:0,context:0,first:0,ms:0}
      if(secret||options.regenerate)return here
      return rpc<Metrics>({op:'actionTurn',plain:true,prompt,answer,id:chat.id.startsWith('db:')?Number(chat.id.slice(3)):null},signal).catch(()=>here)
    }
    const reading=read(prompt,ctx)
    const replying=!reading&&!!chat.turns.at(-1)?.meta?.question&&prompt.length<120
    const planned=!reading?.steps&&(!reading||reading.reason==='unclear'||reading.reason==='item')&&(replying||mayAct(prompt,ctx))
    if((reading&&!reading.recall||looksLikeAction(prompt,ctx))&&options.regenerate)
      return local(tr?'Tekrar çalıştırmak için isteği yeni mesaj olarak gönder.':'Send a new message to repeat the action.')
    // Questions about earlier actions have one true answer, and it is here.
    if(reading?.recall)return local(recalled(reading.recall,prompt,chat.turns,tr))
    if(reading?.undo)return back()
    if(reading?.settled){
      const app=ctx.app||(tr?'uygulama':'the app'),close=reading.settled==='close'
      return local(tr?'Haklısın, '+app+(close?' kapanmış.':' açılmış.')+' İşlem çalışmış, sonucu yanlış bildirdim.':
        'You are right, '+app+(close?' did close.':' did open.')+' It worked and I reported it wrong.')
    }
    if(reading?.offer)return local(asked(reading.offer,tr),{offer:reading.offer})
    if(reading?.steps){
      if(spoken&&reading.steps.some(s=>s.op==='openApp')&&await needsReview()&&!await reviewPlan(prompt,signal,tr))
        return local(tr?'Sesli işlem iptal edildi.':'Voice action canceled.')
      return run(reading.steps,false,ctx.offer===reading.steps||options.regenerate?undefined:()=>think(reading.steps))
    }
    if(planned&&!options.regenerate){
      const done=await think()
      if(done)return done
    }
    // A small model answers "açtım" to requests that nothing carried out.
    if(reading||looksLikeAction(prompt,ctx))return local(hint(reading?.reason,tr),reading?.reason==='item'?{question:prompt}:undefined)
  }
  const turns=chat.turns.filter(t=>!t.meta?.unsaved&&!t.meta?.files).slice(-12)
  const last=chat.turns.at(-1)
  const previous=last?.meta?.files?.some(f=>files.some(file=>file.key===f.key))&&!last.meta.unsaved?last.question:''
  if (desktop) return rpc<Metrics|Action>({op:'chat',...options,voice,prompt,files,previous,private:secret,analysis,compare,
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
  const names:Record<string,string[]>={screen:['Ekran denetimi','Screen control'],hermes:['Adım seçimi','Step planning'],web:['Web','Web'],files:['Dosyalar','Files'],microphone:['Mikrofon','Microphone'],clipboard:['Pano','Clipboard'],apps:['Uygulamalar','Apps'],terminal:['Terminal','Terminal']}
  return names[tool]?.[tr?0:1]||tool
}
export function actionName(action:string,tr:boolean){
  const names:Record<string,string[]>={
    screenList:['Pencereleri listele','List windows'],screenRead:['Pencereyi oku','Read window'],screenVision:['Görseli yorumla','Analyze window'],
    screenAct:['Pencerede işlem yap','Control window'],screenPlan:['Ekran adımını seç','Choose control'],
    brightness:['Parlaklığı ayarla','Change brightness'],darkMode:['Temayı değiştir','Change theme'],power:['Bilgisayarı kapat veya uyut','Shut down, restart or sleep'],emptyBin:['Geri Dönüşüm Kutusu’nu boşalt','Empty Recycle Bin'],openBin:['Geri Dönüşüm Kutusu’nu aç','Open Recycle Bin'],musicSearch:['Spotify’da bul veya çal','Find or play on Spotify'],restoreDeleted:['Silineni geri getir','Restore deleted item'],openApp:['Uygulamayı aç','Open app'],closeApp:['Pencereye kapatma isteği gönder','Request window close'],
    editText:['Dosya içeriğini değiştir','Replace file content'],recycleDocument:['Geri Dönüşüm Kutusu’na taşı','Move to Recycle Bin'],
    terminalInfo:['Sistem bilgisini oku','Read system information'],
    listFolder:['Klasörü listele','List folder'],readText:['Metin önizle','Preview text'],createFolder:['Klasör oluştur','Create folder'],
    createText:['Metin dosyası oluştur','Create text file'],moveDocument:['Dosya taşı','Move file'],copyDocument:['Dosya kopyala','Copy file'],
    openSettings:['Ayar sayfasını aç','Open settings page'],volume:['Ses düzeyini ayarla','Change volume'],media:['Oynatıcıyı denetle','Control media'],
    windowAction:['Pencereyi yönet','Manage window'],lockScreen:['Bilgisayarı kilitle','Lock computer'],screenshot:['Ekran görüntüsü al','Take screenshot'],
    systemInfo:['Bilgi göster','Show information'],typeText:['Pencereye yaz','Type into window'],openFolder:['Klasörü aç','Open folder'],openDocument:['Dosyayı aç','Open file'],
    locate:['Dosyayı bul','Find file'],undoCreate:['Oluşturmayı geri al','Undo create'],restoreBackup:['Yedeği geri getir','Restore backup'],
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

type Made={did:string,item:Item}
const journal:Made[]=[]
const words:Record<string,string>={createText:'created',createFolder:'created',copyDocument:'copied',moveDocument:'moved',editText:'edited',openDocument:'opened',readText:'opened',openFolder:'opened',screenshot:'saved'}
// The newest files and folders MERGEN handled, for "oluşturduğun dosya".
function recentItems(turns:Turn[],secret:boolean){
  const list=secret?[]:[...journal]
  for(const {meta} of turns)for(const a of meta?.actions||[]){
    if(a.status!=='ok'||!a.item)continue
    const at=list.findIndex(m=>m.item.path===a.item!.path)
    if(at>=0)list.splice(at,1)
    if(words[a.op])list.push({did:words[a.op],item:a.item})
  }
  return list.filter(m=>placeOf(m.item)).slice(-6).map(({did,item})=>({did,path:item.path,place:placeOf(item),folder:item.kind==='folder'}))
}
/** The planner names a site in words. Turn it into a fixed address. */
function webStep(step:Step):Step{
  if(step.op==='musicSearch')return songSearch(step.content||'',step.label||step.command||'search')
  if(step.op!=='webLink'||step.url)return step
  const name=(step.app||'').trim(),text=(step.label||'').trim(),site=siteOf(name)
  if(text)return {op:'webLink',url:searchUrl(name,text)||searchUrl('google',site||!name?text:name+' '+text)!,label:text,app:searchUrl(name,text)?site?.name||name:'Google'}
  if(site)return {op:'webLink',url:site.url,label:site.name}
  const url=webUrl(name)
  return url?{op:'webLink',url,label:name}:{op:'webLink',url:searchUrl('google',name)!,label:name,app:'Google'}
}

const appOps=['openApp','closeApp','windowAction','typeText','musicSearch']
const fileOps=['createText','createFolder','copyDocument','moveDocument','editText']
/** What earlier turns of this chat did, for words like "onu" and "uygulamayı". */
export function contextOf(turns:Turn[],secret=false):Context{
  const ctx:Context={}
  // Files of earlier chats since MERGEN started. This chat's own come after.
  for(const {item} of secret?[]:journal)keep(item)
  function keep(item:Item){ctx.item=item;ctx[item.kind==='folder'?'dir':'file']=item}
  for(const {meta} of turns)for(const a of meta?.actions||[]){
    if(a.status==='skip')continue
    if(a.app&&appOps.includes(a.op)){
      ctx.app=a.app
      ctx.suggest=a.suggest
    }
    ctx.op=a.op
    ctx.failed=a.status==='fail'
    if(a.status==='ok'&&(a.op==='undoCreate'||a.op==='recycleDocument')){
      const same=(i?:Item)=>i&&(!a.item||i.path===a.item.path)?undefined:i
      ctx.item=same(ctx.item);ctx.file=same(ctx.file);ctx.dir=same(ctx.dir)
    }else if(a.status==='ok'&&a.item)keep(a.item)
  }
  const last=turns.at(-1)?.meta
  ctx.recent=!!last?.actions?.length
  ctx.offer=last?.offer
  ctx.apps=turns.findLast(t=>t.meta?.actions?.some(a=>a.app))?.meta!.actions!.flatMap(a=>a.app&&appOps.includes(a.op)?[a.app]:[])
  return ctx
}
/** The turn that "geri al" would act on. Each finished undo uses up one turn. */
export function undoable(turns:Turn[]){
  let used=0
  for(let index=turns.length-1;index>=0;index--){
    const meta=turns[index].meta
    if(meta?.undone){used++;continue}
    if(!meta?.actions?.some(a=>a.undo&&a.revert))continue
    if(used){used--;continue}
    return {index,actions:meta.actions}
  }
}
function recalled(kind:'where'|'what'|'did',prompt:string,turns:Turn[],tr:boolean){
  const t=(a:string,b:string)=>tr?a:b
  const all=turns.flatMap(turn=>turn.meta?.actions||[]).filter(a=>a.status!=='skip')
  if(kind==='where'){
    const folder=/klas[oö]r|folder/i.test(prompt),file=/dosya|belge|\bfile/i.test(prompt)
    const made=all.filter(a=>a.where&&(fileOps.includes(a.op)||a.op==='screenshot'))
    const hit=made.findLast(a=>folder?a.item?.kind==='folder':file?a.item?.kind!=='folder':true)
    if(!hit){
      const tried=all.findLast(a=>fileOps.includes(a.op)&&a.status==='fail')
      if(tried)return t('Oluşturamadım. ','I could not create it. ')+(tried.note||'')
      return t('Bu sohbette '+(folder?'bir klasör':file?'bir dosya':'dosya veya klasör')+' oluşturmadım.','I have not created '+(folder?'a folder':file?'a file':'any file or folder')+' in this chat.')
    }
    const place=hit.item&&placeOf(hit.item)
    return t(quoted(hit.item?.path||hit.target,true)+' şurada'+(place?' ('+placeName(place,true)+')':'')+': '+hit.where,quoted(hit.item?.path||hit.target,false)+' is here'+(place?' ('+placeName(place,false)+')':'')+': '+hit.where)
  }
  const last=turns.findLast(turn=>turn.meta?.actions?.length)?.meta!.actions!.filter(a=>a.status!=='skip')||[]
  if(!last.length)return t('Bu sohbette bilgisayarında henüz bir işlem yapmadım.','I have not done anything on your computer in this chat.')
  const notes=last.map(a=>a.note).filter(Boolean).join('\n')
  return kind==='what'?notes:(last.every(a=>a.status==='ok')?t('Evet. ','Yes. '):t('Hayır, tamamlanmadı. ','No, it did not finish. '))+notes
}

// Existing files are looked up when their folder or ending was not given.
const lookups=['readText','openDocument','openFolder','editText','recycleDocument','moveDocument','copyDocument']
const changing=['editText','recycleDocument','moveDocument']
const inert=/\.(?:txt|md|csv|json|xml|ya?ml|toml|log|html|css|js|ts|py|java|cs|c|h|cpp|rs|go|sql|srt)$/i
async function windowsTurn(steps:Step[],prompt:string,chat:Chat,secret:boolean,signal:AbortSignal,
  append:(part:string)=>void,progress:(p:Progress)=>void,tr:boolean,undoing:boolean,other?:()=>Promise<Metrics|undefined>):Promise<Metrics>{
  const t=(a:string,b:string)=>tr?a:b
  const actions:ActionResult[]=[]
  let answer=''
  const say=(line:string,apart=false)=>{const part=(answer?apart?'\n\n':'\n':'')+line;answer+=part;append(part)}
  const epoch=generation
  const check=()=>{if(signal.aborted||generation!==epoch)throw 'permission'}
  const sensitive=steps.some(s=>['readText','listFolder','terminalInfo'].includes(s.op))
  const call=<T,>(request:object)=>rpc<T>({...request,tr,private:secret},signal)
  let root:string|undefined
  const folderLimit=async()=>root??=(await rpc<{root:string}>({op:'permissions'},signal)).root

  // Give the step a folder. Without one, new items go to the chosen folder or the Desktop.
  async function place(step:Step&{root?:string}):Promise<Step&{root?:string}>{
    if(step.path===undefined)return step
    if(step.root!==undefined){
      // Remembered from an earlier turn. The limit must still be the same.
      if(await folderLimit()!==step.root)throw 'folder'
      return step
    }
    const known=placeOf(step)
    if(lookups.includes(step.op)&&step.path&&(!known||step.any||!/\.[^/.\s]{1,5}$/.test(step.path)&&!step.folder&&step.op!=='openFolder')){
      const {hits,similar}=await call<{similar?:boolean,hits:{path:string,place?:Step['place'],folder?:boolean}[]}>({op:'locate',path:step.path,any:step.any,view:step.op==='openDocument',folder:step.op==='openFolder'||!!step.folder})
      const found=known?hits.filter(h=>h.place===known):hits
      if(!found.length)throw 'locate'
      const [first]=found
      if(similar&&changing.includes(step.op)&&found.length===1){
        const {any:_,desktop:__,...rest}=step
        throw {reason:'similar',offer:{...rest,path:first.path,...(first.folder?{folder:true}:{}),...(first.place==='desktop'?{desktop:true}:{place:first.place})}}
      }
      if(found.length>1&&(changing.includes(step.op)||found[1].place===first.place))
        throw {reason:'several',near:found.map(h=>(h.place?placeName(h.place,tr)+'/':'')+h.path)}
      const next={...step,path:first.path}
      if(step.to&&step.to.split('/').pop()===step.path.split('/').pop())next.to=step.to.slice(0,step.to.lastIndexOf('/')+1)+first.path.split('/').pop()
      delete next.desktop;delete next.place;delete next.any
      if(first.folder)next.folder=true
      if(first.place==='desktop')next.desktop=true
      else if(first.place)next.place=first.place
      else next.root=await folderLimit()
      if(next.op==='openDocument'&&/\.(?:txt|md|csv)$/i.test(next.path))next.op='readText'
      if(next.op==='readText'&&!inert.test(next.path))next.op='openDocument'
      return next
    }
    if(known)return step
    const limit=await folderLimit()
    return limit?{...step,root:limit}:{...step,desktop:true}
  }

  let stopped=false
  let guess:Step[]|undefined
  for(let i=0;i<steps.length;i++){
    const wanted=steps[i]
    let step:Step&{root?:string,stamp?:string,backup?:string}=wanted
    const base=():ActionResult=>({op:step.op,target:targetOf(step,tr),status:'ok',...(step.app&&appOps.includes(step.op)?{app:step.app}:{})})
    const previous=actions.at(-1)
    // Typing needs its window and a file step may need the one before it.
    const depends=previous&&previous.status!=='ok'&&(step.op==='typeText'&&previous.app===step.app||step.path!==undefined&&steps[i-1].path!==undefined)
    if(stopped||depends){actions.push({...base(),status:'skip'});continue}
    let data:Reply|undefined
    try{
      check()
      progress({phase:'act',percent:Math.round(i/steps.length*100),done:i,total:steps.length,actions:[...actions],step:{op:step.op,target:targetOf(step,tr)}})
      if(step.op==='systemInfo'&&step.command!=='battery')data={status:'done'}
      else{
        step=await place(step)
        check()
        if(step.write){
          const {content}=await call<{content:string}>({op:'compose',wish:step.write,prompt,file:step.path})
          check()
          step={...step,content}
        }
        if(step.op==='editText'){
          const before=(await call<{content:string}>({op:'readText',root:step.root,path:step.path,desktop:step.desktop,place:step.place})).content
          check()
          data=await call<Reply>({...step,before,content:step.append?before+step.content:step.content})
        }else data=await call<Reply>(step)
        const works=['started','focused','running','requested','exited','closed','closedTab','background','simulated','done','sent']
        if(data.ticket!==undefined)await call({op:'toolResult',ticket:data.ticket,ok:data.opened??works.includes(data.status||'')}).catch(()=>{})
        // A page of the same name helps when the app is not installed.
        if((step.op==='openApp'||step.op==='musicSearch')&&data.status==='missing'&&step.url){
          check()
          step={op:'webLink',url:step.url,app:step.app,...(step.op==='musicSearch'?{label:step.content}:{})}
          data=await call<Reply>(step)
          if(data.ticket!==undefined)await call({op:'toolResult',ticket:data.ticket,ok:!!data.opened}).catch(()=>{})
        }
        if(data.opened===false)throw 'operation'
        if(data.status!==undefined&&!works.includes(data.status))throw data.status
        if(data.status===undefined&&!data.ok&&!data.opened&&data.entries===undefined&&data.content===undefined&&data.output===undefined)throw 'operation'
      }
      check()
      const done=base()
      if(data.name&&done.app)done.app=data.name
      if(data.entries){
        const rows=data.entries.slice(0,100).map(e=>e.name+(e.folder?'/':'')).join('\n')
        done.note=t(done.target+' içinde '+data.entries.length+' öğe var.',done.target+' has '+data.entries.length+' items.')
        say(rows?done.target+'\n'+rows+(data.entries.length>100?t('\nİlk 100 sonuç gösteriliyor.','\nShowing the first 100 entries.'):''):t(done.target+' boş.',done.target+' is empty.'),true)
      }else if(data.content!==undefined){
        done.note=t(done.target+' dosyasını okudum.','Read '+done.target+'.')
        say(done.target+'\n'+(data.content.slice(0,8000)||t('Dosya boş.','Empty file.'))+(data.content.length>8000?'…':''),true)
      }else if(data.output!==undefined){
        done.note=(step.command==='hostname'?t('Bilgisayarının adı ','Your computer is named '):t('Kullanıcı adın ','Your user name is '))+data.output+'.'
        say(done.note)
      }else{
        if(data.created){step={...step,path:data.created};done.target=targetOf(step,tr)}
        done.note=told(step,data,tr)
        say(done.note)
      }
      remember(done,step,data)
      actions.push(done)
    }catch(e){
      const near=e&&typeof e==='object'&&'near' in e?(e as {near:string[]}).near:data?.near||[]
      const reason=e&&typeof e==='object'&&'reason' in e?String((e as {reason:string}).reason):String(e)
      // A rule can misread a sentence. The planner gets a try before "bulamadım".
      if(other&&!actions.length&&(['locate','notFound'].includes(reason)||reason==='missing'&&/\s/.test(step.app||''))){
        const better=await other()
        if(better)return better
        check()
      }
      if(reason==='similar'){
        const offer=[(e as {offer:Step}).offer,...steps.slice(i+1)]
        say(t('Tam o adda bir şey yok, ama buna benzeyen bir tane var. ','Nothing has exactly that name, but one is close. ')+asked(offer,tr))
        guess=offer
        break
      }
      const note=failed(step,reason,{...data,near},tr)
      actions.push({...base(),status:'fail',note,...(near.length?{suggest:near.slice(0,3)}:{})})
      say(note)
      if(reason==='permission'||reason==='canceled'||reason==='network'||reason==='busy'||reason==='engine')stopped=true
    }
  }
  if(actions.some(a=>a.status==='skip'))say(t('Kalan adımları çalıştırmadım.','I skipped the remaining steps.'))
  const completed=actions.every(a=>a.status==='ok')
  if(completed&&!undoing&&!secret&&!signal.aborted&&epoch===generation&&!sensitive){
    window.dispatchEvent(new CustomEvent('mergen-completed',{detail:{prompt,steps}}))
  }
  const undone=undoing&&actions.some(a=>a.status==='ok')
  const local:Metrics={windows:true,tokens:0,ms:0,first:0,context:0,unsaved:true,actions,...(undone?{undone}:{}),...(guess?{offer:guess}:{})}
  if(!actions.length)return local
  if(secret||sensitive||epoch!==generation||signal.aborted)return local
  try{
    const saved=await rpc<Metrics>({op:'actionTurn',prompt,answer,actions,undone,id:chat.id.startsWith('db:')?Number(chat.id.slice(3)):null},signal)
    return {...saved,actions,...(guess?{offer:guess}:{})}
  }catch{return local}

  // Keep what a later "onu sil", "nereye oluşturdun" or "geri al" needs.
  function remember(done:ActionResult,step:Step&{root?:string},data:Reply){
    if(!secret&&!undoing)queueMicrotask(()=>{
      const old=journal.findIndex(m=>m.item.path===(done.item?.path??step.path)||m.item.path===step.path)
      if(old>=0)journal.splice(old,1)
      if(done.item&&words[done.op]){journal.push({did:words[done.op],item:done.item});if(journal.length>12)journal.shift()}
    })
    const at={...(step.desktop?{desktop:true}:{}),...(step.place?{place:step.place}:{}),...(step.root!==undefined?{root:step.root}:{})}
    const undo=(revert:ActionResult['revert'])=>{if(!undoing){done.undo=true;done.revert=revert}}
    if(data.location)done.where=data.location
    const kind=(path:string):'file'|'folder'=>data.folder||step.op==='createFolder'||step.folder?'folder':'file'
    const path=step.path||''
    switch(step.op){
      case 'createFolder':case 'createText':
        done.item={kind:kind(path),path,...at}
        undo({op:'undoCreate',path,stamp:data.stamp,...at})
        break
      case 'copyDocument':case 'moveDocument':{
        const to=step.to||''
        const there=step.toPlace?step.toPlace==='desktop'?{desktop:true}:{place:step.toPlace}:at
        done.item={kind:kind(to),path:to,...there}
        const home=placeOf(step)
        // A move back needs a named folder on both sides, or the same one.
        if(step.op==='copyDocument')undo({op:'undoCreate',path:to,stamp:data.stamp,...there})
        else if(!step.toPlace||home)undo({op:'moveDocument',path:to,to:path,...(data.folder?{folder:true}:{}),...there,...(step.toPlace&&home?{toPlace:home}:{})})
        break
      }
      case 'editText':
        done.item={kind:'file',path,...at}
        undo({op:'restoreBackup',path,backup:data.backup,stamp:data.stamp,...at})
        break
      case 'recycleDocument':
        done.item={kind:kind(path),path,...at}
        undo({op:'restoreDeleted',path,...(data.folder?{folder:true}:{}),...at})
        break
      case 'openDocument':case 'readText':case 'openFolder':
        if(path)done.item={kind:step.op==='openFolder'?'folder':'file',path,...at}
        break
      case 'openApp':
        if(data.status==='started'||data.status==='requested')undo({op:'closeApp',app:done.app||step.app})
        break
      case 'closeApp':
        if(data.status==='closed'||data.status==='exited')undo({op:'openApp',app:done.app||step.app})
        break
      case 'darkMode':
        if(data.before!==data.value)undo({op:'darkMode',command:data.before?'on':'off'})
        break
      case 'brightness':
        if(typeof data.before==='number'&&data.before!==data.value)undo({op:'brightness',command:'set',value:data.before})
        break
      case 'volume':
        if(typeof data.before==='number'&&data.before!==data.value)undo({op:'volume',command:'set',value:data.before})
        else if(typeof data.muted==='boolean'&&data.muted!==data.wasMuted)undo({op:'volume',command:data.wasMuted?'mute':'unmute'})
    }
  }
}

export function reviewPlan(summary:string,signal:AbortSignal,tr:boolean){
  return new Promise<boolean>(resolve=>{
    announce(tr?'Onayını bekleyen bir plan var.':'A plan is waiting for your approval.',true)
    const dialog=document.createElement('dialog')
    dialog.className='panel'
    const title=document.createElement('h2')
    title.textContent=tr?'Görev planı':'Task plan'
    const body=document.createElement('p')
    body.style.cssText='white-space:pre-wrap;overflow-wrap:anywhere'
    body.textContent=summary
    const buttons=document.createElement('div')
    buttons.className='buttons'
    const cancel=()=>finish(false)
    const timer=setTimeout(cancel,120000)
    function finish(ok:boolean){
      clearTimeout(timer)
      signal.removeEventListener('abort',cancel)
      dialog.remove()
      resolve(ok)
    }
    for(const ok of [false,true]){
      const button=document.createElement('button')
      button.textContent=ok?(tr?'Planı uygula':'Run plan'):(tr?'İptal':'Cancel')
      button.onclick=()=>finish(ok)
      buttons.append(button)
    }
    signal.addEventListener('abort',cancel)
    dialog.oncancel=cancel
    dialog.append(title,body,buttons)
    document.body.append(dialog)
    dialog.showModal()
  })
}

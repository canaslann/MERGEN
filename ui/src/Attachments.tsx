import {Evidence,matches,SourceSearch} from './Evidence'
import {useEffect,useRef,useState} from 'react'
import {FileText,FileSpreadsheet,ImageIcon,UploadCloud,X,LoaderCircle,BookOpen} from 'lucide-react'
import {localTool,rpc,type Attachment,type Source} from './chat'
import type {Language} from './languages'

const texts={
  tr:{attach:'Dosya ekle',drop:'Dosyaları buraya bırak',hint:'PDF, DOCX, TXT, MD, CSV, PNG, JPEG, WebP veya BMP · En fazla 4 dosya, her biri 40 MiB',
    reading:'Okunuyor…',remove:'Eki kaldır',sources:'Kaynaklar',page:'Sayfa',part:'Bölüm',active:'Bu sohbetin ekleri',again:'Tekrar kullan',
    ocrUnavailable:'Windows metin tanıma çalışmadı. Türkçe veya İngilizce OCR desteğini kontrol et.',emptyFile:'Okunabilir metin bulunamadı.',invalidFile:'Dosya okunamadı. Biçimi, boyutu ve şifre korumasını kontrol et.',
    full:'Aynı anda en fazla 4 dosya kullanabilirsin.',duplicate:'Bu dosya zaten ekli.',unsupported:'Desteklenen biçimler PDF, DOCX, TXT, MD, CSV, PNG, JPEG, WebP ve BMP.',large:'Dosya 40 MiB sınırını aşıyor.',
    disabled:'Dosya eklemek için etkin bir sohbet aç ve yanıtın bitmesini bekle.'},
  en:{attach:'Attach files',drop:'Drop files here',hint:'PDF, DOCX, TXT, MD, CSV, PNG, JPEG, WebP or BMP · Up to 4 files, 40 MiB each',
    reading:'Reading…',remove:'Remove attachment',sources:'Sources',page:'Page',part:'Section',active:'Attached to this chat',again:'Use again',
    ocrUnavailable:'Windows text recognition failed. Check English or Turkish OCR support.',emptyFile:'No readable text found.',invalidFile:'Could not read file. Check the format, size and password protection.',
    full:'You can attach up to 4 files at a time.',duplicate:'This file is already attached.',unsupported:'Supported formats are PDF, DOCX, TXT, MD, CSV, PNG, JPEG, WebP and BMP.',large:'This file exceeds the 40 MiB limit.',
    disabled:'Open an active chat and wait for the reply to finish before attaching files.'}
}
export function encode(blob:Blob){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    const abort=()=>reader.abort()
    window.addEventListener('mergen-stop',abort)
    reader.onloadend=()=>window.removeEventListener('mergen-stop',abort)
    reader.onabort=()=>reject('permission')
    reader.onload=()=>resolve(String(reader.result).split(',')[1])
    reader.onerror=()=>reject(reader.error)
    reader.readAsDataURL(blob)
  })
}
export function useAttachments(lang:Language,enabled:boolean,blocked:boolean,focus:()=>void){
  const [files,set]=useState<Attachment[]>([])
  const [drag,show]=useState(false)
  const [error,warn]=useState('')
  const picker=useRef<HTMLInputElement>(null)
  const t=texts[lang]
  const active=useRef(files)
  const imports=useRef(Promise.resolve())
  function update(next:Attachment[]){active.current=next;set(next)}
  function reset(next:Attachment[]=[]){update(next);warn('');show(false)}
  async function add(list:(File|string)[]){
    if(blocked){warn(t.disabled);return}
    warn('')
    for(const file of list){
      const name=typeof file==='string'?file.split(/[\\/]/).pop()!:file.name
      const size=typeof file==='string'?0:file.size
      const problem=active.current.length>=4?t.full:!/\.(pdf|docx|txt|md|csv|png|jpe?g|bmp|webp)$/i.test(name)?t.unsupported:
        size>40*1024*1024?t.large:''
      if(problem){warn(name+' · '+problem);continue}
      const key=crypto.randomUUID()
      update([...active.current,{key,name,size,busy:true}])
      imports.current=imports.current.then(async()=>{
        if(!active.current.some(a=>a.key===key))return
        if(typeof file==='string')return rpc<Attachment>({op:'extractPath',key,arg:file})
        const {ticket}=await rpc<{ticket:number}>({op:'attachment',key,name})
        if(!active.current.some(a=>a.key===key))return
        const data=await encode(file).catch(e=>{
          if(ticket)void rpc({op:'toolResult',ticket,ok:false}).catch(()=>{})
          throw e
        })
        if(!active.current.some(a=>a.key===key))return
        return rpc<Attachment>({op:'extract',key,name,data})
      }).then(result=>{
        if(!result||!active.current.some(a=>a.key===key))return
        const duplicate=active.current.some(a=>a.key!==key&&a.name===name&&a.size===result.size&&
          (result.packed?a.packed===result.packed:!!a.parts&&JSON.stringify(a.parts)===JSON.stringify(result.parts)))
        if(duplicate){
          update(active.current.filter(a=>a.key!==key))
          warn(name+' · '+t.duplicate)
        }else update(active.current.map(a=>a.key===key?result:a))
      }).catch(e=>{
        if(!active.current.some(a=>a.key===key))return
        update(active.current.filter(a=>a.key!==key))
        warn(name+' · '+(e==='folder'?(lang==='tr'?'İzinli klasörden Dosya ekle ile seç.':'Use Attach to select from the allowed folder.'):e==='permission'?(lang==='tr'?'İzin verilmedi.':'Access denied.'):e==='emptyFile'?t.emptyFile:e==='ocrUnavailable'?t.ocrUnavailable:t.invalidFile))
      })
    }
    focus()
  }
  useEffect(()=>{
    if(!enabled)return
    let depth=0
    function over(e:DragEvent){
      if(!e.dataTransfer?.types.includes('Files'))return
      e.preventDefault()
      e.dataTransfer.dropEffect=blocked?'none':'copy'
      if(e.type==='dragenter'){depth++;show(!blocked)}
    }
    function leave(){if(--depth<=0){depth=0;show(false)}}
    function drop(e:DragEvent){
      e.preventDefault();depth=0;show(false)
      if(e.dataTransfer?.files.length)void add([...e.dataTransfer.files])
    }
    function paste(e:ClipboardEvent){
      e.preventDefault()
      if(!e.clipboardData)return
      const list=[...e.clipboardData.files]
      const field=e.target
      const denied=()=>warn(lang==='tr'?'Pano izni verilmedi.':'Clipboard access denied.')
      if(list.length){
        if(!blocked)void localTool('paste',()=>add(list)).catch(denied)
        return
      }
      if(!(field instanceof HTMLInputElement||field instanceof HTMLTextAreaElement)||field.disabled||field.readOnly)return
      const before=field.value,start=field.selectionStart,end=field.selectionEnd
      // The Windows host reads text only after the worker grants access.
      void localTool('paste',async text=>{
        if(typeof text!=='string'||!text)throw 'permission'
        if(!field.isConnected||field.value!==before||start===null||end===null||field.disabled||field.readOnly)throw 'permission'
        const room=field.maxLength<0?text.length:Math.max(0,field.maxLength-before.length+end-start)
        field.setRangeText(text.slice(0,room),start,end,'end')
        field.dispatchEvent(new Event('input',{bubbles:true}))
      },undefined,true).catch(denied)
    }
    const stop=()=>{update(active.current.filter(f=>!f.busy));show(false)}
    window.addEventListener('mergen-stop',stop)
    window.addEventListener('dragenter',over)
    window.addEventListener('dragover',over)
    window.addEventListener('dragleave',leave)
    window.addEventListener('drop',drop)
    window.addEventListener('paste',paste)
    return ()=>{
      window.removeEventListener('mergen-stop',stop)
      window.removeEventListener('dragenter',over)
      window.removeEventListener('dragover',over)
      window.removeEventListener('dragleave',leave)
      window.removeEventListener('drop',drop)
      window.removeEventListener('paste',paste)
    }
  },[enabled,blocked,lang])
  return {files,reset,loading:files.some(f=>f.busy),pick:async()=>{
    try{
      const {root}=await rpc<{root:string}>({op:'permissions'})
      if(!root){picker.current?.click();return}
      const path=await rpc<string>('document')
      if(path)await add([path])
    }catch{warn(t.disabled)}
  },title:t.attach,
    controls:enabled&&<>
      <input hidden type="file" multiple ref={picker} accept=".pdf,.docx,.txt,.md,.csv,.png,.jpg,.jpeg,.bmp,.webp"
        onChange={e=>{void add([...(e.target.files||[])]);e.target.value=''}}/>
      {drag&&<div className="dropZone"><UploadCloud/><b>{t.drop}</b><span>{t.hint}</span></div>}
      {error&&<div className="fileError" role="alert">{error}<button className="icon" onClick={()=>warn('')}><X/></button></div>}
    </>,
    cards:<FileCards files={files} language={lang} remove={key=>reset(active.current.filter(f=>f.key!==key))}/>}
}

export function FileCards({files,language,remove,use}:{files:Attachment[],language:Language,remove?:(key:string)=>void,use?:(file:Attachment)=>void}){
  if(!files.length)return null
  const t=texts[language]
  return <div className="fileCards" aria-label={t.active}>{files.map(file=>{
    const ext=file.name.split('.').pop()?.toUpperCase()
    const tr=language==='tr'
    const status=[
      file.vision&&(tr?'Görsel':'Vision'),
      file.dimensionsOnly&&(tr?'Yalnızca boyut':'Dimensions only'),
      file.partialOcr&&(tr?'Eksik OCR':'Incomplete OCR'),
      file.chart&&(tr?'Sütun grafiği':'Bar chart'),
      file.ocr&&('OCR'+(ext==='PDF'?' × '+file.ocr:'')),
      file.indexed&&(tr?'Dizinde':'Indexed')
    ].filter(Boolean).join(' · ')
    const Icon=file.busy?LoaderCircle:ext==='CSV'?FileSpreadsheet:/^(PNG|JPE?G|WEBP|BMP)$/.test(ext||'')?ImageIcon:FileText
    return <div className="fileCard" key={file.key} data-type={ext}>
      <div><Icon className={file.busy?'spin':''}/></div>
      <span title={[file.name,status].filter(Boolean).join(' · ')}>{file.name}<small>{file.busy?t.reading:status||ext+' · '+(file.size<1048576?Math.ceil(file.size/1024)+' KB':(file.size/1048576).toFixed(1)+' MB')}</small></span>
      {remove&&<button className="icon" title={t.remove} aria-label={t.remove+' '+file.name} onClick={()=>remove(file.key)}><X/></button>}
      {use&&<button className="icon" title={t.again} aria-label={t.again+' '+file.name} onClick={()=>use(file)}><BookOpen/></button>}
    </div>})}</div>
}
export function Sources({sources,language,cached,question}:{question:string,sources:Source[],language:Language,cached?:boolean}){
  const t=texts[language]
  const [selected,choose]=useState(0)
  const tr=language==='tr'
  const [query,search]=useState('')
  const visible=sources.map((s,i)=>({s,i,rows:s.sections?.filter(row=>matches([s.name,row.heading,row.context].join(' '),query))}))
    .filter(({s,rows})=>rows?rows.length:matches(s.name+' '+s.text,query))
  const active=visible.find(v=>v.i===selected)||visible[0]
  const current=active?.s||sources[0]
  if(current?.sections){
    const count=sources.flatMap(s=>s.sections||[]).reduce((n,s)=>n+s.end-s.start+1,0)
    return <div className="analysisResult">
      <div><BookOpen size={16}/><b>{tr?'Tam belge analizi':'Full document analysis'}</b>
        <small>{count}{tr?' parça tarandı':count===1?' part scanned':' parts scanned'}{cached?(tr?' · Kayıtlı sonuç':' · Saved result'):''}</small></div>
      <SourceSearch language={language} query={query} change={search} count={visible.reduce((n,v)=>n+(v.rows?.length||0),0)}/>
      <nav aria-label={t.sources}>{visible.map(({s,i})=><button key={i} aria-pressed={active?.i===i}
        onClick={()=>choose(i)} title={s.name}>[{i+1}] {s.name}</button>)}</nav>
      <div className="sectionList" key={active?.i}>
        {active?.rows?.map((s,i)=><details key={i} open={!!query.trim()}>
          <summary>{s.heading||t.part+' '+s.start+(s.end>s.start?'–'+s.end:'')}
            {current.name.toLowerCase().endsWith('.pdf')?<small>{t.page} {s.page}</small>:
              (s.heading||s.start!==s.end)?<small>{t.part} {s.part}</small>:null}</summary>
          <p><Evidence text={s.context} query={query} fallback={question}/></p>
        </details>)}
      </div>
    </div>
  }
  const labels=language==='tr'
    ? {hybrid:'Hibrit arama',sampled:'Hibrit arama · seçili bölümler',keyword:'Kelime araması',summary:'Özet',excerpt:'Tek bölüm',analysis:'Analiz'}
    : {hybrid:'Hybrid search',sampled:'Hybrid search · sampled sections',keyword:'Keyword search',summary:'Summary',excerpt:'Single section',analysis:'Analysis'}
  return <details className="sources"><summary>{t.sources} · {sources.length}</summary>
    <SourceSearch language={language} query={query} change={search} count={visible.length}/>
    {visible.map(({s,i})=><section key={i}><b>[{i+1}] {s.name}</b> · {s.name.toLowerCase().endsWith('.pdf')?t.page+' '+s.page:t.part+' '+s.part}
      {s.mode&&<small> · {labels[s.mode]}{s.reranked&&(language==='tr'?' · Yeniden sıralandı':' · Reranked')}</small>}
      <p><Evidence text={s.text} query={query} fallback={question}/></p></section>)}</details>
}

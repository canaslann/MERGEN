import {useEffect,useRef,useState} from 'react'
import {FileText,FileSpreadsheet,UploadCloud,X,LoaderCircle,BookOpen} from 'lucide-react'
import {rpc,type Attachment,type Source} from './chat'
import type {Language} from './languages'

const texts={
  tr:{attach:'Dosya ekle',drop:'Dosyaları buraya bırak',hint:'PDF, DOCX, TXT, MD veya CSV · En fazla 4 dosya, her biri 40 MiB',
    reading:'Okunuyor…',remove:'Eki kaldır',sources:'Kaynaklar',page:'Sayfa',part:'Bölüm',active:'Bu sohbetin ekleri',again:'Tekrar kullan',
    emptyFile:'Metin bulunamadı. Taranmış PDF için önce OCR gerekiyor.',invalidFile:'Dosya okunamadı. Biçimi, boyutu ve şifre korumasını kontrol et.',
    full:'Aynı anda en fazla 4 dosya kullanabilirsin.',duplicate:'Bu dosya zaten ekli.',unsupported:'Desteklenen biçimler PDF, DOCX, TXT, MD ve CSV.',large:'Dosya 40 MiB sınırını aşıyor.',
    disabled:'Dosya eklemek için etkin bir sohbet aç ve yanıtın bitmesini bekle.'},
  en:{attach:'Attach files',drop:'Drop files here',hint:'PDF, DOCX, TXT, MD or CSV · Up to 4 files, 40 MiB each',
    reading:'Reading…',remove:'Remove attachment',sources:'Sources',page:'Page',part:'Section',active:'Attached to this chat',again:'Use again',
    emptyFile:'No text found. Scanned PDFs need OCR first.',invalidFile:'Could not read file. Check the format, size and password protection.',
    full:'You can attach up to 4 files at a time.',duplicate:'This file is already attached.',unsupported:'Supported formats are PDF, DOCX, TXT, MD and CSV.',large:'This file exceeds the 40 MiB limit.',
    disabled:'Open an active chat and wait for the reply to finish before attaching files.'}
}
export function encode(blob:Blob){
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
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
  async function add(list:File[]){
    if(blocked){warn(t.disabled);return}
    warn('')
    for(const file of list){
      const name=file.name
      const problem=active.current.length>=4?t.full:!/\.(pdf|docx|txt|md|csv)$/i.test(name)?t.unsupported:
        file.size>40*1024*1024?t.large:active.current.some(a=>a.name===name&&a.size===file.size)?t.duplicate:''
      if(problem){warn(name+' · '+problem);continue}
      const key=crypto.randomUUID()
      update([...active.current,{key,name,size:file.size,busy:true}])
      imports.current=imports.current.then(async()=>{
        if(!active.current.some(a=>a.key===key))return
        const data=await encode(file)
        if(!active.current.some(a=>a.key===key))return
        return rpc<Attachment>({op:'extract',key,name,data})
      }).then(result=>{
        if(result)update(active.current.map(a=>a.key===key?result:a))
      }).catch(e=>{
        if(!active.current.some(a=>a.key===key))return
        update(active.current.filter(a=>a.key!==key))
        warn(name+' · '+(e==='emptyFile'?t.emptyFile:t.invalidFile))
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
      if(!e.clipboardData?.files.length||blocked)return
      e.preventDefault();void add([...e.clipboardData.files])
    }
    window.addEventListener('dragenter',over)
    window.addEventListener('dragover',over)
    window.addEventListener('dragleave',leave)
    window.addEventListener('drop',drop)
    window.addEventListener('paste',paste)
    return ()=>{
      window.removeEventListener('dragenter',over)
      window.removeEventListener('dragover',over)
      window.removeEventListener('dragleave',leave)
      window.removeEventListener('drop',drop)
      window.removeEventListener('paste',paste)
    }
  },[enabled,blocked,lang])
  return {files,reset,loading:files.some(f=>f.busy),pick:()=>picker.current?.click(),title:t.attach,
    controls:enabled&&<>
      <input hidden type="file" multiple ref={picker} accept=".pdf,.docx,.txt,.md,.csv"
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
    const Icon=file.busy?LoaderCircle:ext==='CSV'?FileSpreadsheet:FileText
    return <div className="fileCard" key={file.key} data-type={ext}>
      <div><Icon className={file.busy?'spin':''}/></div>
      <span title={file.name}>{file.name}<small>{file.busy?t.reading:ext+' · '+(file.size<1048576?Math.ceil(file.size/1024)+' KB':(file.size/1048576).toFixed(1)+' MB')}</small></span>
      {remove&&<button className="icon" title={t.remove} aria-label={t.remove+' '+file.name} onClick={()=>remove(file.key)}><X/></button>}
      {use&&<button className="icon" title={t.again} aria-label={t.again+' '+file.name} onClick={()=>use(file)}><BookOpen/></button>}
    </div>})}</div>
}
export function Sources({sources,language}:{sources:Source[],language:Language}){
  const t=texts[language]
  const labels=language==='tr'
    ? {hybrid:'Hibrit arama',sampled:'Hibrit arama · seçili bölümler',keyword:'Kelime araması',summary:'Özet',excerpt:'Tek bölüm'}
    : {hybrid:'Hybrid search',sampled:'Hybrid search · sampled sections',keyword:'Keyword search',summary:'Summary',excerpt:'Single section'}
  return <details className="sources"><summary>{t.sources} · {sources.length}</summary>
    {sources.map((s,i)=><section key={i}><b>[{i+1}] {s.name}</b> · {s.name.toLowerCase().endsWith('.pdf')?t.page+' '+s.page:t.part+' '+s.part}
      {s.mode&&<small> · {labels[s.mode]}{s.reranked&&(language==='tr'?' · Yeniden sıralandı':' · Reranked')}</small>}
      <p>{s.text}</p></section>)}</details>
}

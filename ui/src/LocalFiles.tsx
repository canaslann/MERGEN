import {useEffect,useState} from 'react'
import {ArrowUp,FileText,Folder,RefreshCw,Search} from 'lucide-react'
import {actionName,directMode,rpc} from './chat'
import {placeName} from './actions'
import type {Place} from './intent'

type Entry={name:string,folder:boolean,text:boolean,size:number}
const places:Place[]=['desktop','documents','downloads','pictures','music','videos']
type Edit='editText'|'recycleDocument'|'createText'|'createFolder'|'copyDocument'|'moveDocument'

export function LocalFiles({tr,settings}:{tr:boolean,settings:()=>void}){
  const [root,setRoot]=useState('')
  const [place,go]=useState<Place>('desktop')
  const [dir,setDir]=useState('')
  const [rows,setRows]=useState<Entry[]>([])
  const [query,filter]=useState('')
  const [busy,wait]=useState(false)
  const [message,show]=useState('')
  const [selected,select]=useState<Entry>()
  const [preview,view]=useState<string>()
  const [edit,form]=useState<Edit>()
  const [target,name]=useState('')
  const [content,write]=useState('')
  const label=(a:string,b:string)=>tr?a:b
  const relative=(item:string)=>dir?dir+'/'+item:item
  const matched=rows.filter(r=>r.name.toLocaleLowerCase(tr?'tr':'en').includes(query.toLocaleLowerCase(tr?'tr':'en')))
  const transfer=edit==='copyDocument'||edit==='moveDocument'
  function reset(){
    form(undefined);select(undefined);view(undefined);filter('');name('');write('')
  }
  async function run(fn:()=>Promise<void>){
    if(busy)return
    wait(true);show('')
    try{await fn()}catch(e){
      const errors:Record<string,string>={
        changed:label('Dosya değişti. Önizlemeyi yenile.','File changed. Refresh the preview.'),
        duplicate:label('Hedef zaten var. Başka bir ad seç.','Destination exists. Choose another name.'),
        permission:label('İzin verilmedi veya işlem iptal edildi.','Access denied or canceled.'),
        folder:label('Klasör sınırını ve dosya adını kontrol et.','Check folder permissions and file name.'),
        invalidFile:label('Tür veya metin kodlaması desteklenmiyor.','Unsupported type or text encoding.'),
        length:label('Boyut veya liste sınırı aşıldı.','Size or listing limit exceeded.')
      }
      show(errors[String(e)]||label('İşlem tamamlanamadı. Dosyayı ve yolu kontrol et.','Could not complete the operation. Check the file and path.'))
    }finally{wait(false)}
  }
  // A folder chosen in Permissions replaces the usual personal folders.
  const at=(scope=root,where=place)=>scope?{root:scope}:{place:where}
  async function list(path:string,scope=root,where=place){
    const {entries}=await rpc<{entries:Entry[]}>({op:'listFolder',path,...at(scope,where)})
    reset();setDir(path)
    setRows(entries.sort((a,b)=>Number(b.folder)-Number(a.folder)||a.name.localeCompare(b.name,tr?'tr':'en',{numeric:true})))
  }
  useEffect(()=>{void run(async()=>{
    const policy=await rpc<{root:string}>({op:'permissions'})
    setRoot(policy.root)
    await list('',policy.root)
  })},[])
  function begin(op:Edit){
    name('');write('');view(undefined);show('');form(op)
    if(op==='createText'||op==='createFolder')select(undefined)
  }
  async function submit(){
    if(!edit)return
    const path=transfer||edit==='editText'||edit==='recycleDocument'?relative(selected!.name):relative(target)
    await rpc({op:edit,path,...at(),to:transfer?target:undefined,content:edit==='createText'||edit==='editText'?content:undefined,before:edit==='editText'?preview:undefined})
    const done=label('Tamamlandı','Completed')+' · '+(transfer?target:path)
    const policy=await rpc<{files:string}>({op:'permissions'})
    reset()
    if(policy.files==='allow')await list(dir)
    else setRows([])
    show(done+(policy.files==='allow'?'':label(' · Listeyi yenile.',' · Refresh the list.')))
  }
  return <section className="localFiles">
    <div className="filePath">
      <Folder/><span>{(root?root.replace(/^\\\\\?\\/,''):placeName(place,tr))+(dir?' / '+dir:'')}</span>
      <button onClick={settings} disabled={busy}>{label('İzinler','Permissions')}</button>
    </div>
    {busy&&<p role="status">{label('İşleniyor…','Working…')}</p>}
    {message&&<p role="status">{message}</p>}
    {!root&&<div className="matchFilters" role="group" aria-label={label('Konum','Location')}>{places.map(p=><button key={p} disabled={busy} aria-pressed={p===place}
      onClick={()=>{go(p);void run(()=>list('','',p))}}>{placeName(p,tr)}</button>)}</div>}
    {<fieldset disabled={busy}>
      <div className="fileBar">
        <button className="icon" aria-label={label('Üst klasör','Parent folder')} disabled={!dir} onClick={()=>void run(()=>list(dir.split('/').slice(0,-1).join('/')))}><ArrowUp/></button>
        <button className="icon" aria-label={label('Listeyi yenile','Refresh list')} onClick={()=>void run(()=>list(dir))}><RefreshCw/></button>
        <button className="soft" onClick={()=>begin('createFolder')}>{label('Yeni klasör','New folder')}</button>
        <button className="soft" onClick={()=>begin('createText')}>{label('Yeni metin','New text file')}</button>
      </div>
      {!edit&&<>
        <label className="filePath"><Search/><input placeholder={label('Bu klasörde ara','Filter this folder')} value={query} onChange={e=>filter(e.target.value)}/></label>
        <div className="diskRows">{matched.map(item=><button key={item.name} aria-pressed={item.name===selected?.name}
            onClick={()=>item.folder?void run(()=>list(relative(item.name))):(select(item),view(undefined),show(''))}>
          {item.folder?<Folder/>:<FileText/>}<span>{item.name}</span>
          <small>{item.folder?'›':Math.ceil(item.size/1024)+' KB'}</small>
        </button>)}</div>
        {!busy&&!matched.length&&!message&&<p>{label('Gösterilecek belge veya klasör yok.','No matching documents or folders.')}</p>}
        {selected&&<div className="fileBar">
          {selected.text&&<button className="soft" onClick={()=>void run(async()=>view((await rpc<{content:string}>({op:'readText',...at(),path:relative(selected.name)})).content))}>{label('Önizle','Preview')}</button>}
          {preview!==undefined&&<button onClick={()=>{write(preview);form('editText')}}>{label('Düzenle','Edit')}</button>}
          <button onClick={()=>form('recycleDocument')}>{label('Geri dönüşüme taşı','Recycle')}</button>
          <button onClick={()=>begin('copyDocument')}>{label('Kopyala','Copy')}</button>
          <button onClick={()=>begin('moveDocument')}>{label('Taşı veya adlandır','Move or rename')}</button>
        </div>}
        {preview!==undefined&&<pre>{preview}</pre>}
      </>}
      {edit&&<form onSubmit={e=>{e.preventDefault();void run(submit)}}>
        <strong>{actionName(edit,tr)}{(transfer||edit==='editText'||edit==='recycleDocument')&&' · '+relative(selected!.name)}</strong>
        {edit!=='editText'&&edit!=='recycleDocument'&&<label>{transfer?label('Bu klasöre göre hedef yol','Destination within this folder'):label('Ad','Name')}
          <input autoFocus required value={target} onChange={e=>name(e.target.value)} placeholder={transfer?'Arşiv/'+selected!.name:edit==='createText'?'notlar.txt':'Arşiv'}/>
        </label>}
        {(edit==='createText'||edit==='editText')&&<textarea rows={6} aria-label={label('Dosya içeriği','File content')} value={content} onChange={e=>write(e.target.value)}/>}
        <small>{edit==='editText'?label('Önceki hâli yedeklenir.','The previous version is backed up.'):edit==='recycleDocument'?label('Dosya Geri Dönüşüm Kutusu’na taşınacak.','The file will be moved to the Recycle Bin.'):label('Mevcut dosyalar korunur. Metin biçimleri TXT, MD, CSV.','Existing files are preserved. Text formats include TXT, MD, CSV.')}</small>
        <div className="buttons"><button type="button" onClick={reset}>{label('Vazgeç','Cancel')}</button><button className="primary" disabled={edit==='editText'?preview===content:edit!=='recycleDocument'&&!target.trim()}>{directMode()?label('Uygula','Apply'):label('Onaya gönder','Review')}</button></div>
      </form>}
    </fieldset>}
    {busy&&<button className="danger" onClick={()=>window.dispatchEvent(new Event('mergen-emergency'))}>{label('Tüm araçları durdur','Stop all tools')}</button>}
  </section>
}

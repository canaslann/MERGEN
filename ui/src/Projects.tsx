import {useState} from 'react'
import {Folder,Plus,Trash2} from 'lucide-react'
import type {Chat} from './chat'
import type {Language} from './languages'

export type Project={id:string,name:string,chats:string[],context?:string}

export function Projects({language,items,save,chats,open,start}:{
  start:(id:string)=>void,language:Language,items:Project[],save:(next:Project[])=>void,chats:Chat[],open:(chat:Chat)=>void
}){
  const tr=language==='tr'
  const [name,setName]=useState('')
  const [selected,select]=useState(items[0]?.id)
  const [remove,setRemove]=useState(false)
  const current=items.find(item=>item.id===selected)
  const members=chats.filter(chat=>current?.chats.includes(chat.id))
  const other=chats.filter(chat=>!current?.chats.includes(chat.id))
  function toggle(chat:Chat){
    save(items.map(item=>item===current?{...item,chats:item.chats.includes(chat.id)?
      item.chats.filter(id=>id!==chat.id):[...item.chats,chat.id]}:item))
  }
  return <div className="work">
    <small>{tr?'Kaydedilen sohbetleri klasörlerde düzenle. Projeler hafızayı veya belge erişimini sınırlamaz.':'Organize saved chats in folders. Projects share the same memory and documents.'}</small>
    <form className="createProject" onSubmit={e=>{
      e.preventDefault()
      if(!name.trim())return
      const project={id:crypto.randomUUID(),name:name.trim(),chats:[]}
      save([project,...items]);select(project.id);setName('');setRemove(false)
    }}>
      <input value={name} maxLength={60} required onChange={e=>setName(e.target.value)} placeholder={tr?'Yeni proje adı':'New project name'}/>
      <button className="soft"><Plus/>{tr?'Oluştur':'Create'}</button>
    </form>
    {current&&<>
      <div className="entry"><Folder/><select value={current.id} onChange={e=>{select(e.target.value);setRemove(false)}}>
        {items.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}
      </select><button className="icon" title={tr?'Projeyi sil':'Delete project'} onClick={()=>setRemove(true)}><Trash2/></button></div>
      {remove?<><p>{tr?'Proje silinsin mi? Sohbetler korunur.':'Delete this project? Your chats will remain.'}</p>
        <div className="buttons"><button onClick={()=>setRemove(false)}>{tr?'Vazgeç':'Cancel'}</button>
          <button className="danger" onClick={()=>{
            const rest=items.filter(p=>p!==current)
            save(rest);select(rest[0]?.id);setRemove(false)
          }}>{tr?'Sil':'Delete'}</button></div></>:<>
        <button className="projectStart" onClick={()=>start(current.id)}><Plus/>{tr?'Bu projede sohbet başlat':'Start chat in this project'}</button>
        <label className="projectNote">{tr?'Proje bağlamı':'Project context'}
          <textarea rows={2} maxLength={140} value={current.context||''}
            placeholder={tr?'Hedef, ekip veya proje terimleri…':'Goals, people or terms for this project…'}
            onChange={e=>save(items.map(p=>p===current?{...p,context:e.target.value}:p))}/>
          <small>{tr?'Otomatik kaydedilir. Bu projedeki normal metin sohbetlerinde kullanılır.':'Saved automatically. Used in regular text chats in this project.'}</small>
        </label>
        {members.map(chat=><div className="row" key={chat.id}>
          <button onClick={()=>open(chat)}><span>{chat.title}</span></button>
          <button onClick={()=>toggle(chat)}>{tr?'Çıkar':'Remove'}</button>
        </div>)}
        <h3>{tr?'Sohbet ekle':'Add chats'}</h3>
        {!chats.length&&<small>{tr?'Önce bir sohbet başlat.':'Start a chat first.'}</small>}
        {other.map(chat=><div className="row" key={chat.id}><button onClick={()=>toggle(chat)}><Plus/><span>{chat.title}</span></button></div>)}
      </>}
    </>}
  </div>
}

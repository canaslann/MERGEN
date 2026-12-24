import {useEffect,useState} from 'react'
import {OctagonX,Power,ShieldQuestion,Zap} from 'lucide-react'
import {stopTools,rpc,toolName,actionName} from './chat'

const tools=['apps','files','screen','web','microphone','clipboard','terminal','hermes'] as const
type Policy=Record<typeof tools[number],string>&{paused:boolean,confirm?:string,root:string,history:[number,string,string,string,string][]}

export function Permissions({tr}:{tr:boolean}){
  const t=(a:string,b:string)=>tr?a:b
  const [data,set]=useState<Policy>()
  const [busy,wait]=useState(false)
  const [error,warn]=useState(false)
  async function update(tool?:string,mode?:string){
    wait(true)
    try{
      if(tool==='paused'&&mode==='yes')await stopTools()
      else if(tool)await rpc({op:'setPermission',tool,mode})
      const next=await rpc<Policy>({op:'permissions'})
      set(next)
      window.dispatchEvent(new CustomEvent('mergen-policy',{detail:next}))
      warn(false)
    }catch{warn(true)}finally{wait(false)}
  }
  useEffect(()=>{
    const refresh=()=>void update()
    refresh()
    window.addEventListener('mergen-refresh',refresh)
    return ()=>window.removeEventListener('mergen-refresh',refresh)
  },[])
  async function choose(){
    try{
      const root=await rpc<string>('folder')
      if(root)await update('root',root)
    }catch{warn(true)}
  }
  const labels:Record<string,string>=tr?{ok:'Tamamlandı',failed:'Başarısız',stopped:'Kesildi',scope:'Klasör dışında',allow:'Açık',ask:'Her seferinde sor',block:'Kapalı',cancel:'Reddedildi',once:'Bir kez izin verildi'}:{ok:'Completed',failed:'Failed',stopped:'Interrupted',scope:'Outside folder',allow:'On',ask:'Ask every time',block:'Off',cancel:'Denied',once:'Allowed once'}
  const hints:Record<string,string>=tr?{apps:'Aç, kapat, öne getir',files:'Oluştur, taşı, düzenle, geri dönüşüme gönder',screen:'Pencereleri oku, tıkla, yaz',web:'Ara ve bağlantı aç',microphone:'Dikte ve sesli sohbet',clipboard:'Kopyala ve yapıştır',terminal:'Bilgisayar ve kullanıcı adı',hermes:'Pencerede sıradaki öğeyi seç'}:
    {apps:'Open, close, focus',files:'Create, move, edit, recycle',screen:'Read windows, click, type',web:'Search and open links',microphone:'Dictation and voice chat',clipboard:'Copy and paste',terminal:'Computer and user name',hermes:'Choose the next control in a window'}
  const direct=data?.confirm!=='critical'
  return <div className="permissions">
    {error&&<p role="alert">{t('İzinlere erişilemedi. MERGEN’i yeniden başlatıp tekrar dene.','Cannot read permissions. Restart MERGEN and try again.')}</p>}
    {data&&<>
      <div className="modes" role="group" aria-label={t('Çalışma biçimi','How Mergen acts')}>
        <button disabled={busy} aria-pressed={direct} onClick={()=>update('confirm','direct')}><Zap/><b>{t('Doğrudan yap','Act directly')}</b>
          <span>{t('Ne istersen sormadan yapar. Yaptığını “geri al” diyerek geri alabilirsin.','Does what you ask without a prompt. Say “undo” to reverse it.')}</span></button>
        <button disabled={busy} aria-pressed={!direct} onClick={()=>update('confirm','critical')}><ShieldQuestion/><b>{t('Önce sor','Ask first')}</b>
          <span>{t('Kapatma, silme ve değiştirme gibi işlemlerden önce onay ister.','Confirms before closing, deleting or changing things.')}</span></button>
      </div>
      <p>{t('Silinen dosyalar Geri Dönüşüm Kutusu’na gider, düzenlenen dosyanın yedeği alınır ve var olan bir dosyanın üzerine yazılmaz.','Deleted files go to the Recycle Bin, edited files are backed up and existing files are never overwritten.')}</p>
      {tools.map(tool=><label key={tool} className="setting"><span>{toolName(tool,tr)}<small>{hints[tool]}</small></span>
        <select disabled={busy} value={data[tool]} onChange={e=>update(tool,e.target.value)}>
          {['allow','ask','block'].map(mode=><option key={mode} value={mode}>{labels[mode]}</option>)}
        </select>
      </label>)}
      <section className="setting scope">
        <span>{t('Dosya erişimi','File access')}<small>{data.root?data.root.replace(/^\\\\\?\\/,''):t('Masaüstü, Belgeler, İndirilenler, Resimler, Müzik ve Videolar','Desktop, Documents, Downloads, Pictures, Music and Videos')}</small></span>
        {data.root&&<button disabled={busy} onClick={()=>void update('root','')}>{t('Sınırı kaldır','Remove limit')}</button>}
        <button disabled={busy} onClick={choose}>{t('Tek klasörle sınırla','Limit to one folder')}</button>
      </section>
      <details onToggle={e=>{if(e.currentTarget.open)void update()}}>
        <summary>{t('Son işlemler','Recent activity')}</summary>
        {data.history.map(([stamp,tool,action,outcome,status],i)=><p key={i}>{actionName(action,tr)}<small>{toolName(tool,tr)}, {labels[status]||labels[outcome]}, {new Date(stamp*1000).toLocaleString(tr?'tr-TR':'en-US',{dateStyle:'medium',timeStyle:'short'})}</small></p>)}
        {!data.history.length&&<p>{t('Henüz işlem yok.','Nothing yet.')}</p>}
      </details>
      <div className="buttons">
        <button disabled={busy} onClick={()=>{if(confirm(t('İzinler ilk haline dönsün mü?','Restore default permissions?')))void update('reset')}}>{t('Varsayılana dön','Restore defaults')}</button>
        <button disabled={busy} className={data.paused?'primary':'danger'} onClick={()=>update('paused',data.paused?'no':'yes')}>
          {data.paused?<Power/>:<OctagonX/>}{data.paused?t('Araçları aç','Turn tools on'):t('Her şeyi durdur','Stop everything')}
        </button>
      </div>
    </>}
  </div>
}

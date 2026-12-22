import {useEffect,useState} from 'react'
import {stopTools,rpc,toolName,actionName} from './chat'

const tools=['web','files','microphone','clipboard','apps','terminal','hermes','screen'] as const
type Policy=Record<typeof tools[number],string>&{paused:boolean,root:string,history:[number,string,string,string,string][]}

export function Permissions({tr}:{tr:boolean}){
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
      window.dispatchEvent(new CustomEvent('mergen-policy',{detail:next.paused}))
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
  const labels:Record<string,string>=tr?{ok:'Tamamlandı',failed:'Başarısız',stopped:'Kesildi',scope:'Klasör dışında',allow:'Her zaman izin ver',ask:'Her seferinde sor',block:'Engelle',cancel:'Reddedildi',once:'Bir kez izin verildi'}:{ok:'Completed',failed:'Failed',stopped:'Interrupted',scope:'Outside folder',allow:'Always allow',ask:'Ask every time',block:'Block',cancel:'Denied',once:'Allowed once'}
  return <details className="permissions">
    <summary>{tr?'Araçlar ve Yetkiler':'Tools and permissions'}</summary>
    {error&&<p role="alert">{tr?'İzinlere erişilemedi.':'Cannot access permissions.'}</p>}
    {data&&<>
      <button disabled={busy} className={data.paused?'':'danger'} onClick={()=>update('paused',data.paused?'no':'yes')}>
        {data.paused?(tr?'Araçları etkinleştir':'Enable tools'):(tr?'Tüm araçları durdur':'Stop all tools')}
      </button>
      <small>{tr?'Ctrl+Shift+X etkin yanıtı ve kaydı da keser. Kapatma her zaman onay ister. Terminal yalnızca hostname ve whoami çalıştırır.':'Ctrl+Shift+X also cancels replies and recording. Closing an app always requires confirmation. Terminal only supports hostname and whoami.'}</small>
      <section className="scope">
        <b>{tr?'İzinli dosya klasörü':'Allowed file folder'}</b>
        <small>{data.root?data.root.replace(/^\\\\\?\\/,''):(tr?'Klasör sınırı yok':'No folder restriction')}</small>
        <button disabled={busy} onClick={choose}>{tr?'Klasör seç':'Choose folder'}</button>
        {data.root&&<><button disabled={busy} onClick={()=>{if(confirm(tr?'Klasör sınırı kaldırılsın mı?':'Remove folder restriction?'))void update('root','')}}>{tr?'Sınırı kaldır':'Remove limit'}</button>
        <small>{tr?'Yeni dosyaları Dosya ekle ile seç. Alt klasörler dahil. Önceki kopyalar korunur.':'Use Attach for new files. Subfolders are included. Existing copies remain available.'}</small></>}
      </section>
      {tools.map(tool=><label key={tool} className="setting">{toolName(tool,tr)}
        <select disabled={busy} value={data[tool]} onChange={e=>update(tool,e.target.value)}>
          {['allow','ask','block'].map(mode=><option key={mode} value={mode}>{labels[mode]}</option>)}
        </select>
      </label>)}
      <button disabled={busy} onClick={()=>{if(confirm(tr?'İzinler sıfırlansın ve klasör sınırı kaldırılsın mı?':'Reset permissions and clear the folder restriction?'))void update('reset')}}>{tr?'İzinleri sıfırla':'Reset permissions'}</button>
      <details onToggle={e=>{if(e.currentTarget.open)void update()}}>
        <summary>{tr?'İşlem geçmişi':'Activity history'}</summary>
        {data.history.map(([stamp,tool,action,outcome,status],i)=><p key={i}>{toolName(tool,tr)} · {actionName(action,tr)}<small>{new Date(stamp*1000).toLocaleString()} · {labels[outcome]}{status&&' · '+labels[status]}</small></p>)}
        {!data.history.length&&<small>{tr?'Kayıt yok':'No records'}</small>}
      </details>
    </>}
  </details>
}

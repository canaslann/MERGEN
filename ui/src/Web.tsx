import {ExternalLink,Globe2} from 'lucide-react'
import {rpc,type WebResult} from './chat'

export function WebSources({web,tr,ms}:{web:WebResult,tr:boolean,ms?:number}){
  async function openSource(url:string){
    try{
      const {ticket,opened}=await rpc<{ticket:number,opened:boolean}>({op:'webLink',url})
      if(ticket)await rpc({op:'toolResult',ticket,ok:opened})
      if(!opened)throw 'permission'
    }catch{window.alert(tr?'Kaynak açılamadı. Web iznini kontrol et.':'Could not open source. Check web permission.')}
  }
  if(!web.items.length&&!web.official)return null
  if(web.official==='AFAD'&&!web.items.length)return <button className="sourceLink" onClick={()=>void openSource('https://deprem.afad.gov.tr/last-earthquakes.html')}><ExternalLink/>AFAD · {tr?'Son depremleri aç':'Open recent earthquakes'}</button>
  if(!web.items.length)return null
  return <section className="webSources">
    <div><Globe2/>{tr?'Web kaynakları':'Web sources'} · {web.day}
      {web.cached?<small>{tr?'Önbellekten':'Cached'}</small>:ms!==undefined&&<small>{(ms/1000).toFixed(1)} s</small>}
    </div>
    {web.items.map((item,i)=><details key={i}>
      <summary>[{i+1}] {item.title}
        <span>{item.host} · {item.date&&item.date+' · '}{item.page?(tr?'Sayfadan':'Page text'):(tr?'Arama özeti':'Search snippet')}</span>
      </summary>
      <p>{item.text}</p>
      {item.date&&<small>{item.date}</small>}
      {item.url.startsWith('https://')&&<a href={item.url} onClick={e=>{e.preventDefault();void openSource(item.url)}} target="_blank" rel="noopener noreferrer" title={item.url}>
        {item.host}<ExternalLink size={14}/></a>}
    </details>)}
    <small>{tr?'Seçilen alıntıları incelemek için bir kaynağı aç.':'Expand a source to review the selected passages.'}</small>
  </section>
}

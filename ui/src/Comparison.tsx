import {Evidence,matches,SourceSearch} from './Evidence'
import {useState} from 'react'
import {Columns2,X} from 'lucide-react'
import type {Attachment,Comparison,Match} from './chat'
import type {Language} from './languages'

const kinds=['all','different','same','related','single'] as const
const labels={
  tr:{title:'Belge karşılaştırması',all:'Tümü',different:'Farklı değer',same:'Aynı değer',related:'İlgili',single:'Tek belgede',
    empty:'Eşleşme yok',topic:'Konu',saved:'Kayıtlı sonuç',page:'Sayfa',part:'Bölüm',close:'Kapat',
    hint:'Kaynağı görmek için bir hücre seç. Eşleşme bulunamayan bilgi belgede yine de yer alabilir.',
    repeated:'Bu alan için birden fazla ifade var. İlk örnek gösteriliyor.'},
  en:{title:'Document comparison',all:'All',different:'Different',same:'Same',related:'Related',single:'One file',
    empty:'No match',topic:'Topic',saved:'Saved result',page:'Page',part:'Section',close:'Close',
    hint:'Select a cell to inspect its source. Unmatched information may still appear in the file.',
    repeated:'Several entries were found for this field. Showing one example.'}
}

export function ComparisonTable({data,files,language,cached}:{data:Comparison,files:Attachment[],language:Language,cached?:boolean}){
  const [filter,setFilter]=useState<typeof kinds[number]>('all')
  const [source,select]=useState<{cell:Match,col:number}>()
  const t=labels[language]
  const name=source?files[source.col].name:''
  const [query,search]=useState('')
  const rows=data.rows.filter(r=>(filter==='all'||r.kind===filter)&&
    (matches(r.title?.[language==='tr'?0:1]||'',query)||r.cells.some(c=>c&&matches(c.value+' '+c.context,query))))
  return <section className="comparePanel">
    <header><Columns2 size={17}/><b>{t.title}</b><small>{cached?t.saved+' · ':''}{files.length} {language==='tr'?'dosya':'files'}</small></header>
    <div className="matchFilters">{kinds.map(k=>{
      const count=k==='all'?data.rows.length:data.rows.filter(r=>r.kind===k).length
      return count>0?<button key={k} aria-pressed={filter===k} onClick={()=>{setFilter(k);select(undefined)}}>{t[k]} · {count}</button>:null
    })}</div>
    <SourceSearch language={language} query={query} change={q=>{search(q);select(undefined)}} count={rows.length}/>
    <div className="matrix"><table aria-label={t.title}>
      <thead><tr><th>{t.topic}</th>{files.map((f,i)=><th key={f.key} title={f.name}>[{i+1}] {f.name}</th>)}</tr></thead>
      <tbody>{rows.map((r,i)=><tr key={i}>
        <th scope="row">{r.title?.[language==='tr'?0:1]||t.part+' '+(i+1)}
          <small data-kind={r.kind}>{t[r.kind]}</small></th>
        {r.cells.map((cell,col)=><td key={col}>{cell?
          <button aria-pressed={source?.cell===cell} onClick={()=>select(source?.cell===cell?undefined:{cell,col})}>
            <Evidence text={cell.value} query={query}/>{cell.multiple?' *':''}
          </button>:<small>{t.empty}</small>}</td>)}
      </tr>)}</tbody>
    </table></div>
    {source?<div className="matchEvidence">
      <button className="icon" aria-label={t.close} onClick={()=>select(undefined)}><X/></button>
      <b>[{source.col+1}] {name} · {name.toLowerCase().endsWith('.pdf')?t.page+' '+source.cell.page:t.part+' '+source.cell.part}</b>
      <p><Evidence text={source.cell.context} query={query}/></p>
      {source.cell.multiple&&<small>{t.repeated}</small>}
    </div>:<small>{t.hint}</small>}
  </section>
}

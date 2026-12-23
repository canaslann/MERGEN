import {Check,Minus,Undo2,X} from 'lucide-react'
import type {ActionResult} from './actions'

// What MERGEN did on this computer, one line per step.
export function Result({text,actions,undone,undo,pick,offer,tr}:{text:string,offer?:boolean,actions?:ActionResult[],undone?:boolean,undo?:()=>void,pick?:(name:string)=>void,tr:boolean}){
  // Steps are one line each, file lists and contents are blocks.
  const single=text.split('\n').filter(Boolean)
  const lines=single.length===actions?.length?single:text.split(/\n{2,}/).filter(Boolean)
  const paired=!!actions?.length&&actions.length===lines.length
  const suggested=actions?.find(a=>a.suggest?.length)?.suggest
  return <div className="winResult">
    {lines.map((line,i)=>{
      const state=paired?actions[i].status:undefined
      return <div className="step" key={i} data-status={state}>{state==='ok'?<Check/>:state==='fail'?<X/>:state?<Minus/>:null}<p>{line}</p></div>
    })}
    {pick&&suggested&&<div className="picks">{suggested.map(name=><button key={name} onClick={()=>pick(name)}>{name}</button>)}</div>}
    {pick&&offer&&<div className="picks">{(tr?['Evet','Hayır']:['Yes','No']).map(name=><button key={name} onClick={()=>pick(name)}>{name}</button>)}</div>}
    {undo&&!undone&&<button className="undo" onClick={undo}><Undo2/>{tr?'Geri al':'Undo'}</button>}
    {undone&&<small>{tr?'Geri alındı':'Undone'}</small>}
  </div>
}

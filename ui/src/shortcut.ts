// The shortcut that stops everything. Windows numbers: Alt 1, Ctrl 2, Shift 4.
export type Keys=[number,number]
export const standard:Keys=[6,88]
type Press={altKey:boolean,ctrlKey:boolean,shiftKey:boolean,metaKey?:boolean,keyCode:number}
const usable=(k:unknown):k is Keys=>Array.isArray(k)&&k.length===2&&[3,5,6,7].includes(k[0])&&
  (k[1]>=48&&k[1]<=57||k[1]>=65&&k[1]<=90||k[1]>=112&&k[1]<=135)&&!(k[0]===3&&k[1]===77)
/** The pressed combination, if it can be used. Ctrl+Alt+M already opens MERGEN. */
export function pressed(e:Press):Keys|undefined{
  const keys:Keys=[Number(e.altKey)+2*Number(e.ctrlKey)+4*Number(e.shiftKey),e.keyCode]
  return !e.metaKey&&usable(keys)?keys:undefined
}
export function stopKey():Keys{
  try{
    const saved=JSON.parse(localStorage.getItem('mergen.preferences')||'{}')?.stopKey
    return usable(saved)?saved:standard
  }catch{return standard}
}
export const isStopKey=(e:Press)=>pressed(e)?.join()===stopKey().join()
export function keyName([mods,code]:Keys=stopKey(),gap=' + '){
  return [mods&2&&'Ctrl',mods&1&&'Alt',mods&4&&'Shift',code>111?'F'+(code-111):String.fromCharCode(code)].filter(Boolean).join(gap)
}

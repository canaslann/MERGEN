/** Minutes of the day. Windows shows no notifications from the first until the second. */
export type Quiet=[number,number]
export const usualQuiet:Quiet=[23*60,8*60]
const minute=(n:unknown)=>Number.isInteger(n)&&Number(n)>=0&&Number(n)<1440
export const validQuiet=(q:unknown):q is Quiet=>Array.isArray(q)&&q.length===2&&q.every(minute)&&q[0]!==q[1]
/** Hours such as 23:00 to 08:00 continue after midnight. */
export const isQuiet=(at:number,[from,to]:Quiet)=>from<to?at>=from&&at<to:at>=from||at<to
export const clock=(n:number)=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
export function minutes(text:string):number|undefined{
  const m=text.match(/^(\d\d):(\d\d)/),n=m?Number(m[1])*60+Number(m[2]):-1
  return minute(n)?n:undefined
}
export function quietHours():Quiet|undefined{
  try{
    const saved=JSON.parse(localStorage.getItem('mergen.preferences')||'{}')?.quiet
    return validQuiet(saved)?saved:undefined
  }catch{return undefined}
}

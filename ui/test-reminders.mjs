// Reminder sentences and the stop shortcut. Friday, 25 December 2026, 14:00.
import assert from 'node:assert/strict'
import {readReminder,timeName} from './src/reminders.ts'
import {pressed,keyName,isStopKey} from './src/shortcut.ts'
import {readFileSync} from 'node:fs'
const now=new Date(2026,11,25,14,0,0)
const pad=n=>String(n).padStart(2,'0')
const show=(r)=>{
  if(!r)return 'chat'
  if(r.problem)return r.problem
  if(r.list)return 'list'
  const d=new Date(r.reminder.due)
  return pad(d.getDate())+'.'+pad(d.getMonth()+1)+' '+pad(d.getHours())+':'+pad(d.getMinutes())+(d.getSeconds()?':'+pad(d.getSeconds()):'')+(r.reminder.daily?' daily':'')+' '+r.reminder.title
}
let failed=0
const check=(text,expected,at=now)=>{
  const got=show(readReminder(text,at)).trim()
  if(got!==expected){failed++;console.error('✗ '+text+'\n    expected '+expected+'\n    got      '+got)}
}
for(const line of readFileSync(new URL('../tests/reminders.txt',import.meta.url),'utf8').split(/\r?\n/)){
  if(!line.trim()||line.startsWith('#'))continue
  const [text,expected]=line.split(' => ')
  check(text,expected.trim())
}
const night=new Date(2026,11,26,0,30),late=new Date(2026,11,25,23,0)
check("Gece 1'de hatırlat",'26.12 01:00',night)
check("Bu gece 3'te uyandır beni",'26.12 03:00 Uyanma vakti',late)
check("Saat 9'da hatırlat",'26.12 09:00',late)
check('Yarım saat sonra uyar beni','26.12 01:00',night)
assert.equal(failed,0,failed+' reminder sentences read wrongly')
assert.equal(timeName(new Date(2026,11,25,15,42).getTime(),true,now),'bugün 15:42')
assert.equal(timeName(new Date(2026,11,26,9,0).getTime(),true,now),'yarın 09:00')
assert.match(timeName(new Date(2026,11,28,9,0).getTime(),true,now),/28 Aralık Pazartesi 09:00/)
assert.match(timeName(new Date(2026,11,26,21,0).getTime(),false,now),/tomorrow at 0?9:00\sPM/)
const key=(keyCode,...held)=>({keyCode,altKey:held.includes('alt'),ctrlKey:held.includes('ctrl'),shiftKey:held.includes('shift')})
assert.deepEqual(pressed(key(88,'ctrl','shift')),[6,88])
for(const k of [key(88,'ctrl'),key(88),key(17,'ctrl','shift'),key(27,'ctrl','shift'),key(77,'ctrl','alt')])assert.equal(pressed(k),undefined)
assert.equal(keyName([6,88]),'Ctrl + Shift + X')
assert.equal(keyName([3,123],'+'),'Ctrl+Alt+F12')
assert.ok(isStopKey(key(88,'ctrl','shift')))
globalThis.localStorage={getItem:()=>'{"stopKey":[3,81]}'}
assert.ok(isStopKey(key(81,'ctrl','alt'))&&!isStopKey(key(88,'ctrl','shift')))
globalThis.localStorage={getItem:()=>'{"stopKey":[2,67]}'}
assert.equal(keyName(),'Ctrl + Shift + X')
console.log('Reminder sentences and stop key passed')

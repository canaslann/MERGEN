// Remove display-only markup. Numbers, dates and units are written out by the
// voice helper. The original text stays in the conversation.
export function speechText(answer:string,lang:string){
  const plain=answer.replace(/```[\s\S]*?(?:```|$)/g,lang==='tr'?' Kod sohbette. ':' Code is in the chat. ')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g,'$1')
    .replace(/^\s*\|?[\s:|-]+\|\s*$/gm,' ')
    .replace(/https?:\/\/\S+|\[\d+\]/g,' ')
    .replace(/^\s*(?:[-+*>]|#{1,6}|\d{1,2}[.)])\s+/gm,'')
    .replace(/[*_#`]/g,'').replace(/\|/g,', ')
    .replace(/\n+/g,'\n').replace(/([^.!?:…\s])\s*\n/g,'$1. ').replace(/\s+/g,' ').trim()
  return plain.replace(/\s*·\s*/g,', ').replace(/([.!?]), /g,'$1 ').replace(/(?:,\s*)+,/g,',').replace(/,\s*([.!?])/g,'$1').replace(/^[,.\s]+/,'')
}

const turkish=/[çğıİöşü]|\b(?:ve|bir|bu|ile|ben|olan|merhaba|ancak|bugun|kadar|var|yok|evet|tamam|selam)\b/gi
const english=/\b(?:the|is|are|you|your|this|hello|and|of|to|it|for|yes|okay|sure)\b/gi
export function languageOf(text:string,fallback:'tr'|'en'):'tr'|'en'{
  const tr=text.match(turkish)?.length||0,en=text.match(english)?.length||0
  return tr===en?fallback:tr>en?'tr':'en'
}

const short=/(?:^|\s)(?:Dr|Prof|Doç|Sn|vb|vs|örn|bkz|Mr|Mrs|Ms|e\.g|i\.e|etc|No)\.$/i
// Cut a growing answer into sentences, so speech can start with the first one.
export class Sentences{
  private at=0
  constructor(private lang:'tr'|'en'){}
  // Return the sentences that are complete. `last` also returns the remainder.
  take(answer:string,last=false){
    const ready:string[]=[]
    for(;;){
      const rest=answer.slice(this.at)
      if(!rest.trim())break
      // Never read half a code block or table aloud.
      if((rest.match(/```/g)?.length||0)%2&&!last){
        const before=rest.slice(0,rest.indexOf('```'))
        if(!before.trim())break
        const cut=this.end(before+' ',true)
        this.push(ready,rest.slice(0,cut));this.at+=cut
        continue
      }
      if(rest.trimStart().startsWith('```')){
        const close=rest.indexOf('```',rest.indexOf('```')+3)
        const cut=close<0?rest.length:close+3
        this.push(ready,rest.slice(0,cut));this.at+=cut
        continue
      }
      const cut=this.end(rest,last)
      if(!cut)break
      this.push(ready,rest.slice(0,cut));this.at+=cut
    }
    return ready
  }
  private push(ready:string[],raw:string){
    const text=speechText(raw,this.lang)
    if(!/[\p{L}\p{N}]/u.test(text))return
    for(const part of speechParts(text))ready.push(part)
  }
  private end(rest:string,last:boolean){
    const edge=/[.!?…]+["'”’)\]]*(?=\s)|\n+/g
    for(let m=edge.exec(rest);m;m=edge.exec(rest)){
      const cut=m.index+m[0].length
      const head=rest.slice(0,cut)
      if(short.test(head)||/(?:^|\s)\d{1,3}\.$/.test(head))continue
      // Join a very short opener with the sentence after it.
      if(head.trim().length<9&&!head.includes('\n')&&(!last||rest.slice(cut).trim()))continue
      return cut
    }
    return last?rest.length:0
  }
}

export function speechParts(text:string){
  const parts:string[]=[]
  let rest=text.trim()
  while(rest){
    let length=rest.length
    if(length>240){
      const slice=rest.slice(0,241)
      const end=Math.max(slice.lastIndexOf('. '),slice.lastIndexOf('? '),slice.lastIndexOf('! '))
      const pause=Math.max(slice.lastIndexOf(', '),slice.lastIndexOf('; '),slice.lastIndexOf(': '))
      length=end>=65?end+1:pause>=65?pause+1:slice.lastIndexOf(' ')
      if(length<1)length=240
      if(/[\uD800-\uDBFF]$/.test(rest.slice(0,length)))length--
    }
    parts.push(rest.slice(0,length))
    rest=rest.slice(length).trim()
  }
  return parts
}

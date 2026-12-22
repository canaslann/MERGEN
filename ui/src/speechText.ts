// Remove display-only markup. Keep the original text in the conversation.
export function speechText(answer:string,lang:string){
  let plain=answer.replace(/```[\s\S]*?```/g,lang==='tr'?' Kod sohbette. ':' Code is in the chat. ')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g,'$1')
    .replace(/https?:\/\/\S+|[*#_`]|\[\d+\]|^\s*[-+>]\s+|\|/gm,' ')
    .replace(/\n+/g,'\n').replace(/([^.!?\s])\n/g,'$1. ').replace(/\s+/g,' ').trim()
  if(lang==='tr'){
    plain=plain.replace(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/g,(all,day,month,year)=>{
      const name=['','Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'][Number(month)]
      return name?Number(day)+' '+name+' '+year:all
    }).replace(/\b(\d\d):(\d\d)(?::\d\d)? TS\b/g,'saat $1:$2')
      .replace(/\b(?:ML|Mw|MW|Md)\s+(\d+)[.,](\d+)\b/g,'$1 virgül $2 büyüklüğünde')
      .replace(/(\d)\.(\d+)\s*km\b/g,'$1 virgül $2 kilometre')
      .replace(/\bkm\b/g,'kilometre').replace(/\bMERGEN\b/g,'Mergen').replace(/\bAFAD\b/g,'Afad')
  }
  return plain.replace(/\s*·\s*/g,', ').replace(/([.!?]), /g,'$1 ')
}

export function speechParts(text:string){
  const parts:string[]=[]
  let rest=text.trim()
  while(rest){
    let length=rest.length
    if(length>320){
      const slice=rest.slice(0,321)
      const end=Math.max(slice.lastIndexOf('. '),slice.lastIndexOf('? '),slice.lastIndexOf('! '))
      length=end>=65?end+1:slice.lastIndexOf(' ')
      if(length<1)length=320
      if(/[\uD800-\uDBFF]$/.test(rest.slice(0,length)))length--
    }
    parts.push(rest.slice(0,length))
    rest=rest.slice(length).trim()
  }
  return parts
}

import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {plan,needsPlanner} from './src/intent.ts'
for(const {text,action} of JSON.parse(readFileSync(new URL('../tests/routing.json',import.meta.url),'utf8'))){
  const steps=plan(text)
  assert.equal(steps?steps[0]?.op||'unclear':'chat',action,text)
  if(action==='chat')assert.equal(needsPlanner(text),false,text)
}
assert.deepEqual(plan("Masaüstünde Projeler adında bir klasör oluştur ve Not Defteri'ni aç"),[
  {op:'createFolder',path:'Projeler',desktop:true},{op:'openApp',app:'Not Defteri'}])
for(const [input,op,app] of [
  ["MERGEN, Discord'u açabilir misin?",'openApp','Discord'],
  ["Spotify'ı açmanı istiyorum",'openApp','Spotify'],
  ['Spotify uygulamasını aç','openApp','Spotify'],
  ['Visual Studio Code aç','openApp','Visual Studio Code'],
  ['microsoft edge i kapat','closeApp','microsoft edge'],
  ['Epic Gamesi kapat','closeApp','Epic Gamesi'],
  ['Epic gamesi kapat','closeApp','Epic gamesi'],
  ["Edge'i kapatır mısın?",'closeApp','Edge'],
  ['Edge tarayıcısını kapat','closeApp','Edge'],
  ['Google Chrome kapat','closeApp','Google Chrome'],
  ["Discord'u açar mısın?",'openApp','Discord'],
  ["Steam’i kapat",'closeApp','Steam'],
  ['Launch Adobe Photoshop','openApp','Adobe Photoshop'],
  ['Close Firefox','closeApp','Firefox'],
])assert.deepEqual(plan(input),[{op,app}],input)
for(const input of ['Chrome açma','Not Defteri nasıl açılır?', 'How to open Paint', 'Sakın Spotify aç', 'What is a folder?', '“Chrome aç”'])assert.equal(plan(input),undefined,input)
assert.deepEqual(plan('Not Defteri aç ve bilinmeyen bir iş yap'),[])
for (const [input,op] of [
  ['Create a folder called Plans on my desktop','createFolder'],
  ['notlar.txt dosyasına "Selam ve merhaba" yaz','editText'],
  ['Arşiv/not.txt dosyasını oku','readText'],
  ['not.txt dosyasını geri dönüşüm kutusuna gönder','recycleDocument'],
  ['dosyaları listele','listFolder'],['terminalde hostname çalıştır','terminalInfo'],
  ['not.txt dosyasını Arşiv klasörüne taşı','moveDocument']
])assert.equal(plan(input)?.[0]?.op,op,input)
assert.deepEqual(plan("Spotify'ı ve Discord'u aç")?.map(s=>s.app),['Spotify','Discord'])
assert.deepEqual(plan('Open Notepad and Calculator')?.map(s=>s.app),['Notepad','Calculator'])
assert.equal(plan('Masaüstümde Rapor adında bir metin dosyası oluştur')?.[0]?.path,'Rapor.txt')
for(const prompt of ['masaüstüne boş dosya aç','Masaüstüme yeni bir dosya oluştur','Masaüstünde boş bir metin belgesi oluşturur musun?', 'Masa üstüne bir tane boş dosya aç','create an empty file on my desktop','masaustune bos dosya ac','Boş dosya masaüstüne aç']){
  const step=plan(prompt)?.[0]
  assert.ok(step?.desktop && step.unnamed && step.op==='createText' && step.content==='',prompt)
}
assert.equal(plan('masaüstüne bir klasör aç')?.[0]?.op,'createFolder')
assert.equal(plan('Masaüstüne Deneme adında boş bir dosya aç')?.[0]?.path,'Deneme.txt')
assert.equal(plan("Masaüstünde Projeler/test.txt dosyasının adını Sunum yap")?.[0]?.to,"Projeler/Sunum.txt")
assert.equal(plan("rename Workshop/Old.txt to New.txt")?.[0]?.to,"Workshop/New.txt")
assert.equal(plan('Masaüstünde yeni bir dosya oluştur ve içine "Süt ve ekmek" yaz')?.[0]?.content,'Süt ve ekmek')
assert.equal(plan('Masaüstünde Örnek adında bir dosya oluştur ve içine "İlk not" yaz')?.[0]?.path,'Örnek.txt')
console.log('Intent checks passed')

for(const prompt of ['Bilgisayar adımı ve kullanıcı adımı birlikte göster',
  'Masaüstümde Dersler isimli bir klasör hazırlayabilir misin?',
  'Can you show my username and computer name?']){
  assert.equal(needsPlanner(prompt),true)
  assert.ok(!plan(prompt)?.length)
}
for(const prompt of ['Masaüstünde nasıl klasör oluştururum?', 'Explain how to open Notepad',
  'Do not open Paint', 'Masaüstü dosyalarını sil', 'Merhaba']){
  assert.equal(needsPlanner(prompt),false)
}

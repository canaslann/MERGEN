export type Language = 'tr' | 'en'
export const labels = { tr: 'Türkçe', en: 'English' }
const tr = {
  historyError:'Yerel sohbet kaydına erişilemedi.',menu:'Kenar çubuğu', newChat:'Yeni sohbet', search:'Sohbetlerde ara', private:'Gizli sohbet',
  library:'İstem kitaplığı', history:'Son sohbetler', empty:'Henüz sohbet yok', settings:'Ayarlar',
  local:'Yerel', model:'Yerel model', device:'Bu cihazda', hello:'Merhaba', subtitle:'Bugün sana nasıl yardımcı olabilirim?',
  privateInfo:'Bu sohbet geçmişe kaydedilmez. Sohbetten çıktığında mesajlar silinir.',
  leave:'Gizli sohbetten çık', placeholder:'MERGEN’e bir şey sor…', send:'Gönder', stop:'Durdur',
  fileQuestion:'Dosya sorunu 480 UTF-8 baytını geçmeyecek şekilde kısalt.',invalidFile:'Bu ek okunamadı. Dosyayı tekrar ekle.',
  interface:'Arayüz dili', name:'Görünen ad', close:'Kapat', done:'Tamam', cancel:'Vazgeç', remove:'Sil',
  confirm:'Bu sohbet silinsin mi?', irreversible:'Sohbet bu cihazdan kalıcı olarak silinecek.',
  noMatch:'Eşleşen sohbet yok.', copy:'Kopyala', copied:'Kopyalandı', loading:'Yanıt hazırlanıyor…',
  storage:'Normal sohbetler bu tarayıcıda saklanır. Komut satırındaki sohbetler ayrı tutulur.',
  offline:'Mesajların bu bilgisayarda işlenir. Model ilk mesajla yüklenir ve üç dakika kullanılmazsa kapatılır.',
  permission:'Araç izni verilmedi veya işlem iptal edildi.',engine:'Modelden yanıt alınamadı. Açık bir MERGEN oturumu varsa kapat ve qwen-fast modelinin kurulu olduğunu kontrol et.',
  length:'Mesaj çok uzun. Lütfen kısaltıp tekrar gönder.',
  busy:'Model başka bir sohbete yanıt veriyor. Biraz sonra tekrar dene.',
  saveError:'Tarayıcıya kaydedilemedi. Depolama izinlerini ve boş alanı kontrol et.',
  network:'Yerel sunucuya ulaşılamadı. MERGEN UI penceresinin açık olduğunu kontrol et.',
  limit:'Yanıt uzunluk sınırına ulaştı.', you:'Sen', prompts:'Öneriler', tools:'Araçlar',
  starters:[
    ['Fikir üret','Bir hafta sonunda geliştirebileceğim üç yaratıcı proje fikri öner.'],
    ['Kod yaz','Python ile basit bir geri sayım sayacı yaz ve nasıl çalıştığını açıkla.'],
    ['Metin yaz','Kısa ve samimi bir davet mesajı yaz. Etkinlik detayları şöyle: '],
    ['Çeviri yap','Aşağıdaki metni doğal bir İngilizceyle çevir: '],
    ['Özetle','Bu metnin ana fikrini ve üç önemli noktasını özetle: '],
    ['Plan oluştur','Haftalık bir çalışma planı hazırlamama yardım et. Önce hedeflerimi sor.']
  ]
}
const en: typeof tr = {
  historyError:'Could not access local chat history.',menu:'Toggle sidebar', newChat:'New chat', search:'Search chats', private:'Private chat',
  library:'Prompt library', history:'Recent chats', empty:'No chats yet', settings:'Settings',
  local:'Local', model:'Local model', device:'On this device', hello:'Hello', subtitle:'How can I help you today?',
  privateInfo:'This chat stays out of your history. Messages disappear when you leave.',
  leave:'Exit private chat', placeholder:'Ask MERGEN anything…', send:'Send', stop:'Stop',
  fileQuestion:'Shorten the file question to 480 UTF-8 bytes or less.',invalidFile:'Could not read the attachment. Please attach it again.',
  interface:'Interface language', name:'Display name', close:'Close', done:'Done', cancel:'Cancel', remove:'Delete',
  confirm:'Delete this chat?', irreversible:'This permanently removes the conversation from this device.',
  noMatch:'No matching chats.', copy:'Copy', copied:'Copied', loading:'Preparing a reply…',
  storage:'Regular chats are saved in this browser, separately from your command-line chats.',
  offline:'Messages are processed on this computer. The model loads with your first message and unloads after three idle minutes.',
  permission:'Tool access denied or canceled.',engine:'The model could not respond. Close any other MERGEN session and check that qwen-fast is installed.',
  length:'Your message is too long. Shorten it and try again.',
  busy:'The model is answering another chat. Please try again shortly.',
  saveError:'Could not save in this browser. Check storage permissions and free space.',
  network:'Local server unavailable. Check that the MERGEN UI window is running.',
  limit:'Reply length limit reached.', you:'You', prompts:'Suggestions', tools:'Tools',
  starters:[
    ['Brainstorm','Suggest three creative projects I could build in a weekend.'],
    ['Write code','Write a simple countdown timer in Python and explain how it works.'],
    ['Draft a text','Write a short, friendly invitation. Here are the details of the event: '],
    ['Translate','Translate the following into natural Turkish: '],
    ['Summarize','Summarize the main idea and three key points of this text: '],
    ['Make a plan','Help me make a weekly study plan. Ask about my goals first.']
  ]
}
export const languages = {tr, en}

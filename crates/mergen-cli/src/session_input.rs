use std::io;
use std::sync::{mpsc::Receiver, Mutex, OnceLock};

/// The desktop worker reads its pipe on another thread, so a cancel request
/// arrives while a reply is still being written.
static LINES: OnceLock<Mutex<Receiver<String>>> = OnceLock::new();

#[allow(dead_code)] // Used by the desktop worker only.
pub fn use_lines(lines: Receiver<String>) {
    let _ = LINES.set(Mutex::new(lines));
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Command {
    Status,
    New,
    List,
    Open,
    Transcript,
    Private,
    LeavePrivate,
    Remember,
    Automatic,
    Memories,
    /// A sentence about the memory, answered by mergen_core::memory_commands.
    Natural,
    Forget,
    Delete,
    Clear,
    Help,
    Exit,
}

struct Entry {
    command: Command,
    names: &'static [&'static str],
    description: &'static str,
}

const COMMANDS: &[Entry] = &[
    Entry {
        command: Command::Status,
        names: &["/durum", "/status"],
        description: "Hafıza ve yanıt süresi",
    },
    Entry {
        command: Command::New,
        names: &["/yeni", "/new"],
        description: "Yeni kayıtlı sohbet başlat",
    },
    Entry {
        command: Command::List,
        names: &["/geçmiş", "/gecmis", "/list"],
        description: "Kayıtlı sohbetleri listele",
    },
    Entry {
        command: Command::Open,
        names: &["/aç", "/ac", "/open"],
        description: "Bir sohbete devam et",
    },
    Entry {
        command: Command::Transcript,
        names: &["/oku", "/read"],
        description: "Açık sohbetin tüm mesajlarını göster",
    },
    Entry {
        command: Command::Private,
        names: &["/gizli", "/private"],
        description: "Kaydetmeden yeni sohbet başlat",
    },
    Entry {
        command: Command::Automatic,
        names: &["/otomatik", "/auto"],
        description: "Otomatik hafızayı aç veya kapat",
    },
    Entry {
        command: Command::Remember,
        names: &["/hatırla", "/hatirla", "/remember"],
        description: "Kişisel bilgi ekle veya güncelle",
    },
    Entry {
        command: Command::Memories,
        names: &["/hafıza", "/hafiza", "/memory"],
        description: "Kişisel bilgileri göster",
    },
    Entry {
        command: Command::Forget,
        names: &["/unut", "/forget"],
        description: "Kişisel bilgiyi sil",
    },
    Entry {
        command: Command::Delete,
        names: &["/sil", "/delete"],
        description: "Bir sohbeti seç ve sil",
    },
    Entry {
        command: Command::Clear,
        names: &["/temizle", "/clear"],
        description: "Açık sohbeti temizle",
    },
    Entry {
        command: Command::Help,
        names: &["/yardım", "/yardim", "/help"],
        description: "Tüm komutları göster",
    },
    Entry {
        command: Command::Exit,
        names: &["/çık", "/cik", "/çıkış", "/cikis", "/exit", "/quit"],
        description: "Oturumu kapat",
    },
];

pub fn parse(text: &str) -> Option<Command> {
    if text == "/" {
        return Some(Command::Help);
    }
    // Only complete, unambiguous phrases trigger local actions. Never
    // infer deletion or a privacy downgrade from words in a longer message.
    if !text.starts_with('/') {
        let lower = text
            .trim_end_matches(['.', '!', '?'])
            .replace('İ', "i")
            .to_lowercase()
            .replace('ı', "i")
            .replace('ç', "c")
            .replace('ş', "s")
            .replace('ö', "o")
            .replace('ğ', "g");
        let phrase = lower
            .trim()
            .trim_start_matches("please ")
            .trim_start_matches("lütfen ")
            .trim_end_matches(" please")
            .trim_end_matches(" lütfen");
        return match phrase {
            "yeni sohbet"
            | "yeni sohbet baslat"
            | "yeni sohbet ac"
            | "yeni sohbet acalim"
            | "yeni bir sohbet baslatalim"
            | "yeni sohbet baslatalim"
            | "yeni sohbete gec"
            | "yeni bir sohbet baslat"
            | "yeni bir sohbet ac"
            | "yeni bir sohbete gecelim"
            | "start a new chat"
            | "let's start a new chat"
            | "start a new conversation"
            | "new chat" => Some(Command::New),
            "gizli moda gec"
            | "gizli sohbete gec"
            | "gizli sohbet baslat"
            | "gizli konusalim"
            | "go private"
            | "start a private chat"
            | "switch to private mode" => Some(Command::Private),
            "gizli moddan cik" | "kayitli moda don" | "exit private mode"
            | "leave private mode" => Some(Command::LeavePrivate),
            "sohbetlerimi listele"
            | "sohbetlerimi goster"
            | "eski sohbetlerimi goster"
            | "sohbet gecmisimi goster"
            | "show my conversations"
            | "list my chats"
            | "show my chats"
            | "show my chat history" => Some(Command::List),
            "benim hakkimda neler biliyorsun"
            | "hakkimda ne biliyorsun"
            | "hakkimda neler biliyorsun"
            | "benim hakkimda ne biliyorsun"
            | "benimle ilgili ne hatirliyorsun"
            | "hafizani goster"
            | "what do you know about me"
            | "what do you remember about me" => Some(Command::Memories),
            _ => mergen_core::memory_commands::parse(text).map(|_| Command::Natural),
        };
    }
    COMMANDS
        .iter()
        .find(|entry| entry.names.contains(&text))
        .map(|entry| entry.command)
}

pub fn help() {
    println!("{}", crate::documents::HELP);
    for entry in COMMANDS {
        println!(
            "  {:<10} {}  ({})",
            entry.names[0],
            entry.description,
            entry.names[1..].join(", ")
        );
    }
    println!();
}

pub fn read_line(line: &mut String) -> io::Result<bool> {
    if let Some(lines) = LINES.get() {
        return Ok(match lines.lock().unwrap().recv() {
            Ok(text) => {
                line.push_str(&text);
                true
            }
            Err(_) => false,
        });
    }
    #[cfg(windows)]
    {
        use std::io::IsTerminal;
        if io::stdin().is_terminal() && io::stdout().is_terminal() {
            return console::read(line);
        }
    }
    Ok(io::stdin().read_line(line)? != 0)
}

#[cfg(any(windows, test))]
fn matching(query: &str) -> Vec<&'static Entry> {
    COMMANDS
        .iter()
        .filter(|entry| entry.names.iter().any(|name| name.starts_with(query)))
        .collect()
}

#[cfg(windows)]
mod console {
    use super::*;
    use std::{io::Write, os::windows::io::AsRawHandle};
    use windows_sys::Win32::{
        Foundation::{HANDLE, WAIT_OBJECT_0},
        System::{
            Console::*,
            Threading::{WaitForSingleObject, INFINITE},
        },
    };

    fn check(ok: i32) -> io::Result<()> {
        if ok == 0 {
            Err(io::Error::last_os_error())
        } else {
            Ok(())
        }
    }

    // Peek before delegating regular messages to Windows' own line editor.
    // Only the command picker consumes individual key presses.
    fn key(input: HANDLE, peek: bool) -> io::Result<(u16, u16)> {
        loop {
            let mut record = INPUT_RECORD::default();
            let mut count = 0;
            // SAFETY: stdin is a live console handle and each API receives space for one record.
            unsafe {
                if peek {
                    if WaitForSingleObject(input, INFINITE) != WAIT_OBJECT_0 {
                        return Err(io::Error::last_os_error());
                    }
                    check(PeekConsoleInputW(input, &mut record, 1, &mut count))?;
                } else {
                    check(ReadConsoleInputW(input, &mut record, 1, &mut count))?;
                }
                if count == 0 {
                    continue;
                }
                if record.EventType == KEY_EVENT as u16 {
                    let event = record.Event.KeyEvent;
                    let code = event.wVirtualKeyCode;
                    // Shift/AltGr can precede '/' on a Turkish keyboard.
                    if event.bKeyDown != 0 && !matches!(code, 0x10..=0x12 | 0xA0..=0xA5) {
                        return Ok((code, event.uChar.UnicodeChar));
                    }
                }
                if peek {
                    check(ReadConsoleInputW(input, &mut record, 1, &mut count))?;
                }
            }
        }
    }

    fn info(out: HANDLE) -> io::Result<CONSOLE_SCREEN_BUFFER_INFO> {
        let mut state = CONSOLE_SCREEN_BUFFER_INFO::default();
        // SAFETY: stdout is a console, and state is valid for the call.
        check(unsafe { GetConsoleScreenBufferInfo(out, &mut state) })?;
        Ok(state)
    }

    fn position(out: HANDLE, x: i16, y: i16) -> io::Result<()> {
        // SAFETY: the console checks coordinates against its current dimensions.
        check(unsafe { SetConsoleCursorPosition(out, COORD { X: x, Y: y }) })
    }

    pub fn read(line: &mut String) -> io::Result<bool> {
        let input = io::stdin().as_raw_handle();
        let out = io::stdout().as_raw_handle();
        loop {
            if key(input, true)?.1 != b'/' as u16 {
                return Ok(io::stdin().read_line(line)? != 0);
            }
            let origin = info(out)?;
            let rows = COMMANDS.len() as i16 + 1;
            if origin.dwSize.X < 24 || origin.srWindow.Bottom - origin.srWindow.Top < rows {
                return Ok(io::stdin().read_line(line)? != 0);
            }
            key(input, false)?;
            let mut query = String::from("/");
            let mut selected = 0;
            // Reserve space first so an initial scroll at the bottom is accounted for.
            let mut stdout = io::stdout().lock();
            write!(stdout, "{}", "\n".repeat(rows as usize))?;
            stdout.flush()?;
            let top = info(out)?.dwCursorPosition.Y - rows;
            let x = origin.dwCursorPosition.X;
            let width = origin.dwSize.X as usize - 1;
            let mut chosen = None;
            loop {
                let entries = matching(&query);
                let mut lines = vec![String::new(); rows as usize];
                for (i, entry) in entries.iter().enumerate() {
                    let mark = if i == selected { ">" } else { " " };
                    lines[i] = format!(" {mark} {:<10} {}", entry.names[0], entry.description);
                }
                if entries.is_empty() {
                    lines[0] = "   Komut bulunamadı".into();
                }
                lines[rows as usize - 1] = "   ↑ ↓ Seç   Enter Uygula   Esc Kapat".into();
                position(out, x, top)?;
                let room = width.saturating_sub(x as usize);
                write!(stdout, "{query:<room$}")?;
                for text in lines {
                    write!(stdout, "\r\n{text:<width$.width$}")?;
                }
                stdout.flush()?;
                position(out, x + query.chars().count() as i16, top)?;
                let (code, unit) = key(input, false)?;
                let n = entries.len();
                match code {
                    0x1b => break,
                    0x08 if query == "/" => break,
                    0x08 => {
                        query.pop();
                        selected = 0;
                    }
                    0x26 if n > 0 => selected = (selected + n - 1) % n,
                    0x28 | 0x09 if n > 0 => selected = (selected + 1) % n,
                    0x0d if n > 0 => {
                        chosen = Some(entries[selected].names[0]);
                        break;
                    }
                    _ => {
                        if let Some(c) = char::from_u32(unit as u32).filter(|c| c.is_alphabetic()) {
                            if query.chars().count() < room.min(16) {
                                query.push(c.to_ascii_lowercase());
                                selected = 0;
                            }
                        }
                    }
                }
            }
            position(out, x, top)?;
            write!(stdout, "{}", " ".repeat(width.saturating_sub(x as usize)))?;
            for _ in 0..rows {
                write!(stdout, "\r\n{:width$}", "")?;
            }
            stdout.flush()?;
            position(out, x, top)?;
            if let Some(name) = chosen {
                writeln!(stdout, "{name}")?;
                line.push_str(name);
                return Ok(true);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_phrases_do_not_hijack_longer_messages() {
        assert_eq!(parse("Gizli moda geç."), Some(Command::Private));
        assert_eq!(parse("Gizli moddan çık."), Some(Command::LeavePrivate));
        assert_eq!(parse("Gizli moddan çıkma."), None);
        assert_eq!(parse("Please start a new chat"), Some(Command::New));
        assert_eq!(
            parse("What do you remember about me?"),
            Some(Command::Memories)
        );
        assert_eq!(parse("Yeni sohbet başlat deyince ne oluyor?"), None);
        assert_eq!(parse("Delete my chats"), None);
        assert_eq!(parse("Unutma, sınavım 12 Ocak'ta"), Some(Command::Natural));
        assert_eq!(parse("How do computers remember things?"), None);
    }

    #[test]
    fn all_commands_and_aliases_share_the_same_menu() {
        assert_eq!(matching("/").len(), COMMANDS.len());
        for entry in COMMANDS {
            for name in entry.names {
                assert_eq!(parse(name), Some(entry.command));
                assert_eq!(matching(name)[0].command, entry.command);
            }
        }
        assert_eq!(parse("/"), Some(Command::Help));
        assert_eq!(parse("a/b"), None);
    }

    #[test]
    fn menu_filters_without_duplicate_aliases() {
        assert_eq!(matching("/ç").len(), 1);
        assert_eq!(matching("/ya")[0].command, Command::Help);
        assert_eq!(matching("/t")[0].command, Command::Clear);
        assert_eq!(matching("/hat")[0].command, Command::Remember);
        assert_eq!(matching("/haf")[0].command, Command::Memories);
        assert_eq!(matching("/un")[0].command, Command::Forget);
        assert_eq!(matching("/c").len(), 2);
        assert!(matching("/foo").is_empty());
    }
}

mod documents;
mod model_commands;
mod recall;
mod saved_chats;
mod session_input;

use mergen_core::Command;
use std::{env, ffi::OsString, io, process::ExitCode};

fn main() -> ExitCode {
    let args: Vec<OsString> = env::args_os().skip(1).collect();
    if matches!(
        args.first().and_then(|arg| arg.to_str()),
        Some("oturum" | "session")
    ) {
        let mut values = &args[1..];
        let private = matches!(
            values.first().and_then(|s| s.to_str()),
            Some("--gizli" | "--private")
        );
        if private {
            values = &values[1..];
        }
        let id = match values {
            [] => None,
            [id] if id.to_str().is_some() => id.to_str().map(str::to_owned),
            _ => {
                eprintln!("Kullanım: mergen oturum [--gizli] [model-id]");
                return ExitCode::from(2);
            }
        };
        return print_result(model_commands::Action::Session(id, private).execute());
    }
    if matches!(
        args.first().and_then(|s| s.to_str()),
        Some("sohbet" | "chat")
    ) {
        let (prompt, id) = match &args[1..] {
            [msg] => (msg, None),
            [msg, id] if id.to_str().is_some() => (msg, id.to_str().map(str::to_owned)),
            _ => {
                eprintln!("Kullanım: mergen sohbet \"mesaj\" [model-id]");
                return ExitCode::from(2);
            }
        };
        let Some(text) = prompt.to_str().filter(|s| !s.trim().is_empty()) else {
            eprintln!("Geçerli bir mesaj girin.");
            return ExitCode::from(2);
        };
        return print_result(model_commands::Action::Chat(id, text.into()).execute());
    }
    if args
        .first()
        .and_then(|arg| arg.to_str())
        .is_some_and(|arg| arg.eq_ignore_ascii_case("model"))
    {
        return match model_commands::Action::parse(&args[1..]) {
            Some(action) => print_result(action.execute()),
            None => {
                eprintln!("Geçersiz model komutu. Kullanım için: mergen model help");
                ExitCode::from(2)
            }
        };
    }
    let command = match args.as_slice() {
        [] => Some(Command::Help),
        [arg] => arg.to_str().and_then(Command::parse),
        _ => None,
    };

    match command {
        Some(Command::Status) => print_result(model_commands::manager().and_then(|manager| {
            let registry = manager.snapshot()?;
            Ok(format!(
                "{}\n{}",
                Command::Status.execute(),
                model_commands::summary(&registry)
            ))
        })),
        Some(command) => print_result(Ok(command.execute())),
        None => {
            eprintln!("Geçersiz komut. Komut listesi için 'mergen yardım' yaz.");
            ExitCode::from(2)
        }
    }
}

fn print_result(result: io::Result<String>) -> ExitCode {
    match result {
        Ok(output) => {
            println!("{output}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("Model Manager error: {error}");
            ExitCode::from(1)
        }
    }
}

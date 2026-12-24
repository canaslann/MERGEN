//! Local commands shared by the CLI and future desktop clients.

mod action_claims;
mod auto_memory;
pub mod memory_commands;
mod opt_out;
mod reply_language;
mod tokens;
pub use auto_memory::{keys as folded_words, plain_facts};
pub use opt_out::{acknowledgement, off_the_record, without_request};
pub use tokens::estimate as estimate_tokens;
pub mod history;
pub mod lifecycle;
pub mod model_manager;
pub mod model_runtime;
pub mod ollama_engine;
pub mod tasks;

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, PartialEq, Eq)]
pub enum Command {
    Help,
    Status,
    Version,
}

impl Command {
    pub fn parse(input: &str) -> Option<Self> {
        match input.trim().to_lowercase().as_str() {
            "help" | "yardım" | "yardim" | "--help" | "-h" => Some(Self::Help),
            "status" | "durum" => Some(Self::Status),
            "version" | "sürüm" | "surum" | "--version" | "-v" => Some(Self::Version),
            _ => None,
        }
    }

    pub fn execute(&self) -> String {
        match self {
            Self::Help => "MERGEN komutları\n  durum   Çekirdek ve model durumu\n  sürüm   Uygulama sürümü\n  yardım  Komut listesi\n  model   Model Manager (model help)\n  sohbet  mergen sohbet \"mesaj\" [model-id]\n  oturum  mergen oturum [model-id] · Sürekli sohbet".into(),
            Self::Status => "MERGEN çekirdeği çalışıyor. Henüz bir model bağlı değil.".into(),
            Self::Version => format!("MERGEN {VERSION}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_turkish_and_english_commands() {
        for (input, expected) in [
            ("  DURUM\n", Command::Status),
            ("status", Command::Status),
            ("YARDIM", Command::Help),
            ("yardım", Command::Help),
            ("SÜRÜM", Command::Version),
            ("--version", Command::Version),
        ] {
            assert_eq!(Command::parse(input), Some(expected));
        }
    }

    #[test]
    fn rejects_empty_and_unrecognized_input() {
        for input in ["", "  ", "durum ek", "dosya sil"] {
            assert_eq!(Command::parse(input), None);
        }
    }

    #[test]
    fn version_uses_package_metadata() {
        assert_eq!(Command::Version.execute(), format!("MERGEN {VERSION}"));
    }
}

pub mod permissions;

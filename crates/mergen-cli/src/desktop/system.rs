//! Fixed operations that only the Windows shell can perform. Each request is
//! rebuilt from checked values, so no other field or command can reach it.
use super::{json, Result, Value};

pub const OPS: &[&str] = &[
    "openSettings",
    "volume",
    "media",
    "windowAction",
    "lockScreen",
    "screenshot",
    "systemInfo",
    "typeText",
    "openFolder",
    "openDocument",
    "brightness",
    "darkMode",
    "power",
    "emptyBin",
    "openBin",
    "musicSearch",
];
/// The shell owns the matching ms-settings addresses.
pub const SETTINGS: &[&str] = &[
    "home",
    "wifi",
    "network",
    "bluetooth",
    "airplane",
    "hotspot",
    "vpn",
    "nightlight",
    "background",
    "colors",
    "personalization",
    "display",
    "microphone",
    "camera",
    "sound",
    "notifications",
    "battery",
    "power",
    "storage",
    "startup",
    "defaults",
    "apps",
    "update",
    "language",
    "keyboard",
    "mouse",
    "datetime",
    "privacy",
    "accounts",
    "about",
];

pub fn tool(op: &str) -> &'static str {
    match op {
        "openFolder" | "openDocument" | "emptyBin" | "openBin" => "files",
        "screenshot" => "screen",
        _ => "apps",
    }
}

/// An app name, never a path or a command line.
pub fn app_name(req: &Value) -> Result<&str> {
    let name = req["app"].as_str().ok_or("permission")?;
    if name.trim().is_empty()
        || name.len() > 256
        || name.contains(['/', '\\', ':', '"', '|', '<', '>'])
        || name.chars().any(char::is_control)
    {
        return Err("permission".into());
    }
    Ok(name)
}

pub fn check(req: &Value, op: &str) -> Result<Value> {
    let command = req["command"].as_str().unwrap_or_default();
    let mut act = json!({"act":op,"tr":req["tr"] == true});
    let known = match op {
        "openSettings" => SETTINGS.contains(&command),
        "volume" | "brightness" => {
            if !req["value"].is_null() {
                let value = req["value"].as_u64().filter(|v| *v <= 100);
                act["value"] = json!(value.ok_or("permission")?);
            }
            matches!(command, "up" | "down")
                || op == "volume" && matches!(command, "mute" | "unmute")
                || command == "set" && act["value"].is_number()
        }
        "media" => matches!(command, "play" | "pause" | "next" | "previous"),
        "windowAction" => {
            if !matches!(command, "desktop" | "closeAll") {
                act["app"] = json!(app_name(req)?);
            }
            matches!(
                command,
                "desktop" | "closeAll" | "minimize" | "maximize" | "focus"
            )
        }
        "darkMode" => matches!(command, "on" | "off"),
        "power" => matches!(command, "shutdown" | "restart" | "sleep" | "cancel"),
        "systemInfo" => command == "battery",
        "typeText" => {
            let text = req["content"].as_str().ok_or("permission")?;
            if text.is_empty() || text.chars().count() > 2000 {
                return Err("length".into());
            }
            act["app"] = json!(app_name(req)?);
            act["text"] = json!(text);
            // A line break would press Enter, which can send or run something.
            !text.chars().any(char::is_control)
        }
        "lockScreen" | "screenshot" | "openFolder" | "openDocument" | "emptyBin" | "openBin" => true,
        // The shell puts this text into one fixed Spotify search address and
        // may press the play button of the top result.
        "musicSearch" => {
            let text = req["content"].as_str().ok_or("permission")?.trim();
            if text.is_empty() || text.chars().count() > 200 {
                return Err("length".into());
            }
            act["text"] = json!(text);
            matches!(command, "play" | "search") && !text.chars().any(char::is_control)
        }
        _ => false,
    };
    if !known {
        return Err("permission".into());
    }
    if !command.is_empty() {
        act["command"] = json!(command);
    }
    Ok(act)
}

#[test]
fn only_listed_operations_reach_the_shell() {
    for req in [
        json!({"op":"openSettings","command":"bluetooth"}),
        json!({"op":"volume","command":"set","value":40}),
        json!({"op":"volume","command":"up"}),
        json!({"op":"media","command":"next"}),
        json!({"op":"windowAction","command":"desktop"}),
        json!({"op":"windowAction","command":"minimize","app":"Chrome"}),
        json!({"op":"typeText","app":"Not Defteri","content":"merhaba dünya"}),
        json!({"op":"lockScreen"}),
        json!({"op":"brightness","command":"set","value":50}),
        json!({"op":"darkMode","command":"on"}),
        json!({"op":"power","command":"restart"}),
        json!({"op":"windowAction","command":"closeAll"}),
        json!({"op":"emptyBin"}),
        json!({"op":"openBin"}),
        json!({"op":"musicSearch","command":"play","content":"Motive Exorcist"}),
    ] {
        let act = check(&req, req["op"].as_str().unwrap()).unwrap();
        // The shell recognizes these lines by their first field.
        assert!(act.to_string().starts_with("{\"act\":"), "{act}");
    }
    for req in [
        json!({"op":"openSettings","command":"ms-settings:privacy"}),
        json!({"op":"volume","command":"set"}),
        json!({"op":"volume","command":"set","value":300}),
        json!({"op":"media","command":"eject"}),
        json!({"op":"windowAction","command":"close","app":"Chrome"}),
        json!({"op":"windowAction","command":"minimize","app":"C:/a.exe"}),
        json!({"op":"typeText","app":"cmd","content":"del a\n"}),
        json!({"op":"systemInfo","command":"users"}),
        json!({"op":"shutdown"}),
        json!({"op":"power","command":"format"}),
        json!({"op":"brightness","command":"mute"}),
        json!({"op":"musicSearch","content":"a"}),
        json!({"op":"musicSearch","command":"play","content":"a\nb"}),
    ] {
        assert!(check(&req, req["op"].as_str().unwrap()).is_err(), "{req}");
    }
}

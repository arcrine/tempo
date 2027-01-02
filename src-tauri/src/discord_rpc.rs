use serde::Deserialize;

pub const DISCORD_APP_ID: &str = "1588734607438651526";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscordActivityInput {
    pub details: String,
    pub state: Option<String>,
    pub large_image: Option<String>,
    pub large_text: Option<String>,
    pub small_image: Option<String>,
    pub small_text: Option<String>,
    pub activity_type: Option<u8>,
    pub start_timestamp: Option<i64>,
    pub end_timestamp: Option<i64>,
}

#[cfg(mobile)]
pub fn set_activity(_activity: Option<DiscordActivityInput>) {}

#[cfg(not(mobile))]
mod desktop {
    use super::{DiscordActivityInput, DISCORD_APP_ID};
    use std::io::{Read, Write};
    use std::sync::mpsc::{self, RecvTimeoutError, Sender};
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};

    enum Cmd {
        Set(Option<DiscordActivityInput>),
    }

    static TX: OnceLock<Sender<Cmd>> = OnceLock::new();

    trait IpcStream: Read + Write {}
    impl<T: Read + Write> IpcStream for T {}

    fn fit_discord_text(raw: &str) -> String {
        let trimmed = raw.trim();
        let count = trimmed.chars().count();
        if count == 0 {
            return String::new();
        }
        if count == 1 {
            return format!("{trimmed} ");
        }
        if count > 128 {
            let mut out: String = trimmed.chars().take(125).collect();
            out.push_str("...");
            return out;
        }
        trimmed.to_string()
    }

    fn connect_ipc() -> Option<Box<dyn IpcStream>> {
        #[cfg(target_os = "windows")]
        {
            for i in 0..10 {
                let path = format!(r"\\.\pipe\discord-ipc-{i}");
                if let Ok(file) = std::fs::OpenOptions::new()
                    .read(true)
                    .write(true)
                    .open(&path)
                {
                    return Some(Box::new(file));
                }
            }
            None
        }

        #[cfg(all(unix, not(target_os = "android"), not(target_os = "ios")))]
        {
            let mut dirs = Vec::new();
            for key in ["XDG_RUNTIME_DIR", "TMPDIR", "TMP", "TEMP"] {
                if let Ok(val) = std::env::var(key) {
                    if !val.is_empty() {
                        dirs.push(val);
                    }
                }
            }
            dirs.push("/tmp".to_string());

            for dir in dirs {
                let base = dir.trim_end_matches('/');
                for i in 0..10 {
                    let path = format!("{base}/discord-ipc-{i}");
                    if let Ok(stream) = std::os::unix::net::UnixStream::connect(&path) {
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
                        let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
                        return Some(Box::new(stream));
                    }
                }
            }
            None
        }
    }

    fn send_frame(stream: &mut dyn IpcStream, opcode: u32, payload: &str) -> std::io::Result<()> {
        let bytes = payload.as_bytes();
        let len = bytes.len() as u32;
        let mut header = [0u8; 8];
        header[0..4].copy_from_slice(&opcode.to_le_bytes());
        header[4..8].copy_from_slice(&len.to_le_bytes());
        stream.write_all(&header)?;
        stream.write_all(bytes)?;
        stream.flush()
    }

    fn read_frame(stream: &mut dyn IpcStream) -> std::io::Result<(u32, String)> {
        let mut header = [0u8; 8];
        stream.read_exact(&mut header)?;
        let opcode = u32::from_le_bytes([header[0], header[1], header[2], header[3]]);
        let len = u32::from_le_bytes([header[4], header[5], header[6], header[7]]) as usize;
        if len > 1024 * 1024 {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "Discord IPC frame too large",
            ));
        }
        let mut buf = vec![0u8; len];
        stream.read_exact(&mut buf)?;
        let text = String::from_utf8_lossy(&buf).to_string();
        Ok((opcode, text))
    }

    fn build_activity_payload(input: Option<&DiscordActivityInput>, nonce: u64) -> String {
        let pid = std::process::id();
        let activity = match input {
            None => serde_json::Value::Null,
            Some(a) => {
                let mut obj = serde_json::Map::new();
                // 2 = Listening, 0 = Playing
                let act_type = a.activity_type.unwrap_or(2);
                obj.insert("type".into(), serde_json::json!(act_type));

                let details = fit_discord_text(&a.details);
                if !details.is_empty() {
                    obj.insert("details".into(), serde_json::json!(details));
                }

                if let Some(ref st) = a.state {
                    let s = fit_discord_text(st);
                    if !s.is_empty() {
                        obj.insert("state".into(), serde_json::json!(s));
                    }
                }

                let mut assets = serde_json::Map::new();
                let large_img = a
                    .large_image
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && s.len() <= 256)
                    .unwrap_or("app-icon");
                assets.insert("large_image".into(), serde_json::json!(large_img));

                if let Some(ref lt) = a.large_text {
                    let t = fit_discord_text(lt);
                    if !t.is_empty() {
                        assets.insert("large_text".into(), serde_json::json!(t));
                    }
                }

                let small_img = a
                    .small_image
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && s.len() <= 256)
                    .unwrap_or("app-icon");
                assets.insert("small_image".into(), serde_json::json!(small_img));

                let small_txt = a
                    .small_text
                    .as_deref()
                    .map(fit_discord_text)
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "tempo".to_string());
                assets.insert("small_text".into(), serde_json::json!(small_txt));
                obj.insert("assets".into(), serde_json::Value::Object(assets));

                if a.start_timestamp.is_some() || a.end_timestamp.is_some() {
                    let mut ts = serde_json::Map::new();
                    if let Some(start) = a.start_timestamp {
                        ts.insert("start".into(), serde_json::json!(start));
                    }
                    if let Some(end) = a.end_timestamp {
                        ts.insert("end".into(), serde_json::json!(end));
                    }
                    obj.insert("timestamps".into(), serde_json::Value::Object(ts));
                }

                serde_json::Value::Object(obj)
            }
        };

        serde_json::json!({
            "cmd": "SET_ACTIVITY",
            "args": {
                "pid": pid,
                "activity": activity,
            },
            "nonce": format!("tempo-{nonce}"),
        })
        .to_string()
    }

    fn ensure_worker() -> &'static Sender<Cmd> {
        TX.get_or_init(|| {
            let (tx, rx) = mpsc::channel::<Cmd>();
            std::thread::Builder::new()
                .name("tempo-discord-rpc".into())
                .spawn(move || {
                    let mut conn: Option<Box<dyn IpcStream>> = None;
                    let mut last_activity: Option<DiscordActivityInput> = None;
                    let mut last_connect_attempt = Instant::now() - Duration::from_secs(60);
                    let mut nonce: u64 = 1;

                    let try_connect = |last_try: &mut Instant| -> Option<Box<dyn IpcStream>> {
                        if last_try.elapsed() < Duration::from_secs(10) {
                            return None;
                        }
                        *last_try = Instant::now();
                        let mut stream = connect_ipc()?;
                        let hs = serde_json::json!({
                            "v": 1,
                            "client_id": DISCORD_APP_ID,
                        })
                        .to_string();
                        if send_frame(stream.as_mut(), 0, &hs).is_err() {
                            return None;
                        }
                        if read_frame(stream.as_mut()).is_err() {
                            return None;
                        }
                        Some(stream)
                    };

                    let push_activity = |conn: &mut Option<Box<dyn IpcStream>>,
                                         act: Option<&DiscordActivityInput>,
                                         nonce: &mut u64| {
                        let Some(stream) = conn.as_mut() else {
                            return;
                        };
                        let payload = build_activity_payload(act, *nonce);
                        *nonce = nonce.wrapping_add(1);
                        if send_frame(stream.as_mut(), 1, &payload).is_err()
                            || read_frame(stream.as_mut()).is_err()
                        {
                            *conn = None;
                        }
                    };

                    loop {
                        match rx.recv_timeout(Duration::from_secs(15)) {
                            Ok(Cmd::Set(next)) => {
                                last_activity = next;
                                // Coalesce rapid updates (e.g. scrubbing seek bar)
                                let mut drained = false;
                                while let Ok(Cmd::Set(newer)) = rx.try_recv() {
                                    last_activity = newer;
                                    drained = true;
                                }
                                let _ = drained;

                                if conn.is_none() {
                                    conn = try_connect(&mut last_connect_attempt);
                                }
                                push_activity(&mut conn, last_activity.as_ref(), &mut nonce);
                            }
                            Err(RecvTimeoutError::Timeout) => {
                                if conn.is_none() && last_activity.is_some() {
                                    conn = try_connect(&mut last_connect_attempt);
                                    if conn.is_some() {
                                        push_activity(&mut conn, last_activity.as_ref(), &mut nonce);
                                    }
                                }
                            }
                            Err(RecvTimeoutError::Disconnected) => break,
                        }
                    }
                })
                .expect("failed to spawn discord rpc thread");
            tx
        })
    }

    pub fn set_activity(activity: Option<DiscordActivityInput>) {
        let _ = ensure_worker().send(Cmd::Set(activity));
    }
}

#[cfg(not(mobile))]
pub use desktop::set_activity;

// Diagnostic: dump entity kinds of the last saved messages via the app session.

use grammers_client::sender::SenderPool;
use grammers_client::{Client, tl};
use grammers_session::storages::SqliteSession;
use std::sync::Arc;
use std::time::Duration;

fn stamp(t0: Instant) -> String {
    format!("{:>6}ms", t0.elapsed().as_millis())
}

use std::time::Instant;

#[tokio::main]
async fn main() {
    let t0 = Instant::now();
    let appdata = std::env::var("APPDATA").expect("APPDATA");
    let dir = std::path::Path::new(&appdata).join("com.Bxst3d.tasks");
    let creds: serde_json::Value = serde_json::from_slice(
        &std::fs::read(dir.join("telegram_api.json")).expect("telegram_api.json not found"),
    )
    .expect("bad creds");
    let api_id = creds["api_id"].as_i64().expect("api_id") as i32;

    let session = Arc::new(
        SqliteSession::open(dir.join("telegram.session"))
            .await
            .expect("session open"),
    );
    println!("[{}] session opened", stamp(t0));
    let SenderPool { runner, handle, .. } = SenderPool::new(Arc::clone(&session), api_id);
    tokio::spawn(runner.run());
    let client = Client::new(handle);
    println!("[{}] client created", stamp(t0));

    match tokio::time::timeout(Duration::from_secs(20), client.is_authorized()).await {
        Ok(Ok(v)) => println!("[{}] authorized={}", stamp(t0), v),
        Ok(Err(e)) => println!("[{}] auth error: {e}", stamp(t0)),
        Err(_) => println!("[{}] TIMEOUT on is_authorized", stamp(t0)),
    }

    let mut iter = client
        .iter_messages(tl::types::InputPeerSelf {})
        .limit(12);
    println!("[{}] fetching last 12 messages...", stamp(t0));
    loop {
        match tokio::time::timeout(Duration::from_secs(25), iter.next()).await {
            Err(_) => {
                println!("[{}] TIMEOUT on next()", stamp(t0));
                break;
            }
            Ok(Err(e)) => {
                println!("[{}] iter error: {e}", stamp(t0));
                break;
            }
            Ok(Ok(None)) => {
                println!("[{}] end of stream", stamp(t0));
                break;
            }
            Ok(Ok(Some(m))) => {
                let kinds: Vec<String> = m
                    .fmt_entities()
                    .map(|es| {
                        es.iter()
                            .map(|e| match e {
                                tl::enums::MessageEntity::TextUrl(t) => {
                                    format!("TextUrl(off={},len={},url={})", t.offset, t.length, t.url)
                                }
                                tl::enums::MessageEntity::Url(_) => "Url".into(),
                                other => {
                                    let s = format!("{:?}", other);
                                    s.split('(').next().unwrap_or("?").to_string()
                                }
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                let preview: String = m.text().chars().take(30).collect();
                println!(
                    "[{}] id={} | text={:?} | media={} | entities=[{}]",
                    stamp(t0),
                    m.id(),
                    preview,
                    m.media().is_some(),
                    kinds.join(", ")
                );
            }
        }
    }
}

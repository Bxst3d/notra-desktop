// Diagnostic: test which MTProto transport passes the local DPI.

use grammers_client::sender::{SenderPool, ConnectionParams};
use grammers_client::{Client, tl};
use grammers_mtproto::transport::{self, Transport};
use grammers_session::storages::SqliteSession;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn stamp(t0: Instant) -> String {
    format!("{:>6}ms", t0.elapsed().as_millis())
}

async fn try_transport(
    name: &str,
    factory: fn() -> Box<dyn Transport + Send>,
    dir: &Path,
    api_id: i32,
    t0: Instant,
) -> bool {
    let session = Arc::new(
        SqliteSession::open(dir.join(format!("tgtest-{name}.session")))
            .await
            .expect("session open"),
    );
    let mut params = ConnectionParams::default();
    params.transport = Box::new(move || factory());
    params.use_ipv6 = std::env::var("TG_IPV6").is_ok();
    let SenderPool { runner, handle, .. } = SenderPool::with_configuration(session, api_id, params);
    tokio::spawn(runner.run());
    let client = Client::new(handle);
    println!("[{}] {name}: client created", stamp(t0));
    let res = tokio::time::timeout(Duration::from_secs(18), client.is_authorized()).await;
    match res {
        Ok(Ok(v)) => {
            println!("[{}] {name}: WORKS (authorized={v})", stamp(t0));
            true
        }
        Ok(Err(e)) => {
            println!("[{}] {name}: transport passed, rpc error: {e}", stamp(t0));
            true
        }
        Err(_) => {
            println!("[{}] {name}: TIMEOUT — payload dropped", stamp(t0));
            false
        }
    }
}

#[tokio::main]
async fn main() {
    let t0 = Instant::now();
    let appdata = std::env::var("APPDATA").expect("APPDATA");
    let dir = PathBuf::new().join(&appdata).join("com.Bxst3d.tasks");
    let creds: serde_json::Value = serde_json::from_slice(
        &std::fs::read(dir.join("telegram_api.json")).expect("telegram_api.json not found"),
    )
    .expect("bad creds");
    let api_id = creds["api_id"].as_i64().expect("api_id") as i32;

    let factories: Vec<(&str, fn() -> Box<dyn Transport + Send>)> = vec![
        ("abridged", || Box::new(transport::Abridged::new())),
        ("intermediate", || Box::new(transport::Intermediate::new())),
        ("full", || Box::new(transport::Full::new())),
    ];
    for (name, factory) in factories {
        let ok = try_transport(name, factory, &dir, api_id, t0).await;
        if ok {
            println!("[{}] WINNER: {name}", stamp(t0));
            break;
        }
    }
}

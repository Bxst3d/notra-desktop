// Diagnostic: test which MTProto transport passes the local DPI.

use grammers_client::sender::{SenderPool, ConnectionParams};
use grammers_client::{Client, tl};
use grammers_mtproto::transport::{self, Transport};
use grammers_session::storages::SqliteSession;
use std::path::Path;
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
    // api_id comes from the environment: the app keeps its credentials DPAPI-locked
    let api_id: i32 = std::env::var("TG_API_ID")
        .expect("TG_API_ID")
        .parse()
        .expect("TG_API_ID must be the numeric api_id from my.telegram.org");
    let dir = std::env::temp_dir().join("tgtest");
    std::fs::create_dir_all(&dir).unwrap();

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

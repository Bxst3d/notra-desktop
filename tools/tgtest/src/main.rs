// Standalone diagnostic: checks every step of the Telegram connection with timeouts,
// using the API credentials saved by the app. Prints where it hangs or fails.

use grammers_client::sender::SenderPool;
use grammers_client::Client;
use grammers_session::storages::SqliteSession;
use std::sync::Arc;
use std::time::{Duration, Instant};

const STEP_TIMEOUT: Duration = Duration::from_secs(20);

fn stamp(start: Instant) -> String {
    format!("{:>5}ms", start.elapsed().as_millis())
}

#[tokio::main]
async fn main() {
    let t0 = Instant::now();
    let appdata = std::env::var("APPDATA").expect("APPDATA");
    let dir = std::path::Path::new(&appdata).join("com.Bxst3d.tasks");
    let creds: serde_json::Value = serde_json::from_slice(
        &std::fs::read(dir.join("telegram_api.json")).expect("telegram_api.json not found"),
    )
    .expect("bad telegram_api.json");
    let api_id = creds["api_id"].as_i64().expect("api_id") as i32;
    let api_hash = creds["api_hash"].as_str().expect("api_hash").to_string();
    println!("[{}] creds loaded, api_id={}", stamp(t0), api_id);

    let session = Arc::new(
        SqliteSession::open(dir.join("tgtest.session"))
            .await
            .expect("session open"),
    );
    println!("[{}] sqlite session opened", stamp(t0));

    let SenderPool { runner, handle, .. } = SenderPool::new(Arc::clone(&session), api_id);
    tokio::spawn(runner.run());
    let client = Client::new(handle);
    println!("[{}] client created, runner spawned", stamp(t0));

    let _ = tokio::time::timeout(Duration::from_secs(3), tokio::time::sleep(Duration::from_secs(3))).await;
    println!("[{}] giving runner 3s to establish connection...", stamp(t0));

    match tokio::time::timeout(STEP_TIMEOUT, client.is_authorized()).await {
        Ok(Ok(v)) => println!("[{}] is_authorized = {} (rpc round-trip works)", stamp(t0), v),
        Ok(Err(e)) => println!("[{}] is_authorized rpc error: {}", stamp(t0), e),
        Err(_) => println!("[{}] TIMEOUT {}s on is_authorized — network hang to Telegram DC", stamp(t0), STEP_TIMEOUT.as_secs()),
    }

    // harmless RPC with an obviously invalid number: proves the request path works
    let phone = "+41790000000";
    match tokio::time::timeout(STEP_TIMEOUT, client.request_login_code(phone, &api_hash)).await {
        Ok(Ok(_)) => println!("[{}] request_login_code OK (unexpected for dummy phone)", stamp(t0)),
        Ok(Err(e)) => println!("[{}] request_login_code responded: {} — RPC path works", stamp(t0), e),
        Err(_) => println!("[{}] TIMEOUT {}s on request_login_code — hang", stamp(t0), STEP_TIMEOUT.as_secs()),
    }

    let _ = std::fs::remove_file(dir.join("tgtest.session"));
    println!("[{}] done", stamp(t0));
}

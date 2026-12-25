//! Calls preview_ok, preview_cut, preview_ok and prints what the caller gets within 10 s.
use std::time::{Duration, Instant};

use rmcp::{
    ServiceExt,
    model::CallToolRequestParams,
    transport::{StreamableHttpClientTransport, TokioChildProcess},
};
use tokio::process::Command;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mode = std::env::args().nth(1).unwrap_or("stdio".into());
    let mut _http = None;
    let client = if mode == "stdio" {
        let mut cmd = Command::new("node");
        cmd.args(["server.mjs", "stdio"]);
        ().serve(TokioChildProcess::new(cmd)?).await?
    } else {
        let port = std::net::TcpListener::bind("127.0.0.1:0")?.local_addr()?.port();
        let mut cmd = Command::new("node");
        cmd.args(["server.mjs", &mode, &port.to_string()]).kill_on_drop(true);
        _http = Some(cmd.spawn()?);
        tokio::time::sleep(Duration::from_secs(2)).await;
        ().serve(StreamableHttpClientTransport::from_uri(format!("http://127.0.0.1:{port}/mcp"))).await?
    };
    for name in ["preview_ok", "preview_cut", "preview_ok"] {
        let start = Instant::now();
        let call = client.call_tool(CallToolRequestParams::new(name));
        match tokio::time::timeout(Duration::from_secs(10), call).await {
            Err(_) => println!("{mode:5} {name:11} NO ANSWER after 10 s"),
            Ok(Ok(r)) => println!("{mode:5} {name:11} ok {:?} {:?}", r.content[0].as_text().map(|t| &t.text), start.elapsed()),
            Ok(Err(e)) => println!("{mode:5} {name:11} error {e} {:?}", start.elapsed()),
        }
    }
    client.cancel().await?;
    Ok(())
}

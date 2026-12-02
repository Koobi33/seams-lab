use std::time::{Duration, Instant};

use rmcp::{ServiceExt, model::CallToolRequestParams, transport::TokioChildProcess};
use tokio::process::Command;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let size = std::env::args().nth(1).unwrap_or_else(|| "17000000".into());
    let mut cmd = Command::new("python3");
    cmd.args(["server.py", &size]);
    let client = ().serve(TokioChildProcess::new(cmd)?).await?;

    let start = Instant::now();
    let call = client.call_tool(CallToolRequestParams::new("big"));
    match tokio::time::timeout(Duration::from_secs(30), call).await {
        Ok(Ok(r)) => println!("{size} bytes: ok in {:?}, {} content items", start.elapsed(), r.content.len()),
        Ok(Err(e)) => println!("{size} bytes: error in {:?}: {e}", start.elapsed()),
        Err(_) => println!("{size} bytes: no response after 30s"),
    }
    Ok(())
}

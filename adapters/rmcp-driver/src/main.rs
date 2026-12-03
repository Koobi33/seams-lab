//! JSON lines on stdin/stdout: {"op":"call","id":1,"name":"...","args":{...}} | {"op":"cancel","id":1} | {"op":"close"}.
//! Usage: rmcp-driver '<server command as JSON list>'
use std::collections::HashMap;
use std::sync::Arc;

use rmcp::{ServiceExt, model::CallToolRequestParams, transport::TokioChildProcess};
use serde_json::{Value, json};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::Mutex;

async fn out(stdout: &Arc<Mutex<tokio::io::Stdout>>, v: Value) {
    let mut s = stdout.lock().await;
    let _ = s.write_all(format!("{v}\n").as_bytes()).await;
    let _ = s.flush().await;
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let cmd_line: Vec<String> = serde_json::from_str(&std::env::args().nth(1).expect("server command"))?;
    let mut cmd = Command::new(&cmd_line[0]);
    cmd.args(&cmd_line[1..]).stderr(std::process::Stdio::null());
    let client = Arc::new(().serve(TokioChildProcess::new(cmd)?).await?);
    let stdout = Arc::new(Mutex::new(tokio::io::stdout()));
    out(&stdout, json!({"ready": true, "version": env!("RMCP_VERSION")})).await;

    let mut tasks: HashMap<u64, tokio::task::JoinHandle<()>> = HashMap::new();
    let mut lines = BufReader::new(tokio::io::stdin()).lines();
    while let Some(line) = lines.next_line().await? {
        let msg: Value = serde_json::from_str(&line)?;
        let id = msg["id"].as_u64().unwrap_or(0);
        match msg["op"].as_str() {
            Some("call") => {
                let (client, stdout) = (client.clone(), stdout.clone());
                let mut params = CallToolRequestParams::new(msg["name"].as_str().unwrap_or("").to_string());
                params.arguments = msg["args"].as_object().cloned();
                tasks.insert(id, tokio::spawn(async move {
                    let reply = match client.call_tool(params).await {
                        Ok(r) => json!({"id": id, "ok": r}),
                        Err(e) => json!({"id": id, "error": e.to_string(), "kind": "ServiceError"}),
                    };
                    out(&stdout, reply).await;
                }));
            }
            // What a Rust caller usually does to give up on a call: drop the future.
            Some("cancel") => {
                if let Some(t) = tasks.remove(&id) {
                    t.abort();
                    out(&stdout, json!({"id": id, "error": "aborted", "kind": "Aborted"})).await;
                }
            }
            _ => break,
        }
    }
    Ok(())
}

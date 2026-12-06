//! JSON lines on stdin/stdout: {"op":"call","id":1,"name":"...","args":{...}} | {"op":"cancel","id":1} | {"op":"close"}.
//! Usage: rmcp-driver '<server command as JSON list>'
use std::collections::HashMap;
use std::sync::Arc;

use rmcp::{
    ServiceExt,
    model::{CallToolRequest, CallToolRequestParams, ClientRequest, GetPromptRequestParams, ReadResourceRequestParams, ServerResult},
    service::PeerRequestOptions,
    transport::TokioChildProcess,
};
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
    // timeoutcancel scenario: rmcp's own per-request timeout (PeerRequestOptions::with_timeout).
    let timeout = std::env::var("SEAMS_TIMEOUT_MS").ok().and_then(|v| v.parse().ok()).map(std::time::Duration::from_millis);
    // maxtimeout scenario: reset the timeout on progress (opt-in; max_total_timeout left at its default, none).
    let reset_on_progress = std::env::var("SEAMS_PROGRESS_RESET").is_ok();
    out(&stdout, json!({"ready": true, "version": env!("RMCP_VERSION"), "extras": ["prompts.list", "prompts.get", "resources.list", "resources.templates", "resources.read"]})).await;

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
                    let result = match timeout {
                        Some(t) => async {
                            let request = ClientRequest::CallToolRequest(CallToolRequest::new(params));
                            let opts = PeerRequestOptions::with_timeout(t);
                            let opts = if reset_on_progress { opts.reset_timeout_on_progress() } else { opts };
                            match client.send_request_with_option(request, opts).await?.await_response().await? {
                                ServerResult::CallToolResult(r) => Ok(r),
                                _ => Err(rmcp::ServiceError::UnexpectedResponse),
                            }
                        }
                        .await,
                        None => client.call_tool(params).await,
                    };
                    let reply = match result {
                        Ok(r) => json!({"id": id, "ok": r}),
                        Err(e) => json!({"id": id, "error": e.to_string(), "kind": "ServiceError"}),
                    };
                    out(&stdout, reply).await;
                }));
            }
            // The prompts/resources API: list_all_* follow nextCursor; get/read by name or URI.
            Some("extra") => {
                let (client, stdout) = (client.clone(), stdout.clone());
                let arg = msg["arg"].as_str().unwrap_or("").to_string();
                let method = msg["method"].as_str().unwrap_or("").to_string();
                tokio::spawn(async move {
                    let result = match method.as_str() {
                        "prompts.list" => client.list_all_prompts().await.map(|v| json!(v)),
                        "prompts.get" => client.get_prompt(GetPromptRequestParams::new(arg)).await.map(|v| json!(v)),
                        "resources.list" => client.list_all_resources().await.map(|v| json!(v)),
                        "resources.templates" => client.list_all_resource_templates().await.map(|v| json!(v)),
                        _ => client.read_resource(ReadResourceRequestParams::new(arg)).await.map(|v| json!(v)),
                    };
                    let reply = match result {
                        Ok(v) => json!({"id": id, "ok": v}),
                        Err(e) => json!({"id": id, "error": e.to_string(), "kind": "ServiceError"}),
                    };
                    out(&stdout, reply).await;
                });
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

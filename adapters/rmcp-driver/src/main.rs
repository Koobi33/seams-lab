//! JSON lines on stdin/stdout: {"op":"call","id":1,"name":"...","args":{...}} | {"op":"cancel","id":1} | {"op":"close"}.
//! Usage: rmcp-driver '<server command as JSON list>' | '{"url": "..."}' (Streamable HTTP)
use std::collections::HashMap;
use std::sync::Arc;

use rmcp::{
    ClientHandler, RoleClient, ServiceExt,
    model::{
        CallToolRequest, CallToolRequestParams, ClientConfig, CreateMessageRequestParams, CreateMessageResult, ListRootsResult, ClientRequest, ElicitRequestParams, ElicitResult, ElicitationAction, ErrorData, GetPromptRequestParams, ProtocolVersion, ReadResourceRequestParams, ResourceUpdatedNotificationParam, LoggingMessageNotificationParam, SetLevelRequestParams, CompleteRequestParams,
        ServerNotification, ServerResult, SubscribeRequestParams, SubscriptionFilter, UnsubscribeRequestParams,
    },
    service::{ClientLifecycleMode, ClientServiceExt, NotificationContext, PeerRequestOptions, RequestContext},
    transport::{StreamableHttpClientTransport, TokioChildProcess},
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

// subscribe scenario: rmcp's resource callbacks report to the runner as {"event": {...}} lines.
// elicit2 scenario (SEAMS_ELICIT=1): declare form elicitation and answer like elicitAnswer in bin/seams-lab.ts.
// roots scenario (SEAMS_ROOTS_URI): declare roots with listChanged and answer with the current list; None keeps
// rmcp's defaults (no roots capability, the trait's default list_roots).
// sampling scenario (SEAMS_SAMPLING=1): declare sampling with tools and answer like sampleAnswer in bin/seams-lab.ts;
// off keeps the trait's default create_message (-32601).
struct Lab(Arc<Mutex<tokio::io::Stdout>>, bool, Option<Arc<Mutex<Vec<Value>>>>, bool);

// srvcancel: a slow handler that ran to its end leaves a line in the event log (handlerDone in bin/seams-lab.ts).
fn handler_done(kind: &str, case: &str) {
    if let (true, Ok(p)) = (case == "slow", std::env::var("SEAMS_HANDLER_LOG")) {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().append(true).create(true).open(p) {
            let _ = writeln!(f, "handler done {kind} slow");
        }
    }
}

// base64url without padding, for the sampling echo (sampleEcho in bin/seams-lab.ts).
fn b64url(bytes: &[u8]) -> String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut s = String::new();
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..=c.len() {
            s.push(A[(n >> (18 - 6 * i) & 63) as usize] as char);
        }
    }
    s
}

impl ClientHandler for Lab {
    fn get_info(&self) -> ClientConfig {
        let mut config = ClientConfig::default();
        let mut caps = json!({});
        if self.1 {
            caps["elicitation"] = json!({"form": {}});
        }
        if self.2.is_some() {
            caps["roots"] = json!({"listChanged": true});
        }
        if self.3 {
            caps["sampling"] = json!({"tools": {}});
        }
        config.capabilities = serde_json::from_value(caps).expect("capabilities");
        config
    }
    async fn list_roots(&self, _: RequestContext<RoleClient>) -> Result<ListRootsResult, ErrorData> {
        match &self.2 {
            Some(roots) => Ok(serde_json::from_value(json!({"roots": *roots.lock().await})).expect("roots")),
            // Same as ClientHandler's default list_roots (rmcp 3.12.1 src/handler/client.rs:107).
            None => Ok(ListRootsResult::default()),
        }
    }
    async fn create_message(&self, params: CreateMessageRequestParams, _: RequestContext<RoleClient>) -> Result<CreateMessageResult, ErrorData> {
        if !self.3 {
            return Err(ErrorData::method_not_found::<rmcp::model::CreateMessageRequestMethod>());
        }
        let mut raw = serde_json::to_value(&params).unwrap_or_default();
        let case = raw["messages"].to_string().split("seams-case=").nth(1).map(|t| t.chars().take_while(|c| c.is_alphanumeric()).collect::<String>()).unwrap_or_default();
        if case == "throw" {
            return Err(ErrorData::internal_error("seams sampling boom", None));
        }
        if case == "slow" {
            tokio::time::sleep(std::time::Duration::from_secs(3)).await;
        }
        handler_done("sampling", &case);
        if let Some(m) = raw.as_object_mut() {
            for k in ["messages", "_meta", "task"] {
                m.remove(k);
            }
        }
        let content = if case == "image" { json!({"type": "image", "data": "ZmFrZXBuZw==", "mimeType": "image/png"}) } else { json!({"type": "text", "text": format!("seams-echo {}", b64url(raw.to_string().as_bytes()))}) };
        serde_json::from_value(json!({"role": "assistant", "content": content, "model": "seams-fake-model", "stopReason": "endTurn"})).map_err(|e| ErrorData::internal_error(e.to_string(), None))
    }
    async fn create_elicitation(&self, request: ElicitRequestParams, _: RequestContext<RoleClient>) -> Result<ElicitResult, ErrorData> {
        let message = match &request {
            ElicitRequestParams::FormElicitationParams { message, .. } | ElicitRequestParams::UrlElicitationParams { message, .. } => message.clone(),
            #[allow(unreachable_patterns)]
            _ => String::new(),
        };
        let field = |key: &str| message.split(' ').find_map(|w| w.strip_prefix(key)).unwrap_or("").to_string();
        let (case, tag) = (field("seams-case="), field("tag="));
        tokio::time::sleep(std::time::Duration::from_millis(field("delay=").parse().unwrap_or(0))).await;
        handler_done("elicitation", &case);
        Ok(match case.as_str() {
            "decline" => ElicitResult::new(ElicitationAction::Decline),
            "cancel" => ElicitResult::new(ElicitationAction::Cancel),
            "throw" => return Err(ErrorData::internal_error("seams handler boom", None)),
            "url" => ElicitResult::new(ElicitationAction::Accept),
            "invalid" => ElicitResult::new(ElicitationAction::Accept).with_content(json!({"name": tag, "age": "thirty"})),
            "missing" => ElicitResult::new(ElicitationAction::Accept).with_content(json!({"age": 30})),
            _ => ElicitResult::new(ElicitationAction::Accept).with_content(json!({"name": tag, "age": 30})),
        })
    }
    async fn on_resource_updated(&self, params: ResourceUpdatedNotificationParam, _: NotificationContext<RoleClient>) {
        out(&self.0, json!({"event": {"kind": "updated", "uri": params.uri}})).await;
    }
    async fn on_resource_list_changed(&self, _: NotificationContext<RoleClient>) {
        out(&self.0, json!({"event": {"kind": "list_changed"}})).await;
    }
    // logging scenario: server log messages as {"event": {"kind": "log", ...}} lines.
    #[allow(deprecated)]
    async fn on_logging_message(&self, params: LoggingMessageNotificationParam, _: NotificationContext<RoleClient>) {
        let mut ev = serde_json::to_value(&params).unwrap_or_default();
        ev["kind"] = json!("log");
        out(&self.0, json!({"event": ev})).await;
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let target: Value = serde_json::from_str(&std::env::args().nth(1).expect("server command"))?;
    let stdout = Arc::new(Mutex::new(tokio::io::stdout()));
    let roots = std::env::var("SEAMS_ROOTS_URI").ok().map(|uri| Arc::new(Mutex::new(vec![json!({"uri": uri, "name": "proj a"})])));
    let lab = Lab(stdout.clone(), std::env::var("SEAMS_ELICIT").is_ok(), roots.clone(), std::env::var("SEAMS_SAMPLING").is_ok());
    // elicit2: rmcp's Auto lifecycle (server/discover, legacy fallback), so 2026-07-28 MRTR is exercised where offered.
    // logging / completion: Auto lifecycle too, so both eras are covered.
    let auto = std::env::var("SEAMS_LOGGING").is_ok() || std::env::var("SEAMS_COMPLETE").is_ok();
    // conformance: the runner targets 2026-07-28 (SEAMS_PROTOCOL_VERSION); legacy initialize alone would not reach it.
    let auto = lab.1 || lab.2.is_some() || lab.3 || auto || std::env::var("SEAMS_PROTOCOL_VERSION").is_ok_and(|v| v == "2026-07-28");
    macro_rules! connect {
        ($t:expr) => {
            if auto { lab.serve_with_lifecycle($t, ClientLifecycleMode::Auto { preferred_versions: vec![ProtocolVersion::V_2026_07_28], legacy_version: None }).await? } else { lab.serve($t).await? }
        };
    }
    let client = Arc::new(match target["url"].as_str() {
        Some(url) => {
            let mut cfg = rmcp::transport::streamable_http_client::StreamableHttpClientTransportConfig::with_uri(url.to_string());
            // auth401: a static bearer token goes through rmcp's auth_header (the token without "Bearer ").
            if let Some(token) = target["headers"]["Authorization"].as_str().and_then(|h| h.strip_prefix("Bearer ")) {
                cfg = cfg.auth_header(token);
            }
            connect!(StreamableHttpClientTransport::from_config(cfg))
        }
        None => {
            let cmd_line: Vec<String> = serde_json::from_value(target)?;
            let mut cmd = Command::new(&cmd_line[0]);
            cmd.args(&cmd_line[1..]).stderr(std::process::Stdio::null());
            connect!(TokioChildProcess::new(cmd)?)
        }
    });
    // On 2026-07-28 a subscription is a Peer::listen stream (its notifications skip ClientHandler); dropping the
    // sender cancels it. On 2025-era connections it is resources/subscribe + resources/unsubscribe.
    let modern = client.peer_info().is_some_and(|i| i.protocol_version == ProtocolVersion::V_2026_07_28);
    let listen_stop: Arc<Mutex<Option<tokio::sync::oneshot::Sender<()>>>> = Arc::new(Mutex::new(None));
    // timeoutcancel scenario: rmcp's own per-request timeout (PeerRequestOptions::with_timeout).
    let timeout = std::env::var("SEAMS_TIMEOUT_MS").ok().and_then(|v| v.parse().ok()).map(std::time::Duration::from_millis);
    // maxtimeout scenario: reset the timeout on progress (opt-in; max_total_timeout left at its default, none).
    let reset_on_progress = std::env::var("SEAMS_PROGRESS_RESET").is_ok();
    out(&stdout, json!({"ready": true, "version": env!("RMCP_VERSION"), "extras": ["tools.list", "prompts.list", "prompts.get", "resources.list", "resources.templates", "resources.read", "resources.subscribe", "resources.unsubscribe", "roots.set", "logging.events", "logging.setLevel", "complete"]})).await;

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
                let (client, stdout, listen_stop, roots) = (client.clone(), stdout.clone(), listen_stop.clone(), roots.clone());
                let arg = msg["arg"].as_str().unwrap_or("").to_string();
                let method = msg["method"].as_str().unwrap_or("").to_string();
                tokio::spawn(async move {
                    #[allow(deprecated)]
                    let result = match method.as_str() {
                        "roots.set" => match &roots {
                            Some(r) => {
                                let list: Vec<Value> = serde_json::from_str::<Vec<Value>>(&arg).unwrap_or_default().into_iter().map(|v| json!({"uri": v["uri"], "name": v["name"]})).collect();
                                *r.lock().await = list;
                                client.notify_roots_list_changed().await.map(|_| json!({}))
                            }
                            None => Ok(json!({})),
                        },
                        "resources.subscribe" if modern => {
                            let filter = SubscriptionFilter::builder().resource_subscription(arg).resources_list_changed().build();
                            match client.listen(filter).await {
                                Ok(mut sub) => {
                                    let (tx, mut rx) = tokio::sync::oneshot::channel();
                                    *listen_stop.lock().await = Some(tx);
                                    let stdout = stdout.clone();
                                    tokio::spawn(async move {
                                        loop {
                                            tokio::select! {
                                                _ = &mut rx => { let _ = sub.cancel().await; break; }
                                                n = sub.next() => match n {
                                                    Ok(Some(ServerNotification::ResourceUpdatedNotification(u))) => out(&stdout, json!({"event": {"kind": "updated", "uri": u.params.uri}})).await,
                                                    Ok(Some(ServerNotification::ResourceListChangedNotification(_))) => out(&stdout, json!({"event": {"kind": "list_changed"}})).await,
                                                    Ok(Some(_)) => {}
                                                    _ => break,
                                                },
                                            }
                                        }
                                    });
                                    Ok(json!({}))
                                }
                                Err(e) => Err(e),
                            }
                        }
                        "resources.unsubscribe" if modern => {
                            listen_stop.lock().await.take().map(|tx| tx.send(()));
                            Ok(json!({}))
                        }
                        "resources.subscribe" => client.subscribe(SubscribeRequestParams::new(arg)).await.map(|_| json!({})),
                        "resources.unsubscribe" => client.unsubscribe(UnsubscribeRequestParams::new(arg)).await.map(|_| json!({})),
                        "logging.setLevel" => client.set_level(SetLevelRequestParams::new(serde_json::from_value(json!(arg)).unwrap_or(rmcp::model::LoggingLevel::Warning))).await.map(|_| json!({})),
                        "complete" => match serde_json::from_str::<CompleteRequestParams>(&arg) {
                            Ok(p) => client.complete(p).await.map(|v| json!(v)),
                            Err(e) => Ok(json!({"parse_error": e.to_string()})),
                        },
                        "tools.list" => client.list_all_tools().await.map(|v| json!(v)),
                        "prompts.list" => client.list_all_prompts().await.map(|v| json!(v)),
                        // arg is the name, or JSON {name, arguments} (promptget scenario).
                        "prompts.get" => match if arg.starts_with('{') { serde_json::from_str::<GetPromptRequestParams>(&arg) } else { Ok(GetPromptRequestParams::new(arg)) } {
                            Ok(p) => client.get_prompt(p).await.map(|v| json!(v)),
                            Err(e) => Ok(json!({"parse_error": e.to_string()})),
                        },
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
    // Close the way an rmcp caller should (RunningService docs: call close() or cancel() before dropping): cancel()
    // closes the child's stdin, waits, then SIGTERM and kill. Dropping instead leaves the kill to a task that a
    // runtime shutting down never runs.
    for (_, t) in tasks.drain() {
        t.abort();
    }
    let mut client = client;
    for _ in 0..50 {
        match Arc::try_unwrap(client) {
            Ok(c) => {
                let _ = c.cancel().await;
                break;
            }
            Err(c) => {
                client = c;
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
        }
    }
    Ok(())
}

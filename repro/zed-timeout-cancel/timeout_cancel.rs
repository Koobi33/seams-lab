//! Local check, not for upstream: a stdio MCP server configured with `"timeout": 2`,
//! one slow tool call, then the server logs whether notifications/cancelled arrived.
//! cargo run -p context_server --example timeout_cancel -- <node> <server.mjs>
use context_server::{
    ContextServer, ContextServerCommand, ContextServerId,
    types::{self, requests::CallTool},
};
use gpui::AsyncApp;
use std::{path::PathBuf, time::Duration};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    gpui_platform::headless().run(move |cx| {
        let command = ContextServerCommand {
            path: PathBuf::from(&args[1]),
            args: vec![args[2].clone()],
            env: None,
            timeout: Some(2),
        };
        let server = ContextServer::stdio(ContextServerId("lab".into()), command, None, None);
        cx.spawn(async move |cx: &mut AsyncApp| {
            server.start(cx).await.unwrap();
            let client = server.client().unwrap();
            let started = std::time::Instant::now();
            let result = client
                .request::<CallTool>(types::CallToolParams {
                    name: "slow_task".into(),
                    arguments: Some(serde_json::json!({ "seconds": 6 })),
                    meta: None,
                })
                .await;
            println!("tools/call returned after {:?}: {:?}", started.elapsed(), result.err().map(|e| e.to_string()));
            cx.background_executor().timer(Duration::from_secs(6)).await;
            server.stop().ok();
            cx.update(|cx| cx.quit());
        })
        .detach();
    });
}

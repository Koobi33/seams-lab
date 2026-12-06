use std::sync::atomic::{AtomicUsize, Ordering};

use rmcp::{
    ClientHandler, ErrorData, ServiceExt,
    model::*,
    service::{RequestContext, RoleClient},
    transport::TokioChildProcess,
};
use tokio::process::Command;

static URL_HANDLER_CALLS: AtomicUsize = AtomicUsize::new(0);

/// Declares form-mode elicitation only (`"elicitation": {}`).
struct FormOnlyClient;

impl ClientHandler for FormOnlyClient {
    fn get_info(&self) -> ClientConfig {
        ClientConfig::new(
            ClientCapabilities::builder().enable_elicitation().build(),
            Implementation::new("form-only-client", "0.0.0"),
        )
        .with_protocol_version(ProtocolVersion::V_2025_11_25)
    }

    async fn create_elicitation(
        &self,
        request: ElicitRequestParams,
        _context: RequestContext<RoleClient>,
    ) -> Result<ElicitResult, ErrorData> {
        if matches!(request, ElicitRequestParams::UrlElicitationParams { .. }) {
            URL_HANDLER_CALLS.fetch_add(1, Ordering::SeqCst);
        }
        Ok(ElicitResult::new(ElicitationAction::Accept))
    }
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let mut cmd = Command::new("python3");
    cmd.arg("server.py");
    let client = FormOnlyClient.serve(TokioChildProcess::new(cmd)?).await?;
    let result = client.call_tool(CallToolRequestParams::new("probe")).await?;
    println!("{}", result.content[0].as_text().unwrap().text);
    println!("url-mode handler calls: {}", URL_HANDLER_CALLS.load(Ordering::SeqCst));
    client.cancel().await?;
    Ok(())
}

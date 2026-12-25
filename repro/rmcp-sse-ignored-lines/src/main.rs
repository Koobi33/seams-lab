// rmcp client. Usage: cargo run -- <url>
use std::time::Duration;

use rmcp::{ServiceExt, model::CallToolRequestParams, transport::StreamableHttpClientTransport};

#[tokio::main]
async fn main() {
    let url = std::env::args().nth(1).expect("usage: cargo run -- <url>");
    let client = ().serve(StreamableHttpClientTransport::from_uri(url)).await.expect("initialize");
    for tool in client.list_all_tools().await.expect("tools/list") {
        let call = client.call_tool(CallToolRequestParams::new(tool.name.clone()));
        match tokio::time::timeout(Duration::from_secs(5), call).await {
            Ok(Ok(_)) => println!("{} ok", tool.name),
            Ok(Err(error)) => println!("{} error: {error}", tool.name),
            Err(_) => println!("{} no answer after 5 s", tool.name),
        }
    }
}

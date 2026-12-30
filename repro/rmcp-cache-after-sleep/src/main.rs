//! Does a cached MCP answer get old while the computer sleeps? Start it, close the lid, open it two minutes later.

use std::{
    sync::{
        Arc,
        atomic::{AtomicU32, Ordering::SeqCst},
    },
    time::{Duration, Instant, SystemTime},
};

use rmcp::{
    ClientLifecycleMode, ClientServiceExt, ErrorData, Peer, RoleClient, RoleServer, ServerHandler,
    ServiceExt, model::*, service::RequestContext,
};

const TTL: Duration = Duration::from_secs(60);

/// The operator's MCP server: every answer may be reused for one minute.
#[derive(Clone, Default)]
struct Operator {
    balance: Arc<AtomicU32>,
    reads: Arc<AtomicU32>,
}

impl ServerHandler for Operator {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_resources().build())
    }

    async fn read_resource(
        &self,
        request: ReadResourceRequestParams,
        _: RequestContext<RoleServer>,
    ) -> Result<ReadResourceResponse, ErrorData> {
        self.reads.fetch_add(1, SeqCst);
        let text = ResourceContents::text(self.balance.load(SeqCst).to_string(), request.uri);
        Ok(ReadResourceResult::new(vec![text])
            .with_ttl_ms(TTL.as_millis() as u64)
            .with_cache_scope(CacheScope::Private)
            .into())
    }
}

async fn balance_shown(client: &Peer<RoleClient>) -> String {
    let params = ReadResourceRequestParams::new("account://anna/balance");
    let result = client.read_resource(params).await.unwrap();
    let ResourceContents::TextResourceContents { text, .. } = &result.contents[0] else {
        unreachable!()
    };
    text.clone()
}

#[tokio::main]
async fn main() {
    let operator = Operator::default();
    operator.balance.store(100, SeqCst);
    let (server_io, client_io) = tokio::io::duplex(4096);
    let _server = tokio::spawn(operator.clone().serve(server_io));
    let modern = ClientLifecycleMode::Discover {
        preferred_versions: vec![ProtocolVersion::V_2026_07_28],
    };
    let client = ClientConfig::default()
        .serve_with_lifecycle(client_io, modern)
        .await
        .unwrap();
    let client = client.peer();

    println!(
        "the app shows {}, the server allows reusing the answer for {} s",
        balance_shown(client).await,
        TTL.as_secs()
    );
    println!(
        "now close the lid (or put the computer to sleep) and open it after two minutes or more"
    );
    let (mut read_at, mut awake) = (SystemTime::now(), Instant::now());
    let asleep = loop {
        tokio::time::sleep(Duration::from_millis(200)).await;
        let asleep = read_at
            .elapsed()
            .unwrap_or_default()
            .saturating_sub(awake.elapsed());
        if asleep > TTL {
            break asleep;
        }
        // Still awake: read again every ten seconds, so that the answer is new when the lid closes.
        if awake.elapsed() > TTL / 6 {
            client.clear_response_cache().await;
            (read_at, awake) = (SystemTime::now(), Instant::now());
            balance_shown(client).await;
        }
    };

    // Anna topped up on her phone while the lid was closed.
    operator.balance.store(150, SeqCst);
    let (age, requests) = (read_at.elapsed().unwrap(), operator.reads.load(SeqCst));
    let shown = balance_shown(client).await;
    println!(
        "lid opened: slept {} s, the answer is {} s old by the clock on the wall and {} s old by Instant",
        asleep.as_secs(),
        age.as_secs(),
        awake.elapsed().as_secs(),
    );
    println!(
        "the app shows {shown}, the server has {}, {}",
        operator.balance.load(SeqCst),
        if operator.reads.load(SeqCst) == requests {
            "it was not asked => OLD ANSWER"
        } else {
            "it was asked again => ok"
        },
    );
}

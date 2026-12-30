//! The same without a real sleep, macOS only: `clock_gettime` below replaces the one of the system for this program.
//! It returns the real clocks, plus ten simulated hours for the clocks that go on during sleep according to
//! clock_gettime(3). CLOCK_UPTIME_RAW, the clock behind `Instant`, stands still.
#![cfg(target_os = "macos")]

use std::{
    sync::{
        Arc,
        atomic::{AtomicU32, AtomicU64, Ordering::SeqCst},
    },
    time::{Instant, SystemTime},
};

use rmcp::{
    ClientLifecycleMode, ClientServiceExt, ErrorData, Peer, RoleClient, RoleServer, ServerHandler,
    ServiceExt, model::*, service::RequestContext,
};

const CLOCK_UPTIME_RAW: u32 = 8;
const HOUR: u64 = 3600;

/// Seconds that passed with the lid closed, and seconds that passed with the lid open.
static ASLEEP: AtomicU64 = AtomicU64::new(0);
static AWAKE: AtomicU64 = AtomicU64::new(0);

unsafe extern "C" {
    fn clock_gettime_nsec_np(clock: u32) -> u64;
}

#[unsafe(no_mangle)]
unsafe extern "C" fn clock_gettime(clock: u32, out: *mut [i64; 2]) -> i32 {
    let mut extra = AWAKE.load(SeqCst);
    if clock != CLOCK_UPTIME_RAW {
        extra += ASLEEP.load(SeqCst);
    }
    unsafe {
        let now = clock_gettime_nsec_np(clock) + extra * 1_000_000_000;
        *out = [(now / 1_000_000_000) as i64, (now % 1_000_000_000) as i64];
    }
    0
}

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
            .with_ttl_ms(600_000) // "the client MAY consider the result fresh" for ten minutes
            .with_cache_scope(CacheScope::Private)
            .into())
    }
}

async fn read(when: &str, client: &Peer<RoleClient>, operator: &Operator) -> String {
    let params = ReadResourceRequestParams::new("account://anna/balance");
    let result = client.read_resource(params).await.unwrap();
    let ResourceContents::TextResourceContents { text, .. } = &result.contents[0] else {
        unreachable!()
    };
    println!(
        "{when:<34} the app shows {text}, in the billing system {}, ttlMs left {:>6}, requests so far {}",
        operator.balance.load(SeqCst),
        result.ttl_ms.unwrap(),
        operator.reads.load(SeqCst),
    );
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

    read("evening", client, &operator).await;

    // The lid is closed for ten hours. Anna tops up on her phone.
    let (instant, wall) = (Instant::now(), SystemTime::now());
    ASLEEP.store(10 * HOUR, SeqCst);
    operator.balance.store(150, SeqCst);
    println!(
        "lid closed: the wall clock moved {} s, Instant moved {} s",
        wall.elapsed().unwrap().as_secs(),
        instant.elapsed().as_secs(),
    );

    let morning = read("next morning, lid opened", client, &operator).await;
    AWAKE.store(599, SeqCst);
    read("599 s later", client, &operator).await;
    AWAKE.store(601, SeqCst);
    read("601 s later", client, &operator).await;

    println!(
        "{}",
        if morning == "150" {
            "ok"
        } else {
            "=> OLD BALANCE after ten hours"
        }
    );
}

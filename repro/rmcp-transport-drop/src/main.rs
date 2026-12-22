//! What happens to a stdio MCP server when rmcp's `TokioChildProcess` is dropped
//! in different runtime states. Usage: cargo run -- live|shutdown|outside|other-runtime|launcher
use std::time::Duration;

use rmcp::transport::{TokioChildProcess, Transport};
use tokio::process::Command;
use tokio::runtime::{Builder, Runtime};

/// `ps` state letter of the process: S running (sleeping), Z zombie, "gone" if there is no entry.
fn state(pid: u32) -> String {
    let out = std::process::Command::new("ps")
        .args(["-o", "stat=", "-p", &pid.to_string()])
        .output()
        .expect("ps");
    match String::from_utf8_lossy(&out.stdout).trim().chars().next() {
        Some(c) => c.to_string(),
        None => "gone".into(),
    }
}

/// State after 0.1 s, 1.1 s and 4.1 s.
fn watch(name: &str, pid: u32) {
    let states: Vec<String> = [100, 1000, 3000]
        .into_iter()
        .map(|ms| {
            std::thread::sleep(Duration::from_millis(ms));
            state(pid)
        })
        .collect();
    println!("{name}: {}", states.join(" -> "));
}

fn runtime(multi: bool) -> Runtime {
    let mut b = if multi { Builder::new_multi_thread() } else { Builder::new_current_thread() };
    b.enable_all().build().unwrap()
}

/// A server that ignores stdin EOF.
fn server() -> TokioChildProcess {
    let mut c = Command::new("sleep");
    c.arg("20");
    TokioChildProcess::new(c).unwrap()
}

/// Hand the transport to a task, the way a running client service owns it.
fn own_in_task(mut t: TokioChildProcess) {
    tokio::spawn(async move {
        let _ = t.receive().await;
        std::future::pending::<()>().await
    });
}

fn main() {
    let case = std::env::args().nth(1).unwrap_or_default();
    match case.as_str() {
        // Dropped inside a running runtime.
        "live" => {
            for multi in [false, true] {
                let pid = runtime(multi).block_on(async {
                    let t = server();
                    let pid = t.id().unwrap();
                    drop(t);
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    pid
                });
                watch(&format!("live, multi_thread={multi}"), pid);
            }
        }
        // The runtime shuts down while a task still owns the transport.
        "shutdown" => {
            for multi in [false, true] {
                let r = runtime(multi);
                let pid = r.block_on(async {
                    let t = server();
                    let pid = t.id().unwrap();
                    own_in_task(t);
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    pid
                });
                drop(r);
                watch(&format!("shutdown, multi_thread={multi}"), pid);
                runtime(multi).block_on(async { tokio::time::sleep(Duration::from_millis(500)).await });
                println!("  after a new runtime ran for 0.5 s: {}", state(pid));
            }
        }
        // Dropped when the process has no runtime at all.
        "outside" => {
            let r = runtime(false);
            let t = r.block_on(async { server() });
            let pid = t.id().unwrap();
            drop(r);
            drop(t);
            watch("outside", pid);
        }
        // Dropped on a plain thread while a runtime is running elsewhere in the process.
        "other-runtime" => {
            let r = runtime(true);
            let t = r.block_on(async { server() });
            let pid = t.id().unwrap();
            std::thread::spawn(move || drop(t)).join().unwrap();
            watch("other-runtime", pid);
        }
        // Like shutdown, but the server is a grandchild behind `sh`.
        "launcher" => {
            let file = std::env::temp_dir().join(format!("rmcp-drop-{}", std::process::id()));
            let r = runtime(true);
            let pid = r.block_on(async {
                let mut c = Command::new("sh");
                c.arg("-c").arg(format!("sleep 20 & echo $! > '{}'; wait", file.display()));
                let t = TokioChildProcess::new(c).unwrap();
                let pid = t.id().unwrap();
                own_in_task(t);
                tokio::time::sleep(Duration::from_millis(500)).await;
                pid
            });
            let server: u32 = std::fs::read_to_string(&file).unwrap().trim().parse().unwrap();
            let _ = std::fs::remove_file(&file);
            drop(r);
            watch("launcher (sh)", pid);
            println!("  server behind it: {}", state(server));
        }
        _ => {
            eprintln!("usage: cargo run -- live|shutdown|outside|other-runtime|launcher");
            std::process::exit(2);
        }
    }
}

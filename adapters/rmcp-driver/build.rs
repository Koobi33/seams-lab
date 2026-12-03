// Expose the resolved rmcp version from Cargo.lock to the binary.
fn main() {
    let lock = std::fs::read_to_string("Cargo.lock").unwrap_or_default();
    let v = lock.split("[[package]]").find(|p| p.contains("name = \"rmcp\"\n"))
        .and_then(|p| p.lines().find(|l| l.starts_with("version = ")))
        .map(|l| l.trim_start_matches("version = ").trim_matches('"').to_string())
        .unwrap_or_else(|| "unknown".into());
    println!("cargo:rustc-env=RMCP_VERSION={v}");
    println!("cargo:rerun-if-changed=Cargo.lock");
}

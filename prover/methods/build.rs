use std::{collections::HashMap, path::Path};

use risc0_build::{embed_methods_with_options, DockerOptionsBuilder, GuestOptions, GuestOptionsBuilder};

/// Guest package -> challenge id whose `image_id` must equal the built guest's.
const PINNED: [(&str, &str); 2] = [("guest_chrono", "chrono-1705"), ("guest_molecule", "molecule-117")];

/// `PROOFDESK_DOCKER_GUEST=1` builds the guests in risc0's pinned Docker image, so the image
/// ids do not depend on the local toolchain (the ids pinned in challenges/ come from this
/// build). The Docker build context is `prover/`, because the guests use `../../../core`.
///
/// Every build then checks each guest's image id against `challenges/<id>.json` and fails on a
/// mismatch, so a local toolchain cannot silently produce a prover whose proofs no buyer
/// accepts. `PROOFDESK_DEV_GUEST=1` turns the mismatch into a warning: use it only to build
/// new guests before writing their ids into the challenge files.
fn main() {
    println!("cargo:rerun-if-env-changed=PROOFDESK_DOCKER_GUEST");
    println!("cargo:rerun-if-env-changed=PROOFDESK_DEV_GUEST");
    let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
    let challenges = manifest.join("../../challenges");
    for (_, id) in PINNED {
        println!("cargo:rerun-if-changed={}", challenges.join(format!("{id}.json")).display());
    }
    let opts = if std::env::var("PROOFDESK_DOCKER_GUEST").as_deref() == Ok("1") {
        let root = manifest.join("..").canonicalize().expect("prover dir");
        let docker = DockerOptionsBuilder::default().root_dir(root).build().expect("docker options");
        GuestOptionsBuilder::default().use_docker(docker).build().expect("guest options")
    } else {
        GuestOptions::default()
    };
    let guests = embed_methods_with_options(HashMap::from([("guest_chrono", opts.clone()), ("guest_molecule", opts)]));
    let dev = std::env::var("PROOFDESK_DEV_GUEST").as_deref() == Ok("1");
    let mut problems = Vec::new();
    for g in &guests {
        let Some((_, id)) = PINNED.iter().find(|(pkg, _)| g.name.eq_ignore_ascii_case(pkg)) else {
            problems.push(format!("guest {} is not pinned to any challenge", g.name));
            continue;
        };
        let built: String = g.image_id.as_bytes().iter().map(|b| format!("{b:02x}")).collect();
        let file = challenges.join(format!("{id}.json"));
        let pinned = std::fs::read(&file)
            .ok()
            .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
            .and_then(|v| v.get("image_id").and_then(|s| s.as_str()).map(str::to_owned));
        match pinned {
            Some(p) if p == built => {}
            Some(p) => problems.push(format!("{} built image id {built}, but {} pins {p}", g.name, file.display())),
            None => problems.push(format!("{} has no image_id for {}", file.display(), g.name)),
        }
    }
    if guests.len() != PINNED.len() {
        problems.push(format!("expected {} guests, built {}", PINNED.len(), guests.len()));
    }
    for p in &problems {
        println!("cargo:warning={p}");
    }
    if !problems.is_empty() && !dev {
        panic!(
            "guest image ids do not match challenges/*.json:\n  {}\nBuild with PROOFDESK_DOCKER_GUEST=1 (the pinned build), or set PROOFDESK_DEV_GUEST=1 to build anyway.",
            problems.join("\n  ")
        );
    }
}

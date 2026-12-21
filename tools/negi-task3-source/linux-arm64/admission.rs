#![allow(dead_code)]
#[cfg(not(all(target_os = "linux", target_arch = "aarch64")))]
compile_error!("Run the Task3 admission check on Linux ARM64");
use codex_core::{negi_task3, negi_task3_admission, negi_task3_startup};

use ed25519_dalek::{Signer, SigningKey};
use negi_task3::NativeTask3Policy;
use negi_task3_admission::NativeTask3Admission;
use negi_task3_startup::VerifiedTask3Startup;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const NOW: u64 = 1000;
const END: u64 = NOW + 60_000;
const CLAIM: &str = "00000000-0000-5000-8000-000000000001";
const ROOT: &str = "/srv/teams/作業-A";

fn hash(data: &str) -> String {
    format!("{:x}", Sha256::digest(data))
}

fn policy(path: &str) -> String {
    let h = hash("fixture");
    json!({
        "schema":"negi-task3-native-policy/1", "runId":"run", "projectId":"project",
        "claimId":CLAIM, "stepId":"step", "roleId":"dev", "configSha256":hash("config"),
        "assignmentHash":h, "roleDefinitionHash":h, "bindingHash":h, "profileHash":h,
        "policyHash":h, "accountRef":format!("account-{h}"), "providerId":"openai",
        "adapterId":"codex-app-server", "adapterVersion":"negi-codex-task3.1",
        "model":"fixture", "parameters":{}, "cwd":path, "filesystem":"read-only",
        "network":"denied", "tools":[], "instructionsSha256":h, "promptSha256":h,
        "requestSha256":hash("request"), "expiresAtUnixMs":END
    }).to_string()
}

fn sign(key: &SigningKey, payload: &str, schema: &str) -> String {
    key.sign(format!("{schema}\n{payload}").as_bytes()).to_string().to_lowercase()
}

fn startup(key: &SigningKey, claim: &str, now: u64, tamper: bool) -> std::io::Result<VerifiedTask3Startup> {
    let raw = policy(ROOT);
    let digest = hash(&raw);
    let parsed = NativeTask3Policy::parse(raw.as_bytes(), &digest, NOW).unwrap();
    let schema = "negi-task3-signed-startup/1";
    let h = hash("fixture");
    let payload = json!({
        "schema":schema, "launchId":"00000000-0000-4000-8000-000000000002",
        "policySha256":digest, "requestSha256":hash("request"), "configSha256":hash("config"),
        "claimId":claim, "contractSha256":h, "contextSha256":h, "accountRef":format!("account-{h}"),
        "sourceRef":format!("source-{h}"), "authorityRef":format!("authority-{h}"),
        "notBeforeUnixMs":NOW, "expiresAtUnixMs":END
    }).to_string();
    let signature = sign(key, &payload, schema);
    let payload = if tamper { payload + " " } else { payload };
    let grant = json!({"payload":payload, "signature":signature}).to_string();
    let public: String = key.verifying_key().as_bytes().iter().map(|b| format!("{b:02x}")).collect();
    VerifiedTask3Startup::verify(grant.as_bytes(), &hash(&grant), &public, &parsed, &digest, now)
}

#[test]
fn linux_checkout_syntax_and_byte_binding() {
    let raw = policy(ROOT);
    NativeTask3Policy::parse(raw.as_bytes(), &hash(&raw), NOW).unwrap();
    assert!(NativeTask3Policy::parse(raw.as_bytes(), &hash(&policy("/srv/other")), NOW).is_err());
    for path in ["", "/", "relative", "C:\\repo", "//server/share", "/x//y", "/x/", "/x/.",
        "/../x", "/x\\y", "/x/COM1.txt", "/x:y", "/a\nb", &format!("/{}", "a".repeat(256))] {
        let bad = policy(path);
        assert!(NativeTask3Policy::parse(bad.as_bytes(), &hash(&bad), NOW).is_err(), "{path:?}");
    }
}

#[test]
fn startup_signature_claim_and_lifetime() {
    let key = SigningKey::from_bytes(&rand::random());
    startup(&key, CLAIM, NOW, false).unwrap();
    assert!(startup(&key, CLAIM, NOW, true).is_err());
    assert!(startup(&key, "00000000-0000-5000-8000-000000000003", NOW, false).is_err());
    assert!(startup(&key, CLAIM, NOW - 1, false).is_err());
    assert!(startup(&key, CLAIM, END, false).is_err());
}

fn challenged(key: &SigningKey) -> (NativeTask3Admission, Value) {
    let state = NativeTask3Admission::new(startup(key, CLAIM, NOW, false).unwrap(), NOW).unwrap();
    let h = hash("fixture");
    state.record_backend_identity(1, &h, "synthetic", NOW).unwrap();
    let mut grant = json!(state.challenge(1, NOW).unwrap());
    grant["schema"] = json!("negi-task3-execution-admission/1");
    grant.as_object_mut().unwrap().extend(json!({
        "claimId":CLAIM, "accountRef":format!("account-{h}"), "sourceRef":format!("source-{h}"),
        "authorityRef":format!("authority-{h}"), "configSha256":hash("config"),
        "requestSha256":hash("request"), "rootProofSha256":h, "sharedClaimSha256":h, "maxTurns":1
    }).as_object().unwrap().clone());
    (state, grant)
}

#[test]
fn admission_is_bound_to_one_challenge_and_connection() {
    let key = SigningKey::from_bytes(&rand::random());
    let (state, grant) = challenged(&key);
    let payload = grant.to_string();
    let sig = sign(&key, &payload, grant["schema"].as_str().unwrap());
    let (other, _) = challenged(&key);
    assert!(other.accept(1, &payload, &sig, NOW).is_err());
    let receipt = state.accept(1, &payload, &sig, NOW).unwrap();
    assert_eq!(state.assert_recorded(1, NOW).unwrap(), receipt);
    assert!(state.assert_recorded(2, NOW).is_err());
    assert!(state.accept(1, &payload, &sig, NOW).is_err());
    assert!(state.assert_recorded(1, NOW).is_err());
}

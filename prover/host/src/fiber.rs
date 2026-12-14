//! Creates the offer's invoice on the researcher's own Fiber node (fnn v0.10.1 JSON-RPC).

use anyhow::{bail, ensure, Context, Result};
use serde_json::{json, Value};

pub struct InvoiceRequest<'a> {
    pub k: &'a [u8; 32],
    pub amount_shannons: u64,
    pub expiry_secs: u64,
    pub description: &'a str,
    /// The payee the proof names; the node's invoice must carry this payee key.
    pub payee_hex: &'a str,
}

/// `new_invoice` with payment_preimage = k and hash_algorithm sha256. Checks what the node
/// returned against the request, then returns the encoded invoice.
pub fn new_invoice(rpc_url: &str, r: &InvoiceRequest) -> Result<String> {
    let req = json!({
        "id": 1,
        "jsonrpc": "2.0",
        "method": "new_invoice",
        "params": [{
            "amount": format!("0x{:x}", r.amount_shannons),
            "currency": "Fibt",
            "description": r.description,
            "payment_preimage": format!("0x{}", hex::encode(r.k)),
            "hash_algorithm": "sha256",
            "expiry": format!("0x{:x}", r.expiry_secs),
        }]
    });
    let resp: Value = ureq::post(rpc_url)
        .send_json(req)
        .with_context(|| format!("calling new_invoice on {rpc_url}"))?
        .into_json()
        .context("new_invoice response is not JSON")?;
    if let Some(err) = resp.get("error") {
        bail!("new_invoice failed: {err}");
    }
    check_invoice_result(&resp, r)?;
    resp.pointer("/result/invoice_address")
        .and_then(Value::as_str)
        .map(str::to_owned)
        .context("new_invoice response has no result.invoice_address")
}

fn attr<'a>(attrs: &'a [Value], name: &str) -> Vec<&'a Value> {
    attrs.iter().filter_map(|a| a.get(name)).collect()
}

/// The decoded invoice in a `new_invoice` reply must match the request exactly.
pub fn check_invoice_result(resp: &Value, r: &InvoiceRequest) -> Result<()> {
    let inv = resp.pointer("/result/invoice").context("new_invoice reply has no decoded invoice")?;
    let h = format!("0x{}", hex::encode(pdcore::sha256(r.k)));
    ensure!(inv.pointer("/data/payment_hash").and_then(Value::as_str) == Some(h.as_str()), "invoice payment hash is not sha256(k)");
    ensure!(inv.get("currency").and_then(Value::as_str) == Some("Fibt"), "invoice is not for testnet (Fibt)");
    let amount = format!("0x{:x}", r.amount_shannons);
    ensure!(inv.get("amount").and_then(Value::as_str) == Some(amount.as_str()), "invoice amount is not the price");
    let attrs = inv.pointer("/data/attrs").and_then(Value::as_array).context("invoice has no attributes")?;
    let algo = attr(attrs, "hash_algorithm");
    ensure!(algo.len() == 1 && algo[0].as_str() == Some("sha256"), "invoice hash algorithm is not exactly one sha256");
    let payee = attr(attrs, "payee_public_key");
    ensure!(
        payee.len() == 1 && payee[0].as_str() == Some(r.payee_hex),
        "the node's invoice payee {payee:?} is not --payee {}",
        r.payee_hex
    );
    let expiry = attr(attrs, "expiry_time");
    ensure!(expiry.len() == 1, "invoice must carry exactly one explicit expiry");
    ensure!(attr(attrs, "udt_script").is_empty(), "invoice must not carry a UDT script");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PAYEE: &str = "03964395fd24c564b45a9967b290cdaec3c29c65b79fb16c155d85f7280f6108e6";

    fn reply(k: &[u8; 32], extra: Value) -> Value {
        let mut attrs = vec![
            json!({"description": "x"}),
            json!({"expiry_time": "0x278d00"}),
            json!({"hash_algorithm": "sha256"}),
            json!({"payee_public_key": PAYEE}),
        ];
        if !extra.is_null() {
            attrs.push(extra);
        }
        json!({"result": {"invoice_address": "fibt1...", "invoice": {
            "currency": "Fibt", "amount": "0x5f5e100",
            "data": {"payment_hash": format!("0x{}", hex::encode(pdcore::sha256(k))), "attrs": attrs}}}})
    }

    fn req<'a>(k: &'a [u8; 32], payee_hex: &'a str) -> InvoiceRequest<'a> {
        InvoiceRequest { k, amount_shannons: 100_000_000, expiry_secs: 2_592_000, description: "x", payee_hex }
    }

    #[test]
    fn matching_reply_passes() {
        let k = [7u8; 32];
        check_invoice_result(&reply(&k, Value::Null), &req(&k, PAYEE)).unwrap();
    }

    #[test]
    fn mismatches_are_refused() {
        let k = [7u8; 32];
        let other = "02".to_string() + &"11".repeat(32);
        assert!(check_invoice_result(&reply(&k, Value::Null), &req(&k, &other)).is_err(), "payee");
        assert!(check_invoice_result(&reply(&[8u8; 32], Value::Null), &req(&k, PAYEE)).is_err(), "hash");
        assert!(check_invoice_result(&reply(&k, json!({"udt_script": "0x00"})), &req(&k, PAYEE)).is_err(), "udt");
        assert!(check_invoice_result(&reply(&k, json!({"hash_algorithm": "ckb_hash"})), &req(&k, PAYEE)).is_err(), "dup");
        let mut r = req(&k, PAYEE);
        r.amount_shannons = 1;
        assert!(check_invoice_result(&reply(&k, Value::Null), &r).is_err(), "amount");
    }
}

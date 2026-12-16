//! AI provider calls made from Rust so the API key never enters the webview.

use crate::secrets;
use serde::Deserialize;
use serde_json::{json, Value};

pub const AI_KEY_NAME: &str = "ai-api-key";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiRequest {
    provider: String,
    model: Option<String>,
    endpoint: Option<String>,
    system: String,
    user: String,
    max_tokens: Option<u32>,
    json: Option<bool>,
}

fn require_key() -> Result<String, String> {
    secrets::read(AI_KEY_NAME)?.ok_or_else(|| "No AI API key is stored. Add one in Settings.".to_string())
}

#[tauri::command]
pub async fn ai_complete(req: AiRequest) -> Result<String, String> {
    let client = reqwest::Client::new();
    let max_tokens = req.max_tokens.unwrap_or(1000);
    let endpoint = req.endpoint.filter(|e| !e.trim().is_empty());
    let model = req.model.filter(|m| !m.trim().is_empty());

    let (request, pointer) = match req.provider.as_str() {
        "anthropic" => (
            client
                .post(endpoint.unwrap_or_else(|| "https://api.anthropic.com/v1/messages".into()))
                .header("x-api-key", require_key()?)
                .header("anthropic-version", "2023-06-01")
                .json(&json!({
                    "model": model.unwrap_or_else(|| "claude-sonnet-5-5".into()),
                    "max_tokens": max_tokens,
                    "system": req.system,
                    "messages": [{ "role": "user", "content": req.user }],
                })),
            "/content/0/text",
        ),
        "openai-compatible" => {
            let mut body = json!({
                "model": model.unwrap_or_else(|| "gpt-4o-mini".into()),
                "messages": [
                    { "role": "system", "content": req.system },
                    { "role": "user", "content": req.user },
                ],
                "max_tokens": max_tokens,
            });
            if req.json.unwrap_or(false) {
                body["response_format"] = json!({ "type": "json_object" });
            }
            (
                client
                    .post(endpoint.unwrap_or_else(|| "https://api.openai.com/v1/chat/completions".into()))
                    .bearer_auth(require_key()?)
                    .json(&body),
                "/choices/0/message/content",
            )
        }
        "ollama" => {
            let mut body = json!({
                "model": model.unwrap_or_else(|| "llama3".into()),
                "prompt": format!("{}\n\nUser Data:\n{}", req.system, req.user),
                "stream": false,
            });
            if req.json.unwrap_or(false) {
                body["format"] = json!("json");
            }
            (
                client
                    .post(endpoint.unwrap_or_else(|| "http://localhost:11434/api/generate".into()))
                    .json(&body),
                "/response",
            )
        }
        other => return Err(format!("Unknown AI provider: {other}")),
    };

    let response = request.send().await.map_err(|e| e.to_string())?;
    let status = response.status();
    let text = response.text().await.map_err(|e| e.to_string())?;
    if !status.is_success() {
        return Err(format!("{} error ({}): {}", req.provider, status.as_u16(), text));
    }
    let data: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    Ok(data.pointer(pointer).and_then(Value::as_str).unwrap_or_default().to_string())
}

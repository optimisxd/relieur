use serde::Serialize;
use std::time::Duration;

#[derive(Serialize)]
struct HttpResp {
    status: u16,
    body: String,
}

/// Requête HTTP faite côté natif : évite les blocages CORS de la webview
/// (Google Traduction, Ollama local ou sur un autre PC du réseau).
#[tauri::command]
async fn http_request(
    method: String,
    url: String,
    headers: Vec<(String, String)>,
    body: Option<String>,
    timeout_secs: Option<u64>,
) -> Result<HttpResp, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout_secs.unwrap_or(120)))
        .build()
        .map_err(|e| e.to_string())?;
    let m = reqwest::Method::from_bytes(method.as_bytes()).map_err(|e| e.to_string())?;
    let mut req = client.request(m, &url);
    for (k, v) in headers {
        req = req.header(k, v);
    }
    if let Some(b) = body {
        req = req.body(b);
    }
    let resp = req.send().await.map_err(|e| {
        if e.is_connect() {
            format!("connexion impossible à {url}")
        } else if e.is_timeout() {
            "délai dépassé".to_string()
        } else {
            e.to_string()
        }
    })?;
    let status = resp.status().as_u16();
    let body = resp.text().await.map_err(|e| e.to_string())?;
    Ok(HttpResp { status, body })
}

/// Écrit l'EPUB produit à l'emplacement choisi dans la boîte de dialogue.
/// Le contenu arrive en binaire brut, le chemin dans l'en-tête `x-path`.
#[tauri::command]
fn save_bytes(request: tauri::ipc::Request) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("contenu binaire attendu".into());
    };
    let raw = request
        .headers()
        .get("x-path")
        .ok_or_else(|| "chemin manquant".to_string())?
        .to_str()
        .map_err(|e| e.to_string())?;
    let path = percent_encoding::percent_decode_str(raw)
        .decode_utf8()
        .map_err(|e| e.to_string())?;
    std::fs::write(path.as_ref(), data).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![http_request, save_bytes])
        .run(tauri::generate_context!())
        .expect("erreur au lancement de Relieur");
}

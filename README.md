<div align="center">
  <img src="docs/luma-icon.png" alt="Luma" width="96" height="96" />
  <h1>Luma</h1>
  <p><strong>Cinema &amp; Serie TV per Android e Windows — interfaccia AMOLED, player HLS nativo, Watch Party sincronizzato e auto-updater integrato.</strong></p>

  <p>
    <a href="https://github.com/xvly0/Luma/releases/latest">
      <img src="https://img.shields.io/github/v/release/xvly0/Luma?style=flat-square&color=E50914&label=Release" alt="Latest Release" />
    </a>
    <img src="https://img.shields.io/badge/Android-APK-3DDC84?style=flat-square&logo=android&logoColor=white" alt="Android APK" />
    <img src="https://img.shields.io/badge/Windows-Portable%20EXE-0078D6?style=flat-square&logo=windows&logoColor=white" alt="Windows Portable EXE" />
  </p>

  <br />
  <img src="docs/home-preview.png" alt="Luma Home" width="100%" />
</div>

---

## Download

Scarica l'ultima versione dalla pagina [**Releases**](https://github.com/xvly0/Luma/releases/latest):

| Piattaforma | File | Note |
| :--- | :--- | :--- |
| **Android** | `Luma-vX.Y.Z-android.apk` | APK standalone con server locale integrato |
| **Windows (Installer)** | `Luma-Setup-vX.Y.Z.exe` | Installer rapido con collegamenti Start/Desktop e disinstallazione |
| **Windows (Portable)** | `Luma-vX.Y.Z-windows-portable.exe` | Eseguibile portatile singolo (nessuna installazione, nessuna DLL esterna) |

Entrambe le piattaforme controllano automaticamente le nuove release su GitHub e si aggiornano direttamente dall'app (**Impostazioni → Dati & Backup → Aggiornamenti**).

---

## Funzionalità principali

- **Interfaccia AMOLED adattiva** — progettata per mobile e desktop con layout reattivi, animazioni fluide, ricerca per genere e anteprime trailer integrate.
- **Player HLS avanzato** — selezione qualità, tracce audio, sottotitoli WebVTT personalizzati, ripresa automatica della visione e auto-next per le serie TV.
- **Watch Party in tempo reale** — stanze sincronizzate via WebSocket (Cloudflare Durable Objects) con play/pause/seek condiviso, chat dal vivo, risposte, reazioni emoji e indicatore di scrittura.
- **Libreria & Sincronizzazione dispositivi** — lista personale, preferiti, cronologia e profilo sincronizzabili tra PC e Android con codice monouso cifrato end-to-end (senza account), oltre a backup JSON locale.
- **Architettura locale zero-config** — intercettore nativo in memoria su Android (`WebViewAssetLoader`, APK ~2 MB) e backend Rust embedded (`Axum` + Tauri v2) su Windows.

---

## Struttura del repository

```text
├── frontend/             # UI React 19 + TypeScript + Vite + Framer Motion + HLS.js
├── android/              # App Android (WebView + server locale Ktor + auto-updater APK)
├── desktop/src-tauri/    # App Windows single-file (Tauri v2 + backend Rust Axum + auto-updater)
├── backend/              # Backend Kotlin Ktor condiviso
├── watchparty-worker/    # Cloudflare Worker + Durable Object per stanze Watch Party
├── build_release.py      # Script unificato per compilare APK + EXE alla stessa versione
└── version.json          # Sorgente unica di versione e repository aggiornamenti
```

---

## Compilazione da sorgente

### Prerequisiti
- **Node.js 20+** (frontend React/Vite)
- **JDK 17+** e **Android SDK** (APK Android)
- **Rust toolchain** (target `x86_64-pc-windows-gnullvm` o MSVC per Windows EXE)
- **Python 3.10+** (script di build unificato)

### Build unificata (Android + Windows)

```bash
# Compila la versione corrente definita in version.json
python build_release.py

# Aggiorna versione su tutti i target e compila APK + EXE
python build_release.py 1.0.0

# Compilazione selettiva
python build_release.py --skip-apk
python build_release.py --skip-exe
```

Gli artefatti firmati e il relativo `SHA256SUMS.txt` vengono generati in `releases/`.

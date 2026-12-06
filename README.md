# JANE

Holograficzna kumpela, która mieszka w twoim komputerze. Gada normalnie, ma czarny humor, pamięta twoje historie,
słyszy „Jane” (dżejn), steruje kompem głosem, widzi ekran i rozpoznaje, kto do niej mówi.

> Jane to nie chatbot z promptem „udawaj asystenta”. Ma swój charakter (alt/emo, ironia, czasem flirt),
> który **sama rozwija**: co kilkanaście rozmów robi refleksję i poprawia notatki o sobie i o was.
> Groq to tylko silnik pod maską — mówi Jane.

## Co umie

| | |
|---|---|
| 🎙️ **Głos** | Wake word „Jane” offline (CPU), polski i angielski, rozmowa bez wołania po imieniu przez kilka sekund po odpowiedzi, przerywanie jej w pół zdania („Jane!”), push-to-talk |
| 🗣️ **Mowa** | Darmowe, offline'owe głosy żeńskie (Piper/VITS przez sherpa-onnx): PL Gosia / Justyna / Żeński WG, EN HFC / Jenny. ~0,2 s na zdanie na i5-8400, bez GPU |
| 🧠 **Mózg** | Groq (auto-wybór najlepszych dostępnych modeli), streaming zdanie-po-zdaniu, narzędzia zamiast sztywnych komend |
| 💾 **Pamięć** | SQLite + FTS5: fakty, historie, ludzie, plany, żarty. Automatyczne wyciąganie wspomnień po każdej rozmowie, streszczenia, refleksje o sobie |
| 🔐 **Głosy i uprawnienia** | Trening twojego głosu (CAM++), rozpoznawanie mówcy. Obcy → Jane pyta cię o zgodę. Gdy ktoś się przedstawi, zapamiętuje jego głos i imię. Uprawnienia nadajesz w UI albo głosem |
| 🖥️ **Komputer** | Odpalanie/zamykanie programów (menu Start + Sklep), okna, głośność, multimedia, klawiatura/mysz, pliki, PowerShell, blokada/wyłączenie |
| 👁️ **Ekran** | Wie, co masz otwarte (24/7, lokalnie). „Co to jest?” → zaznaczony tekst albo zrzut do modelu wizji. Tryb **wspólnego oglądania** filmów z komentarzami |
| 🗺️ **Mapa** | Leaflet + OSM, miejsca i trasy na żądanie |
| ✉️ **Poczta** | IMAP/SMTP (Gmail z hasłem aplikacji itd.) |
| ⏰ **Przypomnienia** | „Przypomnij mi za 20 minut…” |
| 🧩 **Samorozwój** | Jane pisze sobie nowe umiejętności w Pythonie (`data/skills/`), ładowane na gorąco |
| ✨ **Hologram** | Three.js: proceduralna Jane z ~70k cząsteczek (czarne włosy, emo grzywka, eyeliner, choker) albo **twój realistyczny model** (.glb z ARKit blendshapes np. z avaturn.me, lub .vrm z VRoid). Lip-sync, mruganie, sakkady, ruchy głowy, oddech, nastroje, glitche |

## Architektura

```
┌─────────────── Tauri 2 (Rust) ────────────────┐
│ przezroczyste okno-hologram, tray, autostart,  │
│ skróty globalne, nadzór i restart rdzenia      │
│  └─ WebView: TypeScript + Three.js + Leaflet    │
└──────────────┬────────────────────────────────┘
               │ WebSocket 127.0.0.1 + token
┌──────────────┴──────── core/ (Python) ────────┐
│ ears.py    mikrofon → KWS „JANE” + Silero VAD  │
│ voiceid.py kto mówi (CAM++ embeddings)         │
│ llm.py     Groq: czat, Whisper STT, wizja, web │
│ brain.py   osobowość, narzędzia, uprawnienia   │
│ memory.py  SQLite/FTS5                         │
│ tts.py     Piper VITS + koperta do lip-sync    │
│ eyes.py    ekran, tryb oglądania               │
│ tools/     52 narzędzia + umiejętności Jane    │
└───────────────────────────────────────────────┘
```

Wszystko ciężkie (wake word, VAD, rozpoznawanie głosu, synteza mowy) działa **lokalnie na CPU** — RX 570 nie jest potrzebna.
Do Groq lecą tylko wypowiedzi skierowane do Jane.

## Instalacja (gotowy instalator)

1. Zainstaluj **Python 3.10+** z python.org (zaznacz *Add to PATH*).
2. Pobierz instalator z zakładki **Releases** (albo artefakt `Jane-installer` z **Actions**).
3. Pierwsze uruchomienie samo przygotuje rdzeń i pobierze modele (~300 MB).
4. Wklej darmowy klucz z [console.groq.com](https://console.groq.com) w **Ustawienia → Mózg**.
5. **Ustawienia → Ludzie → Naucz Jane mojego głosu** (6 zdań).

## Rozwój

```powershell
scripts\setup.ps1      # venv, zależności, modele, npm install
npm run jane           # tauri dev (wymaga Visual Studio C++ Build Tools)
scripts\preview.ps1    # podgląd UI w przeglądarce bez Tauri
```

Instalator buduje GitHub Actions (`.github/workflows/build.yml`) — push taga `v0.1.0` tworzy Release.

## Skróty

| | |
|---|---|
| `Ctrl+Alt+J` | pokaż / schowaj |
| `Ctrl+Alt+M` | wycisz mikrofon |
| `Ctrl+Alt+Space` (przytrzymaj) | mów bez „Jane” |

## Prywatność

Dane (pamięć, głosy, klucze) leżą lokalnie w `data/` (wersja zainstalowana: `%LOCALAPPDATA%\dev.tony.jane`).
Okno rdzenia nasłuchuje tylko na `127.0.0.1` z losowym tokenem.

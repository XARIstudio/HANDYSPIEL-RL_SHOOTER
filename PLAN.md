# PLAN: Real-Life-Shooter (Arbeitstitel)

Lasertag mit dem Handy. Die Kamera zeigt die echte Umgebung, darüber liegt eine
realistische Waffe. Wer den Freund im Fadenkreuz hat und abdrückt, trifft ihn,
und auf dessen Handy kommt der Treffer an.

Stand: Planung fertig, noch kein Spielcode. Nächster Schritt: **Etappe 1**.

## Entschieden (Rene, 27.12.2026)

| Thema | Entscheidung |
|---|---|
| Spielart | Echte Kamera, echte Gegner, Handy ist die Waffe |
| Look | Echtes Kamerabild, realistische Waffen und Effekte. Kein Comic, kein Neon |
| Erste Version | Nur 1 gegen 1 |
| Verbindung | Über einen Online-Dienst mit Raumcode, auch mit mobilen Daten |
| Sieg | Meiste Abschüsse auf Zeit, mit Wiedereinstieg |
| Waffen | Pistole, Sturmgewehr, Schrotflinte, Scharfschützengewehr, Feuerball. Je Typ ein Modell |
| Später | 3 bis 6 Spieler, alle gegen alle oder 2 Teams, dann Modi wie Capture the Flag |

Das Beispielvideo (Instagram-Reel) konnte beim Planen nicht geöffnet werden.
Schickt Rene Screenshots oder eine Aufnahme, dann vor Etappe 3 damit abgleichen.

## Ablauf einer Runde

1. Startbildschirm: „Raum erstellen“, „Beitreten“, „Solo testen“.
2. Host bekommt einen 5-stelligen Code, dazu QR-Code und Link zum Teilen.
3. Beide erlauben die Kamera, sehen „Verbunden“ und tippen auf „Bereit“.
4. Countdown 10 Sekunden zum Verteilen, dann Runde (3, 5 oder 10 Minuten, Standard 5).
5. Leben auf 0: 4 Sekunden raus, danach 2 Sekunden unverwundbar.
6. Ende: Abschüsse, Tode, Trefferquote, „Revanche“.

## Bedienung (Hochformat, eine oder zwei Hände)

- Zielen: Handy bewegen. Das Fadenkreuz sitzt fest in der Bildmitte.
- Feuerknopf groß unten rechts, gedrückt halten = Dauerfeuer beim Sturmgewehr.
- Waffenleiste unten, Nachladen daneben. Leeres Magazin lädt von selbst nach.
- Scharfschützengewehr: eigener Zoom-Knopf.
- Feuerball: halten zum Aufladen, loslassen zum Werfen.
- Oben: Leben, Restzeit, Punktestand. Knöpfe mindestens 56 px, Safe-Area beachten.

## Waffen: Startwerte (100 Leben, alles in einer Datei `weapons.ts`)

| Waffe | Schaden | Schüsse/s | Magazin | Nachladen | Besonderheit |
|---|---|---|---|---|---|
| Pistole | 20 | 4, einzeln | 12 | 1,4 s | Sehr genau |
| Sturmgewehr | 9 | 9, Dauerfeuer | 30 | 2,2 s | Streuung wächst beim Halten |
| Schrotflinte | 8 × 10 | 1,1 | 6 | 2,8 s | Stark nah, schwach auf Distanz |
| Scharfschütze | 75 | 0,7 | 5 | 3,0 s | 4-fach-Zoom, ohne Zoom ungenau |
| Feuerball | 45 + 15 Brand über 3 s | alle 6 s | – | – | Flugzeit, man kann ausweichen |

Kopftreffer zählen doppelt, außer beim Feuerball. Werte nach echten Tests anpassen.

## Technik

- **Vite + TypeScript**, rein statische Seite. Kein eigener Server, keine Datenbank.
- **Kamera:** `<video playsinline muted>` mit Rückkamera, darüber ein transparentes Three.js-Canvas, darüber die Bedienung als HTML.
- **Personenerkennung auf dem Gerät:** `@mediapipe/tasks-vision`, ObjectDetector mit EfficientDet-Lite0, nur Klasse `person`. Hinter einem Interface `Detector`, damit das Modell austauschbar bleibt.
- **Verbindung:** PeerJS. Dessen kostenloser Dienst stellt nur den Kontakt her, danach reden die Handys direkt miteinander. Hinter einem Interface `Transport`.
- **3D-Waffen:** Three.js mit PBR-Material. Modelle als GLB unter `public/models/`, nur mit freier Lizenz (am besten CC0), Quelle in `CREDITS.md`. Keine echten Markennamen oder Logos.
- **Ton:** WebAudio, erzeugt oder CC0-Dateien.

```
src/
  main.ts            Start und Bildschirmwechsel
  camera.ts          Kamera, Zoom, Wake Lock
  detect/            Detector-Interface, MediaPipe, Mock für Tests
  combat/            weapons.ts, Trefferlogik, Leben (reine Logik, testbar)
  net/               Transport-Interface, PeerJS, Mock, Nachrichten
  render/            Waffen, Mündungsfeuer, Feuerball, Treffereffekte
  ui/                Start, Lobby, HUD, Ergebnis
  audio.ts
```

### Trefferlogik

- Erkennung läuft 10- bis 15-mal pro Sekunde auf einem kleinen Bild, die Boxen werden dazwischen weitergerechnet. Die Anzeige läuft unabhängig davon mit 30+ fps.
- Erkannt wird auf dem **Bildausschnitt um das Fadenkreuz**, nicht auf dem ganzen Bild. Das bringt Reichweite, besonders beim Zoom.
- Jeder Schuss prüft Fadenkreuz plus Streuung gegen die Box. Kopf = obere 15 %, mittlere Hälfte der Breite.
- Entfernung grob aus der Boxhöhe schätzen (für die Schrotflinte).
- Der Feuerball prüft den Treffer erst bei Ankunft, nicht beim Abwurf.
- Deckung klappt von selbst: Wer nicht zu sehen ist, wird nicht getroffen.
- Bei 1 gegen 1 gilt jede erkannte Person als Gegner. Also ohne Zuschauer im Bild spielen.

### Netzwerk

- Der Schütze meldet `hit {id, weapon, zone, damage}`. Der Getroffene zieht sich das Leben ab und meldet `state` oder `death {killer}` zurück. Doppelte `id` ignorieren.
- Der Host führt Uhr und Punktestand und schickt beides jede Sekunde.
- Verbindung weg: 15 Sekunden Wiederverbinden versuchen, Runde pausiert.
- Von Anfang an mit Spieler-IDs und Liste arbeiten, nicht mit „ich/der andere“. Später verteilt der Host an alle.
- Im Kanal laufen nur Spieldaten. **Kamerabilder verlassen das Handy nie.**

### Bekannte Stolperfallen

- Kamera geht nur über HTTPS, nicht als lokal geöffnete Datei und oft nicht in In-App-Browsern (Instagram, WhatsApp). Dann Hinweis „In Safari/Chrome öffnen“.
- Kamera und Ton erst nach einem Tippen starten. Kamera nach App-Wechsel neu starten.
- iPhone-Safari kann nicht vibrieren: Treffer immer auch mit Bild und Ton zeigen.
- Kamera-Zoom per Browser ist unzuverlässig, deshalb digital zoomen (Ausschnitt vergrößern).
- Das kostenlose PeerJS-Relay für schwierige Mobilfunknetze ist ohne Garantie. Im echten Netz testen, sonst Alternative vorschlagen und Rene fragen.
- `storage.googleapis.com` (MediaPipe-Modelle) war beim Planen aus der Cloud-Umgebung gesperrt (403). Lösung: Das Modell im GitHub-Actions-Build laden, in `dist/` ablegen und die Datei prüfen. Lokal den Mock-Detector nutzen.
- Erkennung und WASM sind mehrere MB groß: Ladebalken zeigen und cachen.

### Sicherheit

Hinweis vor dem ersten Spiel: nur mit Leuten, die mitmachen, nicht an Straßen,
Umgebung im Blick behalten, keine Waffenattrappen dazu. Mündungsfeuer nicht als
grelles Vollbild-Blitzen (Fotosensibilität).

## Veröffentlichen und Testen

GitHub Pages per GitHub Actions, bei jedem Push auf `main`.
Adresse: `https://xaristudio.github.io/HANDYSPIEL-RL_SHOOTER/` (Vite `base` passend setzen).

Das muss Rene einmal selbst machen:

1. Pages verfügbar machen: Bei einem privaten Repo braucht es GitHub Pro. Mit Gratis-Konto muss das Repo öffentlich sein. Die Seite selbst ist in beiden Fällen für jeden mit dem Link erreichbar.
2. Repo → Settings → Pages → Source: „GitHub Actions“.

Vercel oder andere Anbieter nur nach ausdrücklichem Ja (siehe CLAUDE.md).

## Etappen

### Etappe 1: Solo-Test, der Beweis, dass es sich gut anfühlt
- [ ] Projektgerüst, Pages-Deploy, Startbildschirm, Sicherheitshinweis
- [ ] Kamera, Personenerkennung, Fadenkreuz reagiert auf Personen
- [ ] Alle 4 Waffen und Feuerball mit Modell, Rückstoß, Mündungsfeuer, Ton, Nachladen
- [ ] Trefferlogik mit Kopftreffern, Trefferanzeige, Schadenszahlen
- [ ] Testanzeige (`?debug=1`): Boxen, fps, Erkennungen pro Sekunde
- [ ] Unit-Tests für `combat/`

**Fertig, wenn:** Auf Renes Handy mindestens 30 fps und 10 Erkennungen/s laufen und
Treffer auf eine stehende Person bei 2, 5 und 10 m gemessen sind. Reicht 10 m nicht,
erst die Erkennung verbessern, dann weiter.

### Etappe 2: 1 gegen 1
- [ ] Raumcode, QR-Code, Link teilen, Lobby, Bereit, Countdown
- [ ] Treffer, Leben, Ausscheiden, Wiedereinstieg, Uhr, Punktestand, Ergebnis, Revanche
- [ ] Wiederverbinden
- [ ] Automatischer Test mit zwei Browserfenstern und Mock-Detector

**Fertig, wenn:** Zwei echte Handys eine 5-Minuten-Runde ohne Abbruch spielen, einmal
im WLAN und einmal beide mit mobilen Daten.

### Etappe 3: Richtig geil machen
- [ ] Bessere Waffenmodelle und Animationen, Blut-freie Treffereffekte auf der Person
- [ ] Feuerball mit Glut, Rauch, Explosion und Lichtschein
- [ ] Balancing nach echten Runden, Ansagen („Doppelabschuss“), Installieren als App

### Etappe 4: 3 bis 6 Spieler
- [ ] Alle gegen alle und 2 Teams
- [ ] Erkennen, wer getroffen wurde: Farbe des Oberteils in der Lobby scannen, bei Teams zwei klare Farben. Unsicher = kein Treffer

### Etappe 5: Modi und Attacken
- [ ] Capture the Flag (ein Handy oder ausgedruckter QR-Code als Flagge)
- [ ] Weitere Attacken: Blitz, Eis, Granate, Schild

## Arbeitsweise

- Eine Etappe nach der anderen. Nach jeder Etappe stoppen, Link schicken, auf Renes Test warten.
- Erledigtes hier abhaken, neue Entscheidungen oben eintragen.
- Kurz und einfach auf Deutsch antworten. Rene arbeitet meist am Handy.

# PLAN: Real-Life-Shooter (Arbeitstitel)

Lasertag mit dem Handy. Die Kamera zeigt die echte Umgebung, darüber liegt eine
realistische Waffe. Wer den Freund im Fadenkreuz hat und abdrückt, trifft ihn,
und auf dessen Handy kommt der Treffer an.

Stand: **Etappe 1 ist fertig, die Messziele sind am echten Handy erreicht.** **Etappe 2 ist mit zwei Handys getestet und läuft.** **Etappe 3 ist getestet und läuft.** **Etappe 4 ist gebaut und wartet auf den Test mit mindestens drei Handys.** Etappe 5 erst danach.

## Entschieden (27.12.2026)

| Thema | Entscheidung |
|---|---|
| Spielart | Echte Kamera, echte Gegner, Handy ist die Waffe |
| Look | Echtes Kamerabild, realistische Waffen und Effekte. Kein Comic, kein Neon |
| Haltung | **Querformat**, Handy quer in beiden Händen |
| Waffenmodelle | Eigene Modelle, mit Blender per Skript gebaut (`blender/`). Ziel ist extrem realistisch |
| Erste Version | Nur 1 gegen 1 |
| Ab 3 Spielern | Jeder gegen jeden oder 2 Teams, bis 6 Leute. Kleidung wird vor der Runde gescannt. Zu zweit geht es weiter ohne Scan |
| Verbindung | Über einen Online-Dienst mit Raumcode, auch mit mobilen Daten |
| Sieg | Meiste Abschüsse auf Zeit, mit Wiedereinstieg |
| Waffen | Pistole, Sturmgewehr, Schrotflinte, Scharfschützengewehr, Feuerball. Je Typ ein Modell |
| Reihenfolge | Erst alle Etappen der Reihe nach, dass es funktioniert. Danach Stück für Stück alles top ausarbeiten: Grafik mit Blender, Rückstoß, Sounds, Effekte |
| Später | Modi wie Capture the Flag |

Das Beispielvideo (Instagram-Reel) konnte beim Planen nicht geöffnet werden.
Kommen Screenshots oder eine Aufnahme nach, dann vor Etappe 3 damit abgleichen.

## Ablauf einer Runde

1. Startbildschirm: „Raum erstellen“, „Beitreten“, „Solo testen“.
2. Host bekommt einen 5-stelligen Code, dazu QR-Code und Link zum Teilen.
3. Alle erlauben die Kamera. Der Host wählt Modus und Zeit. Ab drei Leuten: auf einen Namen tippen und die Kleidung scannen (5 Sekunden, einmal umdrehen). Dann tippen alle auf „Bereit“.
4. Countdown 10 Sekunden zum Verteilen, dann Runde (3, 5 oder 10 Minuten, Standard 5).
5. Leben auf 0: 4 Sekunden raus, danach 2 Sekunden unverwundbar.
6. Ende: Abschüsse, Tode, Trefferquote, „Revanche“.

## Bedienung (Querformat, zwei Hände)

- Zielen: Handy bewegen. Das Fadenkreuz sitzt fest in der Bildmitte.
- Feuerknopf groß unten rechts, gedrückt halten = Dauerfeuer beim Sturmgewehr.
- Waffenleiste unten links, Nachladen neben dem Feuerknopf. Leeres Magazin lädt von selbst nach.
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
- **MediaPipe bleibt auf 0.10.21.** Neuere Versionen (geprüft: 1.5.0) senden Nutzungsdaten an Google. Nicht einfach hochziehen.
- **Personenerkennung auf dem Gerät:** `@mediapipe/tasks-vision`, ObjectDetector mit EfficientDet-Lite0, nur Klasse `person`. Hinter einem Interface `Detector`, damit das Modell austauschbar bleibt.
- **Verbindung:** PeerJS. Dessen kostenloser Dienst stellt nur den Kontakt her, danach reden die Handys direkt miteinander. Hinter einem Interface `Transport`.
- **3D-Waffen:** Three.js mit PBR-Material. Die GLB-Dateien in `src/assets/models/` baut `blender/build.py`, siehe „Grafik und Ton neu erzeugen“. Fremde Modelle nur mit freier Lizenz (am besten CC0), Quelle in `CREDITS.md`. Keine echten Markennamen oder Logos.
- **Spiegelungen:** `render/surround.ts` baut aus dem Kamerabild eine grobe Rundumsicht, höchstens alle 0,7 s und nur, wenn sich das Bild ändert (rechenintensiv). Die Waffe übernimmt so Licht und Farbe der echten Umgebung.
- **Feuer, Rauch, Explosion:** kurze Filme aus einer eigenen Strömungssimulation (`blender/feuer.py`), abgespielt in `render/flipbook.ts`.
- **Bewegungssensor:** `motion.ts`. Die Waffe zieht beim Drehen träge nach, Rauch bleibt an seinem Platz. Das iPhone fragt einmal um Erlaubnis, ohne geht es auch.
- **Ton:** WebAudio. Schüsse und Mechanik rechnet `blender/toene.py` vor, kurze Signaltöne entstehen in `audio.ts`.
- **App:** `src/sw.js` speichert die Dateien, `vite.config.ts` trägt beim Bauen die Liste ein.

```
src/
  main.ts            Start und Bildschirmwechsel
  camera.ts          Kamera, Zoom, Wake Lock
  detect/            Detector-Interface, MediaPipe, Mock für Tests, look.ts (Farben der Kleidung)
  combat/            weapons.ts, Trefferlogik, Leben, identify.ts (wer ist das?)
  net/               Transport-Interface, PeerJS, Mock, Nachrichten
  render/            Waffen, Mündungsfeuer, Feuerball, Treffereffekte
  ui/                Start, Lobby, Scan, HUD, Ergebnis
  audio.ts           Ton
  motion.ts          Bewegungssensor
  assets/            Fertige Modelle, Effekte, Töne (nicht von Hand ändern)
blender/             Skripte, die diese Dateien erzeugen
dev/stage.html       Waffen und Effekte ohne Kamera ansehen (`npm run dev`)
```

### Grafik und Ton neu erzeugen

Braucht Python mit `bpy numpy scipy pillow lameenc`, sonst nichts. Kein Teil des normalen Builds.

```
python blender/build.py rifle            eine Waffe, etwa 3 bis 4 min (--size 512 für eine schnelle Vorschau)
python blender/feuer.py explosion        etwa 4 min (--fast für eine Vorschau)
python blender/toene.py pistol1          Sekunden
```

Bewegliche Teile heißen `action`, `magazine`, `pump`, `bolt`, der Rest `body`. Mündung und
Auswurf stehen in `render/models.ts`. Zeiten für Durchladen und Nachladen stehen nur in
`render/viewmodel.ts` (`CYCLE`, `RELOAD`), der Ton richtet sich danach.

### Trefferlogik

- Erkennung läuft 10- bis 15-mal pro Sekunde auf einem kleinen Bild, die Boxen werden dazwischen weitergerechnet. Die Anzeige läuft unabhängig davon mit 30+ fps.
- Erkannt wird auf dem **Bildausschnitt um das Fadenkreuz**, nicht auf dem ganzen Bild. Das bringt Reichweite, besonders beim Zoom.
- Jeder Schuss prüft Fadenkreuz plus Streuung gegen die Box. Kopf = obere 15 %, mittlere Hälfte der Breite.
- Entfernung grob aus der Boxhöhe schätzen (für die Schrotflinte).
- Der Feuerball prüft den Treffer erst bei Ankunft, nicht beim Abwurf.
- Deckung klappt von selbst: Wer nicht zu sehen ist, wird nicht getroffen.
- Bei 1 gegen 1 gilt jede erkannte Person als Gegner. Also ohne Zuschauer im Bild spielen.

### Wer wurde getroffen? (ab 3 Spielern)

- `detect/look.ts` misst die Farbverteilung von Oberteil und Hose aus dem Bild, auf dem gerade erkannt wurde. Der Scan fasst bis zu 4 Ansichten (vorne, hinten, Seite) zusammen. An die anderen Handys gehen nur diese Zahlen, nie ein Bild.
- `combat/identify.ts` vergleicht jede verfolgte Person über mehrere Bilder mit allen Mitspielern. Unter `MIN_SCORE` ist es ein Fremder, liegt der Zweite näher als `MARGIN`, ist es unsicher. Beides = kein Treffer, das Fadenkreuz zeigt „unsicher“.
- Teams: Klar sein muss nur, welches Team es ist. Eigenes Team ist geschützt, das Fadenkreuz wird grün.
- Die Lobby warnt, wenn zwei Leute sich zu ähnlich sehen (`TWINS`).
- Die Testanzeige zeigt unter jeder Box, wie gut wer passt (0 bis 100). Damit lassen sich die drei Werte nach echten Runden nachstellen.
- Geprüft bisher nur mit gerechneten Farben und einem Foto mit echten Menschen in verschiedenem Licht. Schwierig: alle in dunklen Jacken, Scan drinnen und Spiel draußen.

### Netzwerk

- Der Schütze meldet `hit`. Der Getroffene zieht sich das Leben ab und meldet `beat` (Lebenszeichen mit Leben und Zählern) und `death` zurück. Alle Nachrichten stehen in `src/net/messages.ts`, dort wird auch geprüft, was hereinkommt. Ändert sich das Format, `PROTOCOL` hochzählen. Doppelte `id` ignorieren.
- Der Host führt Uhr und Punktestand und schickt beides jede Sekunde.
- Verbindung weg: Ist ohne die Person kein Gegner mehr da, pausiert die Runde bis zu 15 Sekunden. Sonst spielen die anderen weiter, der Platz bleibt 60 Sekunden frei.
- Neu dazukommen geht nur zwischen den Runden.
- Immer mit Spieler-IDs und Liste arbeiten, nicht mit „ich/der andere“. Der Host verteilt an alle.
- Namen gibt sich jeder selbst. Sie liegen nur auf dem eigenen Handy und gehen nur an die Leute im Raum.
- Gäste sprechen nur mit dem Host. Geht der Host, ist der Raum zu. Lädt der Gast neu, kommt er mit seinem Stand zurück.
- Zum Verbinden sehen der PeerJS-Dienst und der STUN-Server von Google (Standard bei PeerJS) die IP-Adressen der Handys, sonst nichts.
- Im Kanal laufen nur Spieldaten. **Kamerabilder verlassen das Handy nie.**

### Bekannte Stolperfallen

- Kamera geht nur über HTTPS, nicht als lokal geöffnete Datei und oft nicht in In-App-Browsern (Instagram, WhatsApp). Dann Hinweis „In Safari/Chrome öffnen“.
- Kamera und Ton erst nach einem Tippen starten. Kamera nach App-Wechsel neu starten.
- iPhone-Safari kann nicht vibrieren: Treffer immer auch mit Bild und Ton zeigen.
- Kamera-Zoom per Browser ist unzuverlässig, deshalb digital zoomen (Ausschnitt vergrößern).
- Das kostenlose PeerJS-Relay für schwierige Mobilfunknetze ist ohne Garantie. Im echten Netz testen, sonst Alternative vorschlagen und nachfragen.
- Das Modell lädt `scripts/fetch-assets.mjs` bei jedem Build und prüft die Prüfsumme. Es liegt nicht im Repo. Ohne echte Personen testen: `?mock=1` (läuft herum), `?mock=still` oder `?mock=test` (Personen mit Kleiderfarben aus `rlsPeople`, für den automatischen Test). Erkennung erzwingen: `?ki=cpu` oder `?ki=gpu`.
- Der Worker für die Erkennung läuft nur im fertigen Build (`npm run build && npm run preview`), mit `npm run dev` ohne Worker.
- iPhone: Vollbild geht nur über „Zum Home-Bildschirm“. Die Ausrichtungssperre muss aus sein.
- Erkennung und WASM sind mehrere MB groß: Ladebalken zeigen und cachen.

### Sicherheit

Hinweis vor dem ersten Spiel: nur mit Leuten, die mitmachen, nicht an Straßen,
Umgebung im Blick behalten, keine Waffenattrappen dazu. Mündungsfeuer nicht als
grelles Vollbild-Blitzen (Fotosensibilität).

## Veröffentlichen und Testen

GitHub Pages per GitHub Actions, bei jedem Push auf `main`.
Adresse: `https://xaristudio.github.io/HANDYSPIEL-RL_SHOOTER/` (Vite `base` passend setzen).

Eingerichtet: Repo ist **öffentlich**, Pages ist an (Source: GitHub Actions).
Vor jedem Commit läuft `npm run check` (keine Schlüssel, nichts Persönliches).

Vercel oder andere Anbieter nur nach ausdrücklichem Ja (siehe CLAUDE.md).

## Etappen

### Etappe 1: Solo-Test, der Beweis, dass es sich gut anfühlt
- [x] Projektgerüst, Pages-Deploy, Startbildschirm, Sicherheitshinweis
- [x] Kamera, Personenerkennung, Fadenkreuz reagiert auf Personen
- [x] Alle 4 Waffen und Feuerball mit Modell, Rückstoß, Mündungsfeuer, Ton, Nachladen
- [x] Trefferlogik mit Kopftreffern, Trefferanzeige, Schadenszahlen
- [x] Testanzeige (`?debug=1`): Boxen, fps, Erkennungen pro Sekunde
- [x] Unit-Tests für `combat/`

**Fertig, wenn:** Auf dem Testhandy mindestens 30 fps und 10 Erkennungen/s laufen und
Treffer auf eine stehende Person bei 2, 5 und 10 m gemessen sind. Reicht 10 m nicht,
erst die Erkennung verbessern, dann weiter.
Die Testanzeige hat dafür Messknöpfe für 2, 5 und 10 m und „Teilen“.

- [x] Erste Messung (27.12.2026): Treffer 94 % / 100 % / 100 % bei 2 / 5 / 10 m, 13 Erkennungen/s, aber nur 13 bis 14 Bilder/s. Ursache: Der Worker startete nicht, weil MediaPipe am Browsernamen scheiterte. Behoben.
- [x] Zweite Messung (iPhone, Chrome): 100 % Treffer bei 2, 5 und 10 m, 46 Bilder/s, 12 Erkennungen/s. **Ziel erreicht.** Entfernung danach um 14 % korrigiert.

### Etappe 2: 1 gegen 1
- [x] Raumcode, QR-Code, Link teilen, Lobby, Bereit, Countdown
- [x] Treffer, Leben, Ausscheiden, Wiedereinstieg, Uhr, Punktestand, Ergebnis, Revanche
- [x] Wiederverbinden
- [x] Automatischer Test mit zwei Browserfenstern (seit Etappe 4 auch mit drei) und Mock-Detector: `npm run e2e`, mit `E2E_ECHT=1` über den echten Dienst (braucht ein installiertes Playwright)
- [x] Runde mit zwei echten Handys gespielt (27.12.2026): läuft
- [ ] Runde, bei der beide mobile Daten benutzen (nicht einzeln bestätigt)

**Fertig, wenn:** Zwei echte Handys eine 5-Minuten-Runde ohne Abbruch spielen, einmal
im WLAN und einmal beide mit mobilen Daten.

### Etappe 3: Richtig geil machen
- [x] Realistische Waffen in Blender gebaut, als GLB eingebunden, spiegeln die echte Umgebung
- [x] Rückstoß (schlagartig, um Hand oder Schulter), Bild wackelt mit, neue Sounds mit Hall und Mechanik
- [x] Bessere Animationen (Durchladen, Magazinwechsel, Hülsen), Blut-freie Treffereffekte auf der Person
- [x] Feuerball mit Glut, Rauch, Explosion und Lichtschein
- [x] Ansagen („Doppelabschuss“, Serien), Installieren als App
- [x] Test am echten Handy (27.12.2026): läuft. Zu Bildern pro Sekunde und Klang gab es keine Einzelheiten
- [ ] Balancing nach echten Runden (Werte sind noch die Startwerte, Rückmeldung fehlt)

Ideen zum Ausarbeiten danach: Hände mit Handschuhen an der Waffe, Aufnahmen echter
Schüsse mit freier Lizenz, Treffer als Umriss der Person statt an einem Punkt.

### Etappe 4: 3 bis 6 Spieler
- [x] Räume bis 6 Leute, Namen, jeder gegen jeden und 2 Teams
- [x] Kleidung in der Lobby scannen, Warnung bei zu ähnlicher Kleidung
- [x] Erkennen, wer getroffen wurde. Unsicher = kein Treffer
- [x] Runde läuft weiter, wenn jemand geht oder die Verbindung verliert
- [x] Meldungen „wer hat wen erwischt“, Rangliste, Teamstand
- [ ] Test mit mindestens drei echten Handys: Erkennt das Handy die richtigen Leute?

**Fertig, wenn:** Drei oder mehr Leute eine Runde spielen und Treffer bei der richtigen
Person ankommen.

### Etappe 5: Modi und Attacken
- [ ] Capture the Flag (ein Handy oder ausgedruckter QR-Code als Flagge)
- [ ] Weitere Attacken: Blitz, Eis, Granate, Schild

## Arbeitsweise

- Eine Etappe nach der anderen. Nach jeder Etappe stoppen, Link schicken, auf das Testergebnis warten.
- Erledigtes hier abhaken, neue Entscheidungen oben eintragen.
- Kurz und einfach auf Deutsch antworten, passend fürs Handy.

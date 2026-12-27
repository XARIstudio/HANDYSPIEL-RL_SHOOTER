# CLAUDE.md

Privates Spaßprojekt: ein kleines Handyspiel.
Komplett eigenständig. Es hat nichts mit anderen Projekten, Firmen oder Kunden zu tun.

## Grenzen (gelten immer)

- **Nur dieses Repo.** Keine anderen Repos hinzufügen, lesen oder ändern.
- **Nichts aus anderen Projekten oder internen Systemen.** Keine Regeln, Skills,
  Vorlagen, Daten, Texte, Farben, Logos oder Code daraus übernehmen, auch nicht
  teilweise oder als Vorbild.
- **Keine Konnektoren** (Supabase, Vercel usw.), auch wenn sie verbunden sind.
  Einzige Ausnahme: GitHub, und nur für dieses Repo.
- Wird doch etwas davon gebraucht: vorher fragen und auf ein Ja warten.

## Dieses Repo ist öffentlich

- Alles hier kann jeder lesen, auch alte Stände, Commit-Texte und Branches.
- **Nie hinein:** API-Keys, Passwörter, Tokens, `.env`-Dateien, echte Namen,
  E-Mails, Adressen, Telefonnummern, Gerätenamen, lokale Pfade, interne Namen,
  Fotos oder Aufnahmen von Personen, Bilder mit Standortdaten.
- Braucht etwas einen Schlüssel: nicht einbauen, erst nachfragen. Auch im fertigen
  Spiel kann ihn jeder auslesen.
- `npm run check` prüft das vor jedem Commit automatisch. Nicht umgehen. Es findet
  nicht alles, deshalb den Diff vor dem Push selbst durchlesen.

## Das Spiel

- Läuft im Handy-Browser, im **Querformat**, mit Touch-Steuerung.
- Kein eigener Server, keine Datenbank. Spielstände höchstens lokal im Browser.
- Ausnahme (bewusst entschieden): ein Online-Dienst, der zwei Handys per
  Raumcode verbindet. Kamerabilder verlassen das Handy nie.
- Der komplette Plan mit Etappen steht in [PLAN.md](PLAN.md). Vor jeder Arbeit
  lesen, danach aktuell halten.

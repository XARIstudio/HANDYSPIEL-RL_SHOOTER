// Dieses Repo ist öffentlich. Bricht ab, wenn eine Datei nach Schlüssel oder
// persönlichen Daten aussieht. Geprüft wird der vorgemerkte Stand (git index).
import { execFileSync } from 'node:child_process'

const git = (...a) => execFileSync('git', a, { maxBuffer: 256 * 1024 * 1024 })

const BAD_FILES = /(^|\/)(\.env[^/]*|id_(rsa|ed25519)[^/]*|credentials[^/]*|[^/]+\.(pem|key|p12|pfx|keystore|jks))$/i
const RULES = [
  ['Privater Schlüssel', /-----BEGIN [A-Z ]*PRIVATE KEY/],
  ['AWS-Schlüssel', /\bAKIA[0-9A-Z]{16}\b/],
  ['Google-Schlüssel', /\bAIza[0-9A-Za-z_-]{30,}/],
  ['GitHub-Token', /\b(gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/],
  ['API-Schlüssel', /\b(sk|pk|rk)[-_](live|test|ant|proj)?[-_]?[A-Za-z0-9_-]{20,}/],
  ['Slack-Token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Anmelde-Token (JWT)', /\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}/],
  ['Fest eingetragenes Geheimnis', /(api[_-]?key|secret|passwor[dt]|passwd|access[_-]?token|auth[_-]?token)["']?\s*[:=]\s*["'][^"'\s]{8,}["']/i],
  ['Zugangsdaten in Adresse', /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"']+:[^\s/@"']+@/i],
  ['E-Mail-Adresse', /\b[A-Za-z0-9._%+-]+@(?!users\.noreply\.github\.com|example\.)[A-Za-z0-9-]+\.[A-Za-z]{2,}\b/],
  ['Lokaler Pfad mit Benutzername', /(\/home\/|\/Users\/|[A-Z]:\\Users\\)[A-Za-z0-9._-]+/],
]

const found = []
for (const file of git('ls-files', '-z').toString().split('\0').filter(Boolean)) {
  if (BAD_FILES.test(file)) found.push(`${file}: solche Dateien gehören nicht ins Repo`)
  const data = git('show', `:${file}`)
  // Handyfotos tragen oft Standort und Gerät in den Metadaten
  if (/\.(jpe?g|heic|tiff?|webp|png)$/i.test(file) && /Exif\0|eXIf/.test(data.toString('latin1'))) found.push(`${file}: Bild mit Metadaten (Standort, Gerät)`)
  if (data.includes(0)) {
    // Erzeugte Dateien (Modelle, Python-Zwischenstände) verraten sonst, auf welchem Rechner sie entstanden sind
    if (/(\/(home|Users|root|tmp)\/|[A-Z]:\\Users\\)[A-Za-z0-9._-]{2,}/.test(data.toString('latin1'))) found.push(`${file}: lokaler Pfad in einer Binärdatei`)
    continue
  }
  // Paketnamen wie three@0.1 im Lockfile sind keine E-Mails, Schlüssel werden trotzdem gesucht
  const rules = file === 'package-lock.json' ? RULES.filter(([n]) => n !== 'E-Mail-Adresse') : RULES
  data.toString('utf8').split('\n').forEach((line, i) => {
    for (const [name, re] of rules) if (re.test(line)) found.push(`${file}:${i + 1}: ${name}`)
  })
}

if (found.length) {
  console.error('Gestoppt, das darf nicht in ein öffentliches Repo:\n  ' + found.join('\n  '))
  process.exit(1)
}
console.log('Prüfung fürs öffentliche Repo: sauber')

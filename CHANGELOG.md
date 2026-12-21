# Jurnalul modificărilor

Modificările importante din e-Management ANSC. Formatul urmează [Keep a Changelog](https://keepachangelog.com/), iar versiunile [Semantic Versioning](https://semver.org/) (vezi [docs/RELEASING.md](docs/RELEASING.md)).

## [Nelansat]

## [2.0.7] - 2026-12-21

### Modificat

- **Document nou / Modifică documentul:** fereastra are aceeași înălțime la toți pașii, aproape tot ecranul (cu o margine de 32 px sus și jos), așa că nu mai sare de la un pas la altul. Antetul cu pașii și butoanele „Înapoi” / „Înainte” stau pe loc, iar conținutul lung (de ex. multe etichete) se derulează în interior. Fiecare pas își umple înălțimea: descrierea se lungește, zona de tragere a fișierelor ocupă spațiul liber (și se micșorează când lista de fișiere crește), panourile de la etichete și semnare au aceeași înălțime, iar cele patru carduri de la verificare împart ecranul în mod egal.

## [2.0.6] - 2026-12-21

### Corectat

- **Document nou, pasul „Etichete și acces”:** o categorie cu foarte multe etichete nu mai lasă un gol mare sub prima coloană. O categorie lungă continuă acum în coloana următoare (titlul rămâne lângă primele etichete, nicio etichetă nu se rupe în două), așa că toate coloanele au aceeași înălțime.

## [2.0.5] - 2026-12-21

### Modificat

- **Document nou / Modifică documentul:** fereastra ocupă aproape toată lățimea ecranului (până la 2000 px, cu o margine de 32 px pe fiecare parte). La pasul „Etichete și acces”, categoriile de etichete se așază în coloane, câte încap (3 pe un ecran Full HD, 2 pe un laptop de 1366 px), fiecare categorie rămânând întreagă, iar coloana „Acces” are o lățime fixă (340–420 px), cu opțiunile, subdiviziunile și persoanele una sub alta.

## [2.0.4] - 2026-12-21

### Modificat

- **Document nou / Modifică documentul:** fereastra este puțin mai lată (1260 px în loc de 1080 px), iar la pasul „Etichete și acces” etichetele primesc trei cincimi din lățime, ca listele lungi de etichete să ocupe mai puține rânduri.
- **Setări:** trei coloane egale și simetrice: e-mailul (SMTP), apoi asistenții AI și e-mailul de test, apoi exportul și importul. Panourile din fiecare rând au aceeași înălțime, iar butoanele stau la baza fiecăruia. Câmpurile SMTP nu se mai înghesuie: serverul, expeditorul și adresa aplicației au rândul lor, „Securitate” nu mai este tăiat, iar verificarea prin e-mail de test are propriul panou.

### Securitate

- Dependența indirectă `minimatch` (prin `@fastify/static` → `glob`) actualizată la 11.0.20, pentru avertismentele GHSA-cf2h-pxjq-68xw, GHSA-c859-jr93-m5j4 și GHSA-hqmv-qgp3-jx75.

## [2.0.3] - 2026-12-21

Doar documentație și publicarea versiunilor: aplicația nu se schimbă.

### Adăugat

- [docs/API.md](docs/API.md): toate rutele `/api/*` și uneltele MCP, ce face fiecare, cum și de ce, cu rolurile cerute.

### Modificat

- Versiunile urmează convenția comună tuturor aplicațiilor web Akulav ([docs/RELEASING.md](docs/RELEASING.md)): un tag `vX.Y.Z` rulează din nou verificările, compară tagul cu `package.json`, ia notele din acest fișier și publică arhivele cu codul sursă (.zip, .tar.gz) împreună cu `ecancelarie-X.Y.Z-SHA256SUMS.txt`.
- CI (`ci.yml`) are aceleași două joburi ca peste tot: **Version** (`package.json` și acest fișier au aceeași versiune) și **Checks** (`npm ci`, sintaxa, pornirea serverului, `/api/me` cere autentificare).
- README în formatul comun (insigne, link de descărcare, lista documentației).

## [2.0.2] - 2026-12-14

### Adăugat
- **Versiuni pe GitHub.** O etichetă `vX.Y.Z` publică automat versiunea, cu notele din acest jurnal și codul sursă
  (`ecancelarie-vX.Y.Z.tar.gz`). README-ul are acum legătura „Descărcați ultima versiune” și insignele de versiune,
  descărcări și build (cu numele nou al depozitului, `ecancelarie`).

## [2.0.1] - 2026-12-07

### Corectat
- Numele lungi de fișiere nu mai lățesc fereastra documentului sau cardul: se taie cu „…”, iar numele întreg apare
  la trecerea cu mausul (pasul „Semnare și informare”, fișierele, semnarea, informarea, verificarea).

## [2.0.0] - 2026-12-07

### Adăugat
- **Semnarea pe fiecare PDF.** Se semnează doar fișierele PDF. La încărcare, pentru fiecare PDF se bifează „Spre
  semnare” și se aleg semnatarii și ordinea lor; PDF-urile au lanțuri separate, care merg în paralel, iar aceeași
  persoană poate semna mai multe PDF-uri ale aceluiași document (le semnează pe fiecare). Fiecare PDF își are
  versiunea semnată, starea și butoanele de semnare în cardul documentului.
- **Spre informare** (înlocuiește avizarea): la fișierele Word / Excel, oricine vede documentul își încarcă propria
  versiune și / sau un comentariu de cel mult 256 de caractere, până la un termen opțional. Toate contribuțiile sunt
  vizibile în document; autorul le poate șterge, fiecare și-o poate șterge pe a sa cât timp informarea este deschisă.

### Modificat
- Refuzul semnării se face pe un PDF: se anulează doar semnăturile acelui fișier, iar autorul îl repune în circulație
  (cu o versiune nouă sau fără); documentul rămâne vizibil, iar celelalte PDF-uri își continuă semnarea.
- E-mailurile de semnare și reamintirile spun ce PDF-uri are de semnat fiecare persoană; un singur e-mail pe document.
- Asistenții AI (MCP): `signers` pe fiecare fișier în locul lui `signer_ids`, `informare`, iar `get_document` arată
  lanțul, versiunea semnată și contribuțiile fiecărui fișier.
- Datele existente se convertesc automat la pornire (și la importul unui backup vechi): lanțul unui document devine
  lanțul fiecărui PDF al lui, refuzul trece pe fișiere, avizarea devine „spre informare”.

### Eliminat
- Pachetele de documente legate („Adaugă document legat”, „Leagă de alt document”); legăturile existente dispar,
  documentele rămân neschimbate.
- Editorul de documente în pagină (ONLYOFFICE) și setările lui. Versiunile salvate de el rămân descărcabile.

## [1.1.0] - 2026-11-30

### Adăugat
- Server MCP pentru asistenții AI (`/api/mcp`): căutarea și citirea documentelor (inclusiv textul din Word, Excel,
  PowerPoint și OpenDocument), verificarea semnăturilor, adăugarea și modificarea documentelor, retrimiterea
  notificărilor. Asistentul lucrează în numele unui angajat, cu drepturile acestuia, printr-un jeton personal
  creat din butonul „Asistent AI”. Accesul este oprit implicit și se pornește din Setări; acțiunile apar în jurnal
  cu mențiunea `[AI: …]`.
- Formularul de document este acum pe pași (date generale, fișiere, etichete și acces, semnare și avizare,
  verificare), cu bară de progres, validarea fiecărui pas și un rezumat înainte de salvare. La modificarea unui
  document se poate sări direct la orice pas și salva oricând.
- Filigran discret cu numele, utilizatorul, data și ora, repetat pe tot ecranul (și peste ferestre și editor):
  o captură de ecran arată cine a văzut informația și când.

### Modificat
- Meniul contului (asistent AI, schimbarea parolei, ieșire) într-un singur buton cu inițialele, în bara de sus.
- Listele goale (documente, notificări) au ilustrație, explicație și o acțiune („Șterge filtrele”, „Document nou”).

### Corectat
- Când puntea de semnare FleetView nu poate fi folosită, mesajul spune acum cauza reală în locul unui
  „nu răspunde” general: agentul refuză adresa site-ului (alt `emanagement_url`), browserul blochează
  accesul la rețeaua locală, sau puntea nu este activată / nu a pornit pe acel calculator.

### Securitate
- Schimbarea sau resetarea parolei și dezactivarea contului revocă jetoanele AI ale persoanei.
- **Jurnalul de audit nu mai poate fi modificat pe ascuns.** Fiecare înregistrare păstrează amprenta (SHA-256) celei
  dinainte și pe a ei; o înregistrare modificată sau ștearsă din mijloc, chiar direct în fișierul bazei de date, rupe
  lanțul, iar pagina Jurnal arată unde. Înregistrările de azi nu se mai pot șterge nici din afara aplicației.
  Înregistrările mai vechi, de dinainte de această versiune, rămân fără amprentă și sunt numărate separat.
- Un fișier se deschide în browser doar dacă și conținutul lui, nu doar numele, este PDF, PNG sau JPEG; altfel se
  descarcă.
- Programele și scripturile (.exe, .msi, .bat, .cmd, .ps1, .vbs, .js, .hta, .lnk, .jar…) nu se mai pot încărca, nici
  din pagină, nici prin asistentul AI.
- Curățarea manuală a jurnalului nu mai poate eșua imediat după miezul nopții (ora din jurnal este UTC).

### Performanță
- Indexuri noi pentru căutările frecvente: fișierele unui document, documentele de semnat ale fiecăruia, filtrele
  după etichetă, compartiment și persoană, documentele proprii, sesiunile și curățarea jurnalului. Pe o bază de test
  cu 50 000 de documente, aceste interogări sunt de 4 până la 400 de ori mai rapide.
- Fișierele se trimit pe bucăți la cerere (cereri `Range`): vizualizatorul PDF al browserului arată prima pagină a
  unui fișier mare fără să aștepte tot fișierul. Descărcarea se consemnează o singură dată, nu pentru fiecare bucată.

### Aspect
- Paleta comună a aplicațiilor Akulav: fundal gri-albăstrui, accent albastru (#2d6fe8, iar în tema întunecată
  #5b9dff), în ambele teme.

## [1.0.2] - 2026-11-21

### Securitate
- Semnăturile PDF: certificatele intermediare incluse în semnătură contează doar dacă sunt certificate de
  autoritate (CA); un certificat obișnuit nu mai poate „emite” un certificat pe numele altcuiva.
- Editorul ONLYOFFICE nu mai poate suprascrie un fișier după ce documentul a primit o semnătură.
- Jurnalul de audit nu mai poate fi modificat (doar curățat, iar curățarea este consemnată).
- Adăugarea, modificarea și ștergerea categoriilor și etichetelor apar acum în jurnalul de audit.

### Corectat
- Un document nou nu își mai pierde fișierele dacă trimiterea e-mailului către semnatar eșuează.

### Modificat
- Fontul Geist este servit de aplicație (latin + latin-ext), fără nicio cerere către alte servere.
- Curățenie: stiluri și cod nefolosite eliminate.

### Eliminat
- Actualizarea automată a bazelor de date create înainte de 1.0.1. O astfel de bază se pornește o dată cu
  versiunea 1.0.1, apoi cu aceasta (aplicația explică asta la pornire).

## [1.0.1] - 2026-11-20

### Modificat
- Documentație: un nou `docs/ARHITECTURA.md` (structura aplicației, regulile de acces, semnarea și copiile de
  rezervă), cu legătură din README.
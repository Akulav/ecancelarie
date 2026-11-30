<div align="center">

<img src="assets/icon.png" alt="e-Management ANSC" width="128" height="128">

# e-Management ANSC

**Sistem intern de management al documentelor pentru Agenția Națională pentru Soluționarea Contestațiilor. Made by Akulav.**

O aplicație web pentru rețeaua internă. Fără telemetrie. Fără CDN. Fără pas de build.

[![CI](https://img.shields.io/github/actions/workflow/status/Akulav/document-manager/ci.yml?branch=main&style=for-the-badge&label=ci)](https://github.com/Akulav/document-manager/actions/workflows/ci.yml)
![Version](https://img.shields.io/github/package-json/v/Akulav/document-manager?style=for-the-badge&label=versiune&color=e5383b)

![Node.js](https://img.shields.io/badge/Node.js-22.13+-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white)
![Fastify](https://img.shields.io/badge/server-Fastify-000000?style=flat-square&logo=fastify&logoColor=white)
![Vue](https://img.shields.io/badge/UI-Vue%203-4FC08D?style=flat-square&logo=vuedotjs&logoColor=white)
![SQLite](https://img.shields.io/badge/DB-SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)

</div>

---

## ✨ Funcții

<table>
<tr>
<td width="50%" valign="top">

### 📄 Documente
- Afișate cronologic după **data documentului** (nu după data adăugării), grupate pe luni, cu filtre după categorie,
  etichetă, an și căutare.
- **Categorii și etichete** definite de administrator (ex. „Resurse umane” → „Concedii”).
- **Vizibilitate** pentru toți angajații sau doar pentru subdiviziunile și persoanele selectate (o subdiviziune include
  și subdiviziunile din subordinea ei). Autorul și administratorii văd documentul întotdeauna.
- **Acasă**: pagina de start arată ce aveți de semnat (cu termenele), documentele dvs. aflate la semnare,
  favoritele, documentele noi, avizările deschise și colegii absenți azi.
- **Favorite**: steaua dintr-un document îl păstrează la îndemână (preferință personală, fiecare are ale lui).
- **Temă luminoasă sau întunecată**: din meniul contului (implicit, după setarea sistemului); alegerea se păstrează
  în browser.
- **Selecție multiplă**: „Selectează” în pagina Documente permite descărcarea mai multor documente într-o singură
  arhivă ZIP (un dosar pentru fiecare document) sau marcarea lor ca văzute.
- Documentele **fără dată** (formulare, modele) au propriul grup și propria opțiune în filtrul după an.
- **Notificări**: pictograma cutiei poștale arată documentele nevăzute și cele care așteaptă semnătura.
- **Avizare**: până la un termen, cei care văd documentul îl deschid și îl modifică direct în pagină (editorul
  ONLYOFFICE); la documentele Word modificările lor apar ca propuneri, iar autorul le acceptă sau le respinge.

</td>
<td width="50%" valign="top">

### ✍️ Semnare în lanț
- Autorul încarcă documentul și stabilește ordinea semnatarilor. Primul îl descarcă, îl semnează digital (în afara
  aplicației) și încarcă versiunea semnată; apoi următorul, și tot așa.
- Se păstrează doar originalele și ultima versiune semnată (care conține deja semnăturile anterioare).
- Persoana aflată la rând primește un **e-mail**.
- **Absențe**: administratorul înregistrează în pagina „Angajați” concediile și deplasările (tip, de la, până la).
  Cât timp lipsește, persoana trece la finalul ordinii de semnare, iar colegii o văd marcată „Absent până la …”.
  Cu un **înlocuitor** ales, ordinea nu se schimbă: înlocuitorul vede documentele și semnează în locul ei.
- **Termen de semnare** (opțional): documentele cu termen depășit sunt marcate cu roșu, iar persoana aflată la rând
  primește o reamintire pe e-mail cu o zi înainte de termen și apoi zilnic (în zilele lucrătoare, 9–18).
- **Documente legate (pachet)**: când fișierele care merg împreună se semnează de persoane diferite (ex. contractul
  și anexa), bifați „Semnatari diferiți pe fișiere” la încărcare: fiecare fișier devine un document cu semnatarii
  lui, iar documentele se semnează în paralel și apar împreună. Din document: „Adaugă document legat”, „Leagă de alt document”, „Scoate din pachet”
  și descărcarea întregului pachet (ZIP). Fiecare îl vede doar pe cele
  la care are acces.
- Aplicația nu validează criptografic semnătura; refuză doar un fișier identic cu unul deja existent.

</td>
</tr>
<tr>
<td width="50%" valign="top">

### 🏢 Organizație
- **Organigramă** vizibilă tuturor, ca schemă (arbore cu ramuri care se restrâng, mărire, deplasare, căutare) sau ca
  listă; administratorul o editează direct din pagină.
- **Roluri**: Administrator (gestionează tot), Editor (adaugă documente și le modifică pe cele proprii), Angajat
  (doar vizualizare).
- **Utilizatori**: cine a semnat documente nu poate fi șters, doar dezactivat; un semnatar dezactivat aflat la rând
  marchează lanțul ca blocat.

</td>
<td width="50%" valign="top">

### 🛠️ Administrare
- **Jurnal** de audit: ultimele 90 de zile, curățare manuală consemnată.
- **Setări**: serverul de e-mail (SMTP) și copia de rezervă, pe aceeași pagină.
- **Backup** complet într-un singur fișier `.anscbackup` (Brotli, SHA-256 pentru fiecare element); importul verifică
  arhiva integral și abia apoi înlocuiește datele.

</td>
</tr>
</table>

## 🚀 Pornire

Necesită [Node.js](https://nodejs.org) **22.13 sau mai nou**.

```bash
npm install
npm start
```

Aplicația pornește pe `http://localhost:3080`. La prima pornire se creează contul `admin` cu o parolă aleatorie,
afișată în jurnalul serverului și salvată în `data/parola-initiala-admin.txt`. Sistemul cere schimbarea ei la prima
autentificare, apoi șterge fișierul.

La pornire, serverul șterge folderele temporare rămase de la un import întrerupt și semnalează în jurnal fișierele care
lipsesc sau nu aparțin niciunui document. La oprire (Ctrl+C / SIGTERM) termină cererile în curs și închide baza de date.

### Actualizare

```bash
git pull
npm install
```

Apoi reporniți serverul. Datele din `data/` (inclusiv setările SMTP, păstrate în baza de date) rămân neschimbate.

## 📝 Avizare și editorul de documente

Fișierele se deschid și se modifică direct în pagină prin **ONLYOFFICE Docs** (ediția Community, gratuită, licență
AGPL), instalat separat în rețeaua internă. Fără el, aplicația funcționează normal, doar fără butoanele de editare.

**Instalare** (Docker, ~4 GB RAM; ediția gratuită permite 20 de persoane în editor simultan):

```bash
docker run -d --name onlyoffice --restart=always -p 8080:80   -e JWT_SECRET=o-cheie-lunga-si-aleatorie   -e ALLOW_PRIVATE_IP_ADDRESS=true   onlyoffice/documentserver
```

`ALLOW_PRIVATE_IP_ADDRESS` îi permite serverului de documente să descarce fișierele de la aplicație, aflată tot în
rețeaua internă. Apoi, în **Setări → Editor de documente**:

| Câmp | Ce se completează |
| :-- | :-- |
| Adresa serverului de documente | adresa la care browserele ajung la ONLYOFFICE, ex. `http://docs.ansc.local:8080` |
| Cheia secretă (JWT) | aceeași valoare ca `JWT_SECRET` de mai sus |
| Adresa aplicației pentru serverul de documente | doar dacă ONLYOFFICE nu ajunge la aplicație prin „Adresa aplicației”, ex. `http://10.0.0.5:3080` (în Docker, `localhost` nu este calculatorul gazdă) |

Dacă aplicația este servită prin HTTPS, și ONLYOFFICE trebuie servit prin HTTPS (browserul blochează un editor HTTP
într-o pagină HTTPS).

**Cum funcționează:**

- La adăugarea documentului, autorul activează „Avizare” și alege termenul. Până la acel termen (inclusiv), oricine
  vede documentul îl poate deschide cu **Avizează**: la Word modificările apar ca propuneri urmărite, plus comentarii;
  foile de calcul și prezentările se modifică direct. După termen, documentul este doar pentru citire.
- **O singură persoană editează un fișier la un moment dat.** Cine îl deschide primul îl poate modifica; ceilalți îl
  văd doar pentru citire („Maria Rusu lucrează acum la acest fișier”) și primesc butonul „Deschide pentru editare”
  când se eliberează. Blocarea se eliberează la închiderea editorului sau după 3 minute fără semnal de la pagină.
- Autorul (și administratorii) pot edita oricând. Versiunile semnate și documentele care au deja semnături nu se mai
  modifică. Formatele vechi (`.doc`, `.xls`, `.ppt`) se deschid doar pentru citire.
- Fiecare salvare creează o **versiune nouă**; versiunile anterioare rămân descărcabile (pictograma de istoric de lângă
  fișier) și sunt incluse în backup.

## 🤖 Asistenți AI (MCP)

Aplicația este și server [MCP](https://modelcontextprotocol.io) (Model Context Protocol), la adresa
`https://<adresa aplicației>/api/mcp`. Un asistent AI compatibil (Claude Code, Claude Desktop, alți clienți MCP)
poate astfel căuta, citi și, dacă are voie, adăuga sau modifica documente **în numele unui angajat, cu exact
drepturile acestuia**.

1. Administratorul pornește accesul în **Setări → Asistenți AI (MCP)** (implicit este oprit).
2. Angajatul apasă **Asistent AI** în bara de sus și creează un jeton personal: doar citire sau citire și
   modificare, valabil 7 zile – un an. Jetonul se afișează o singură dată, împreună cu configurația gata de copiat.
3. Clientul MCP trimite jetonul în antetul `Authorization: Bearer …`. Pentru Claude Code:

   ```powershell
   claude mcp add --transport http e-management-ansc https://documente.ansc.md/api/mcp --header "Authorization: Bearer ansc_…"
   ```

   Pentru clienții care acceptă doar servere locale (stdio), se poate folosi puntea `npx mcp-remote <adresă> --header "Authorization: Bearer ansc_…"`.

| Instrument | Ce face |
| :-- | :-- |
| `whoami` | utilizatorul, rolul și dacă jetonul permite modificări |
| `search_documents` | căutare după text, etichete, categorie, perioadă și stare (de semnat de mine, nevăzute, ale mele…) |
| `get_document` | toate datele unui document: fișiere, etichete, vizibilitate, lanțul de semnare |
| `read_file` | textul din Word, Excel, PowerPoint, OpenDocument și fișierele text; PDF-urile și imaginile întregi (≤ 10 MB) |
| `verify_signatures` | verificarea semnăturilor dintr-un PDF |
| `list_people`, `list_units`, `list_categories` | angajații, organigrama, categoriile și etichetele (pentru id-uri) |
| `create_document`, `update_document` | adăugare și modificare (editori și administratori, jeton cu modificare), cu fișiere atașate |
| `remind_signer`, `mark_seen` | retrimiterea e-mailului de semnare; marcarea ca văzut |

Un asistent **nu poate** semna (semnarea cere tokenul fizic), șterge documente, administra conturi sau schimba
setări. Fiecare acțiune apare în jurnal cu mențiunea `[AI: <numele jetonului>]`. Jetoanele se revocă oricând
(administratorul le vede pe toate), iar schimbarea sau resetarea parolei și dezactivarea contului le revocă automat.

## 📁 Unde sunt datele

Totul este în folderul `data/` al aplicației (sau în `DATA_DIR`):

| Cale | Conținut |
| :-- | :-- |
| `data/ansc.db` | baza de date SQLite (utilizatori, organigramă, etichete, documente, semnături, setări SMTP) |
| `data/uploads/` | fișierele încărcate și versiunile lor anterioare, sub nume aleatorii (numele original este în baza de date); nu sunt criptate pe disc |

Aplicația nu folosește fișier `.env`. Setările SMTP și ale editorului de documente nu sunt incluse în exportul de
backup, fiind specifice serverului.

| Variabilă | Implicit | Rol |
| :-- | :-- | :-- |
| `PORT` | `3080` | portul serverului |
| `HOST` | `0.0.0.0` | adresa pe care ascultă |
| `DATA_DIR` | `./data` | baza de date (`ansc.db`) și fișierele încărcate (`uploads/`) |
| `TRUST_PROXY` | `loopback` | proxy-ul HTTPS (nginx, IIS) de încredere: adresa lui IP/CIDR, `1` = un singur proxy în față, `true` = oricare |

## 🔐 Securitate

Făcut în aplicație: parole scrypt (minimum 10 caractere), sesiuni de 30 de zile (prelungite la folosire) în cookie `HttpOnly` + `SameSite=Strict`,
verificarea originii la cererile care modifică date, antete CSP / HSTS / anti-clickjacking / COOP, blocare temporară
după încercări eșuate de autentificare și de schimbare a parolei, jurnal de audit, verificarea accesului la fiecare
fișier descărcat, refuzul încărcărilor neautorizate înainte de a scrie pe disc, limită de o retrimitere a e-mailului
de semnare la 5 minute. Datele contului dispar din pagină imediat la ieșire sau la expirarea sesiunii. Schimbul cu
editorul de documente este semnat (JWT): configurația, linkurile temporare spre fișiere și salvările.

Jurnalul de audit este un lanț de amprente (SHA-256): fiecare înregistrare o conține pe a celei dinainte, așa că o
înregistrare modificată sau ștearsă din mijloc, chiar direct în fișierul bazei de date, apare pe pagina Jurnal.
Înregistrările de azi nu se pot șterge nici din afara aplicației. Un fișier se deschide în browser doar dacă și
conținutul (nu doar numele) este PDF, PNG sau JPEG. Programele și scripturile (.exe, .msi, .bat, .ps1, .js, .vbs…)
nu se pot încărca.

De asigurat la instalare:

- **HTTPS obligatoriu**, printr-un proxy (aplicația vorbește doar HTTP). Proxy-ul de pe aceeași mașină este recunoscut
  automat; pentru unul de pe altă mașină setați `TRUST_PROXY` la adresa lui.
- **Disc criptat** pentru folderul `data/`: fișierele, baza de date și parola SMTP nu sunt criptate de aplicație.
- **Antivirus** pe server: fișierele încărcate nu sunt scanate.
- **Adresa aplicației** completată în Setări, ca linkurile din e-mailuri să nu depindă de adresa din cerere.
- Fișierele de backup păstrate în siguranță: conțin toate documentele și hash-urile parolelor.
- Nu există autentificare în doi pași; conturile de administrator trebuie să aibă parole lungi și unice.

<details>
<summary><b>🛠️ Pentru dezvoltatori: structură și verificări</b></summary>

### Structură

- `src/db.js`: schema SQLite (`node:sqlite`), datele inițiale, parolele (scrypt).
- `src/server.js`: serverul Fastify și toate rutele `/api`.
- `src/backup.js`: exportul și importul complet.
- `src/mail.js`: e-mailurile de semnare (nodemailer).
- `src/office.js`: legătura cu ONLYOFFICE (JWT, tipuri de fișiere, blocarea de editare).
- `src/mcp.js`: serverul MCP pentru asistenții AI (`/api/mcp`, jetoane personale, extragerea textului din Office).
- `public/`: interfața (Vue 3 fără pas de build, servit local, fără CDN) și pictogramele (`favicon.svg`,
  `favicon.ico`, `apple-touch-icon.png`, `icon-512.png`, listate în `manifest.webmanifest`).
- `scripts/make-icons.js`: regenerează pictogramele (`node scripts/make-icons.js`), fără dependențe.

### Verificări automate

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) rulează la fiecare push: instalează dependențele din
`package-lock.json`, verifică sintaxa fiecărui fișier sursă și pornește serverul pe un folder de date gol, verificând
că pagina, scripturile și API-ul răspund.

</details>

## 📚 Documentație

- [docs/ARHITECTURA.md](docs/ARHITECTURA.md): cum este construită aplicația, regulile de acces, semnarea și copiile de rezervă
- [CHANGELOG.md](CHANGELOG.md): ce s-a schimbat în fiecare versiune
- [CLAUDE.md](CLAUDE.md): note și reguli pentru lucrul la cod

## 🙏 Mulțumiri

Construit cu [Fastify](https://fastify.dev), [Vue 3](https://vuejs.org) și [nodemailer](https://nodemailer.com). Fontul
[Geist](https://vercel.com/font) (SIL OFL 1.1, `public/fonts/OFL.txt`) este servit de aplicație, fără CDN.

---

<div align="center">

**Made with ❤️ by [Akulav](https://github.com/Akulav)**

<sub>© 2026 Akulav. Source-available sub <a href="LICENSE">Akulav Source-Available License</a>.</sub>

</div>

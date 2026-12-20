<div align="center">

<img src="assets/icon.png" alt="e-Management ANSC" width="128" height="128">

# e-Management ANSC

**Sistem intern de management al documentelor pentru Agenția Națională pentru Soluționarea Contestațiilor. Made by Akulav.**

O aplicație web pentru rețeaua internă. Fără telemetrie. Fără CDN. Fără pas de build.

[![Versiune](https://img.shields.io/github/package-json/v/Akulav/ecancelarie?style=for-the-badge&label=versiune&color=1d4e89)](CHANGELOG.md)
[![Commits](https://img.shields.io/github/last-commit/Akulav/ecancelarie/main?style=for-the-badge&label=actualizat)](https://github.com/Akulav/ecancelarie/commits/main)
[![Build](https://img.shields.io/github/actions/workflow/status/Akulav/ecancelarie/ci.yml?branch=main&style=for-the-badge&label=build)](https://github.com/Akulav/ecancelarie/actions/workflows/ci.yml)

![Node.js](https://img.shields.io/badge/Node.js-22.13+-5FA04E?style=flat-square&logo=nodedotjs&logoColor=white)
![Fastify](https://img.shields.io/badge/server-Fastify-000000?style=flat-square&logo=fastify&logoColor=white)
![Vue](https://img.shields.io/badge/UI-Vue%203-4FC08D?style=flat-square&logo=vuedotjs&logoColor=white)
![SQLite](https://img.shields.io/badge/DB-SQLite-003B57?style=flat-square&logo=sqlite&logoColor=white)
![License](https://img.shields.io/badge/licen%C8%9B%C4%83-source--available-5c6270?style=flat-square)

[Funcții](#-funcții) · [Pornire](#-pornire) · [Asistenți AI](#-asistenți-ai-mcp) · [Unde sunt datele](#-unde-sunt-datele) · [Securitate](#-securitate) · [Documentație](#-documentație)

### [⬇ Descărcați ultima versiune](https://github.com/Akulav/ecancelarie/releases/latest)

<sub>Fiecare versiune este o <a href="https://github.com/Akulav/ecancelarie/releases">versiune GitHub</a> cu arhivele codului sursă (.zip, .tar.gz) și sumele lor de control SHA-256.</sub>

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
  favoritele, documentele noi, documentele spre informare și colegii absenți azi.
- **Favorite**: steaua dintr-un document îl păstrează la îndemână (preferință personală, fiecare are ale lui).
- **Temă luminoasă sau întunecată**: din meniul contului (implicit, după setarea sistemului); alegerea se păstrează
  în browser.
- **Selecție multiplă**: „Selectează” în pagina Documente permite descărcarea mai multor documente într-o singură
  arhivă ZIP (un dosar pentru fiecare document) sau marcarea lor ca văzute.
- Documentele **fără dată** (formulare, modele) au propriul grup și propria opțiune în filtrul după an.
- **Notificări**: pictograma cutiei poștale arată documentele nevăzute și cele care așteaptă semnătura.
- **Spre informare** (fișiere Word / Excel): până la un termen opțional, oricine vede documentul își încarcă propria
  versiune a fișierului și / sau un comentariu (cel mult 256 de caractere). Toate versiunile și comentariile apar în
  document, la fișierul respectiv; autorul le poate șterge, fiecare și-o poate șterge pe a sa cât timp este deschisă.

</td>
<td width="50%" valign="top">

### ✍️ Semnare în lanț, pe fiecare PDF
- **Se semnează doar fișierele PDF.** La încărcare, pentru fiecare PDF autorul bifează „Spre semnare”, alege
  semnatarii și ordinea lor. Fiecare PDF are lanțul lui; PDF-urile diferite se semnează în paralel, iar aceeași
  persoană poate fi în lanțurile mai multor PDF-uri (le semnează pe fiecare).
- Fiecare semnatar, la rândul lui, semnează PDF-ul cu tokenul (MoldSign) sau încarcă PDF-ul semnat în altă aplicație.
  Versiunea încărcată trebuie să conțină o semnătură validă; se păstrează originalul și ultima versiune semnată.
- Persoanele aflate la rând primesc un **e-mail** (unul pe document, cu PDF-urile pe care le au de semnat).
- **Refuzul** se face pe un PDF, cu motiv: semnăturile acelui PDF se anulează, iar autorul îl repune în circulație
  (cu o versiune nouă sau fără); celelalte PDF-uri ale documentului își continuă semnarea.
- **Absențe**: administratorul înregistrează în pagina „Angajați” concediile și deplasările (tip, de la, până la).
  Cât timp lipsește, persoana trece la finalul ordinii de semnare, iar colegii o văd marcată „Absent până la …”.
  Cu un **înlocuitor** ales, ordinea nu se schimbă: înlocuitorul vede documentele și semnează în locul ei.
- **Termen de semnare** (opțional): documentele cu termen depășit sunt marcate cu roșu, iar cei aflați la rând
  primesc o reamintire pe e-mail cu o zi înainte de termen și apoi zilnic (în zilele lucrătoare, 9–18).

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

Necesită [Node.js](https://nodejs.org) **22.13 sau mai nou**. Descărcați `ecancelarie-vX.Y.Z.tar.gz` din
[ultima versiune](https://github.com/Akulav/ecancelarie/releases/latest) (sau clonați depozitul), dezarhivați și rulați:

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

Din arhiva unei versiuni noi: opriți serverul, dezarhivați peste folderul aplicației (folderul `data/` nu face parte
din arhivă, deci rămâne neatins), apoi `npm install`. Dintr-o clonă git:

```bash
git pull
npm install
```

Apoi reporniți serverul. Datele din `data/` (inclusiv setările SMTP, păstrate în baza de date) rămân neschimbate.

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
| `get_document` | toate datele unui document: fișiere, etichete, vizibilitate, lanțul de semnare al fiecărui PDF, contribuțiile de la informare |
| `read_file` | textul din Word, Excel, PowerPoint, OpenDocument și fișierele text; PDF-urile și imaginile întregi (≤ 10 MB) |
| `verify_signatures` | verificarea semnăturilor dintr-un PDF |
| `list_people`, `list_units`, `list_categories` | angajații, organigrama, categoriile și etichetele (pentru id-uri) |
| `create_document`, `update_document` | adăugare și modificare (editori și administratori, jeton cu modificare), cu fișiere atașate și semnatarii fiecărui PDF |
| `remind_signer`, `mark_seen` | retrimiterea e-mailului de semnare; marcarea ca văzut |

Un asistent **nu poate** semna (semnarea cere tokenul fizic), șterge documente, administra conturi sau schimba
setări. Fiecare acțiune apare în jurnal cu mențiunea `[AI: <numele jetonului>]`. Jetoanele se revocă oricând
(administratorul le vede pe toate), iar schimbarea sau resetarea parolei și dezactivarea contului le revocă automat.

## 📁 Unde sunt datele

Totul este în folderul `data/` al aplicației (sau în `DATA_DIR`):

| Cale | Conținut |
| :-- | :-- |
| `data/ansc.db` | baza de date SQLite (utilizatori, organigramă, etichete, documente, semnături, setări SMTP) |
| `data/uploads/` | fișierele încărcate, versiunile semnate și cele de la informare, sub nume aleatorii (numele original este în baza de date); nu sunt criptate pe disc |

Aplicația nu folosește fișier `.env`. Setările SMTP nu sunt incluse în exportul de backup, fiind specifice serverului.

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
de semnare la 5 minute. Datele contului dispar din pagină imediat la ieșire sau la expirarea sesiunii.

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
- `src/mcp.js`: serverul MCP pentru asistenții AI (`/api/mcp`, jetoane personale, extragerea textului din Office).
- `public/`: interfața (Vue 3 fără pas de build, servit local, fără CDN) și pictogramele (`favicon.svg`,
  `favicon.ico`, `apple-touch-icon.png`, `icon-512.png`, listate în `manifest.webmanifest`).
- `scripts/make-icons.js`: regenerează pictogramele (`node scripts/make-icons.js`), fără dependențe.

### Verificări automate

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) rulează la fiecare push și pull request: verifică versiunea
(`package.json` și CHANGELOG.md coincid, `bash .github/scripts/version.sh`), instalează dependențele din
`package-lock.json`, verifică sintaxa fiecărui fișier sursă și pornește serverul pe un folder de date gol, verificând
că pagina, scripturile și API-ul răspund.

### Publicarea unei versiuni

Convenția este aceeași în toate aplicațiile web Akulav ([docs/RELEASING.md](docs/RELEASING.md)):

1. Notați modificările sub `## [Nelansat]` în [CHANGELOG.md](CHANGELOG.md), apoi transformați secțiunea în
   `## [X.Y.Z] - AAAA-LL-ZZ` și puneți aceeași versiune în `package.json` (`npm version X.Y.Z --no-git-tag-version`).
2. Verificați: `bash .github/scripts/version.sh` afișează versiunea sau spune ce nu coincide.
3. Faceți commit (`vX.Y.Z: …`), apoi împingeți o etichetă `vX.Y.Z` (`git tag vX.Y.Z && git push origin main vX.Y.Z`).
4. [`.github/workflows/release.yml`](.github/workflows/release.yml) rulează din nou verificările, confirmă că eticheta
   corespunde cu `package.json`, ia notele din CHANGELOG și publică versiunea pe GitHub cu arhivele codului sursă
   (.zip, .tar.gz; doar fișierele din git, fără `data/` și `node_modules/`) și `ecancelarie-X.Y.Z-SHA256SUMS.txt`.

</details>

## 📚 Documentație

- [docs/ARHITECTURA.md](docs/ARHITECTURA.md): cum este construită aplicația, regulile de acces, semnarea și copiile de rezervă
- [docs/API.md](docs/API.md): referința completă a API-ului, fiecare rută cu datele primite, răspunsul și erorile, ce face, cum și de ce, inclusiv serverul MCP
- [docs/RELEASING.md](docs/RELEASING.md): versiunile, jurnalul modificărilor și cum o etichetă devine o versiune GitHub cu sume de control
- [CHANGELOG.md](CHANGELOG.md): ce s-a schimbat în fiecare versiune
- [Versiuni](https://github.com/Akulav/ecancelarie/releases): codul sursă al fiecărei versiuni publicate, cu sumele de control SHA-256
- [CLAUDE.md](CLAUDE.md): note și reguli pentru lucrul la cod

## 🙏 Mulțumiri

Construit cu [Fastify](https://fastify.dev), [Vue 3](https://vuejs.org) și [nodemailer](https://nodemailer.com). Fontul
[Geist](https://vercel.com/font) (SIL OFL 1.1, `public/fonts/OFL.txt`) este servit de aplicație, fără CDN.

---

<div align="center">

**Made with ❤️ by [Akulav](https://github.com/Akulav)**

<sub>© 2026 Akulav. Source-available sub <a href="LICENSE">Akulav Source-Available License</a>.</sub>

</div>

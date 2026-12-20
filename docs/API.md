# Referința API

Toate rutele HTTP ale e-Management ANSC, verificate pe codul din `src/server.js` (rutele aplicației) și `src/mcp.js` (serverul MCP pentru asistenții AI). Pentru fiecare grup: ce fac rutele, cum funcționează și de ce există.

Cuprins: [Convenții](#convenții) · [Pagina și fișierele statice](#pagina-și-fișierele-statice) · [Sesiune și parolă](#sesiune-și-parolă) · [Jetoane pentru asistenții AI](#jetoane-pentru-asistenții-ai) · [Organigramă și absențe](#organigramă-și-absențe) · [Subdiviziuni](#subdiviziuni-admin) · [Utilizatori](#utilizatori-admin) · [Categorii și etichete](#categorii-și-etichete) · [Documente](#documente) · [„Văzut” și favorite](#văzut-și-favorite) · [Fișiere](#fișiere) · [Semnarea PDF-urilor](#semnarea-pdf-urilor) · [Semnarea cu tokenul (puntea FleetView)](#semnarea-cu-tokenul-puntea-fleetview) · [Spre informare](#spre-informare-contribuții) · [Setări](#setări-admin) · [Jurnalul de audit](#jurnalul-de-audit-admin) · [Copie de rezervă](#copie-de-rezervă-admin) · [Serverul MCP](#serverul-mcp-asistenții-ai) · [Sarcini automate](#sarcini-automate)

## Convenții

**Adresa.** Serverul ascultă pe `HOST:PORT` (implicit `0.0.0.0:3080`). Corpurile și răspunsurile sunt JSON, cu excepția încărcărilor (`multipart/form-data`), a descărcărilor și a importului de backup (flux binar). Răspunsurile de sub `/api/` au `Cache-Control: no-store`.

**Autentificarea.** Cookie-ul `sid` (HttpOnly, `SameSite=Strict`, `Secure` prin HTTPS), valabil 30 de zile și prelungit automat cât timp utilizatorul este activ (cel mult o dată pe oră). În baza de date se păstrează doar amprenta SHA-256 a jetonului de sesiune (tabelul `sessions`), deci o copie a bazei de date nu permite preluarea sesiunilor. Excepții: `/api/login` și `/api/logout` (deschise), `/api/sign/validate` (jetonul de semnare din corp) și `/api/mcp` (jeton personal `Bearer`).

**Rolurile** (coloana „Acces”):

| Acces | Cine | Verificare |
| --- | --- | --- |
| Deschis | oricine | — |
| Angajat | orice cont activ | `requireUser` |
| Editor | rolurile `editor` și `admin` | `requireEditor` (rolul `user` primește `403`) |
| Admin | rolul `admin` | `requireAdmin` |

Un cont cu parola inițială sau resetată (`must_change`) primește `403 Schimbați mai întâi parola.` la orice rută, în afară de `GET /api/me` și `POST /api/password`.

**Vizibilitatea documentelor.** Orice citire a unui document sau a unui fișier trece prin `accessClause(user)`: administratorul vede tot; ceilalți văd un document dacă este vizibil tuturor (`visibility = 'all'`), dacă l-au creat, dacă sunt numiți în el, dacă sunt semnatari, dacă subdiviziunea lor (sau una superioară) este numită, ori dacă înlocuiesc azi un semnatar absent. Un document invizibil răspunde `404`, exact ca unul inexistent, ca să nu se poată afla ce documente există. **Modificarea**: administratorul orice document, editorul doar documentele create de el (`canEdit`).

**CSRF.** Pe lângă `SameSite=Strict`, orice cerere care nu este `GET`/`HEAD` și trimite un antet `Origin` cu altă gazdă decât `Host` este refuzată (`403 Cerere refuzată: origine necunoscută.`).

**Erorile** au forma `{ "error": "<o propoziție pentru utilizator>" }`: `400` date greșite, `401` neautentificat / parolă greșită, `403` fără drept, `404` inexistent sau invizibil, `409` conflict, `413` fișier sau cerere prea mare, `416` interval de octeți invalid, `429` prea multe încercări, `500` eroare internă (detaliile rămân în jurnalul serverului).

**Validarea intrărilor.** Textele pe un rând trec prin `str()` (fără tab-uri, salturi de rând sau caractere de control), textele lungi prin `text()`, numele fișierelor prin `fileName()` (fără cale, fără caractere bidirecționale, fără puncte sau spații la final). Datele sunt `AAAA-LL-ZZ` și trebuie să existe în calendar.

**Antete de securitate** pe toate răspunsurile: `Content-Security-Policy` strictă (scripturi doar de pe server; `connect-src` permite în plus doar puntea locală FleetView `http://127.0.0.1:48625`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, `Cross-Origin-Opener-Policy`/`-Resource-Policy: same-origin`, `Permissions-Policy` fără cameră, microfon și localizare, și HSTS prin HTTPS. Fișierele descărcate (`/api/files/…`) nu primesc CSP-ul aplicației, ca vizualizatorul PDF al browserului să funcționeze.

**Jurnalul de audit.** Toate modificările (utilizatori, documente, semnături, setări), autentificările (reușite și eșuate) și descărcările de fișiere sunt scrise în jurnalul de audit, un lanț de amprente care nu poate fi modificat fără să se observe (vezi [Jurnalul de audit](#jurnalul-de-audit-admin)).

## Pagina și fișierele statice

| Metodă | Cale | Acces | Răspuns |
| --- | --- | --- | --- |
| GET | `/`, `/app.js`, `/style.css`, `/theme.js`, pictogramele | Deschis | aplicația Vue din `public/` (`@fastify/static`) |
| GET | `/vendor/vue.js` | Deschis | Vue 3 (build-ul ESM pentru browser) din `node_modules`, cache o zi |
| * | orice altă cale | — | `404 { error: "Pagina sau resursa nu există." }` |

**De ce Vue local:** aplicația rulează în rețeaua internă a ANSC, fără acces la CDN-uri; nimic nu se încarcă de pe alte servere.

## Sesiune și parolă

| Metodă | Cale | Acces | Corp | Răspuns |
| --- | --- | --- | --- | --- |
| POST | `/api/login` | Deschis | `{ username, password }` | `{ ok }` și cookie-ul `sid` |
| POST | `/api/logout` | Deschis | | `{ ok }`, șterge sesiunea și cookie-ul |
| GET | `/api/me` | Angajat (și cu `must_change`) | | `{ id, username, full_name, position, email, unit_id, role, must_change, created_at, mailEnabled }` |
| POST | `/api/password` | Angajat (și cu `must_change`) | `{ current, next }` | `{ ok }` |

- **Autentificarea** compară parola (scrypt, sare aleatorie) în timp constant; dacă utilizatorul nu există, compară cu o amprentă fictivă (`DUMMY_HASH`), ca timpul de răspuns să nu arate ce conturi există. Încercările greșite se numără pe *IP + utilizator* (8) și pe *IP* (60); după prag urmează o pauză de 10 minute (`429`). Conturile dezactivate nu se pot autentifica. Sesiunile expirate se șterg la fiecare autentificare.
- **`/api/me`** spune paginii cine este utilizatorul, ce rol are, dacă trebuie să-și schimbe parola și dacă e-mailul este configurat (`mailEnabled`).
- **Schimbarea parolei** cere parola curentă (8 încercări greșite → pauză de 10 minute, ca o sesiune lăsată deschisă să nu permită ghicirea), iar cea nouă trebuie să aibă 10–200 de caractere, să difere de cea curentă și să nu fie banală. Apoi: celelalte sesiuni ale utilizatorului se închid, **jetoanele AI ale lui se revocă** și jetoanele de semnare dispar (o parolă se schimbă adesea după o compromitere). La prima schimbare a parolei contului `admin`, fișierul `data/parola-initiala-admin.txt` se șterge.

## Jetoane pentru asistenții AI

Jetoanele personale cu care un asistent AI (Claude sau alt client MCP) lucrează prin [`/api/mcp`](#serverul-mcp-asistenții-ai) în numele utilizatorului.

| Metodă | Cale | Acces | Corp | Răspuns |
| --- | --- | --- | --- | --- |
| GET | `/api/tokens` | Angajat | | `{ enabled, url, tokens: [{ id, name, can_write, created_at, expires_at, last_used_at }], all? }` |
| POST | `/api/tokens` | Angajat | `{ name, days?: 1–365, can_write?: boolean }` | `{ id, token, url }` |
| DELETE | `/api/tokens/:id` | Angajat (al lui) / Admin (oricare) | | `{ ok }` |

- `enabled` spune dacă administratorul permite asistenții AI (`403` la creare când nu); `url` este adresa serverului MCP (din „Adresa aplicației” în Setări sau adresa cererii). Administratorul primește în plus `all`, jetoanele tuturor, ca să le poată revoca.
- **Crearea**: un nume (de ex. „Claude pe laptop”), valabilitate implicită 90 de zile, `can_write` doar dacă este cerut explicit; cel mult 10 jetoane active pe persoană. Jetonul (`ansc_…`) **se arată o singură dată**: în baza de date rămâne doar amprenta lui SHA-256.
- Un jeton al altcuiva răspunde `404` (cu excepția administratorului). Crearea și revocarea apar în jurnalul de audit.

## Organigramă și absențe

| Metodă | Cale | Acces | Corp | Răspuns |
| --- | --- | --- | --- | --- |
| GET | `/api/directory` | Angajat | | `{ units, users, absences, absenceKinds, today }` |
| POST | `/api/absences` | Admin | `{ user_id, kind, from_date, to_date, note?, substitute_id? }` | `{ id, movedDocs }` |
| DELETE | `/api/absences/:id` | Admin | | `{ ok, movedDocs }` |

- **`/api/directory`** este organigrama și lista angajaților activi (nume, funcție, e-mail, telefon, subdiviziune), vizibile tuturor angajaților, plus absențele în curs și cele programate. Observația unei absențe o vede doar administratorul.
- **O absență** (`kind` din lista `absenceKinds`: concediu de odihnă, medical, deplasare…) are o perioadă actuală sau viitoare și, opțional, un **înlocuitor** (alt angajat activ). **De ce**: cât timp un semnatar lipsește, înlocuitorul vede documentele pe care acesta le are de semnat și poate semna în locul lui. Dacă adăugarea sau anularea unei absențe schimbă cine este la rând la semnare, noul semnatar este anunțat prin e-mail; `movedDocs` spune la câte documente s-a mutat rândul.

## Subdiviziuni (admin)

| Metodă | Cale | Corp | Răspuns |
| --- | --- | --- | --- |
| POST | `/api/units` | `{ name, type?, parent_id?, sort? }` | `{ id }` |
| PUT | `/api/units/:id` | `{ name, type?, parent_id?, sort? }` | `{ ok }` |
| DELETE | `/api/units/:id` | | `{ ok }` |

Subdiviziunile formează un arbore (Conducere, Direcție, Serviciu, Secție…). Părintele trebuie să existe și nu se pot crea cicluri (`400`). O subdiviziune cu subordonați sau cu angajați nu se poate șterge (`400`): mai întâi se mută ei. Subdiviziunile contează la vizibilitate: un document restricționat la o subdiviziune este văzut de angajații ei și de cei din **toate subdiviziunile subordonate ei**, deoarece fiecare utilizator este comparat prin lanțul `unitChain` (subdiviziunea lui și toate cele superioare).

## Utilizatori (admin)

| Metodă | Cale | Corp | Răspuns |
| --- | --- | --- | --- |
| GET | `/api/users` | | `[{ id, username, full_name, position, email, phone, unit_id, role, active, must_change }]` |
| POST | `/api/users` | `{ username, full_name, password, role?, unit_id?, position?, email?, phone?, active? }` | `{ id }` |
| PUT | `/api/users/:id` | aceleași câmpuri; `password` opțional (resetare) | `{ ok, blockedDocs }` |
| DELETE | `/api/users/:id` | | `{ ok }` |
| POST | `/api/admin/import-people` | `{ rows: [{ full_name, username, email?, phone?, position?, path: [...] }], parent_id?, dry_run? }` | `{ units, created, skipped, dry_run }` |

- **Validări**: utilizator 3–40 caractere (litere latine mici, cifre, `.`, `-`, `_`), unic; rol `admin`, `editor` sau `user`; e-mail și telefon valide. Un cont nou și o parolă resetată au `must_change`, deci parola se schimbă la prima autentificare.
- **Protecții**: nu vă puteți dezactiva sau șterge propriul cont; trebuie să rămână cel puțin un administrator activ. Resetarea parolei altcuiva sau dezactivarea închide sesiunile, revocă jetoanele AI și de semnare ale contului. `blockedDocs` spune la câte documente era rândul persoanei dezactivate (lanțul lor stă până la reactivare sau la un înlocuitor).
- **Ștergerea** este refuzată pentru cine a semnat deja documente: semnăturile trebuie să rămână în istoric, deci contul se poate doar dezactiva. Altfel, fișierele la care era rândul persoanei trec la următorul semnatar, care este anunțat.
- **Importul în masă** primește rândurile unui CSV citit în browser (cel mult 2000). Subdiviziunile din `path` (de sus în jos) se caută după denumire, fără diacritice și majuscule, și se creează doar cele care lipsesc; conturile existente (același utilizator sau e-mail) rămân neatinse și apar în `skipped` cu motivul. Conturile noi au rolul `user` și o parolă temporară de 12 caractere fără caractere care se confundă (`0/O`, `1/l/I`), întoarsă în `created`. **Cu `dry_run: true` nimic nu se salvează**: totul rulează într-o tranzacție anulată la final, ca administratorul să vadă exact ce s-ar întâmpla.

## Categorii și etichete

| Metodă | Cale | Acces | Corp | Răspuns |
| --- | --- | --- | --- | --- |
| GET | `/api/categories` | Angajat | | `[{ id, name, color, sort, tags: [{ id, category_id, name }] }]` |
| POST | `/api/categories` | Admin | `{ name, color? }` | `{ id }` (la sfârșitul listei) |
| PUT | `/api/categories/:id` | Admin | `{ name, color?, sort? }` | `{ ok }` |
| POST | `/api/categories/order` | Admin | `{ ids: [...] }` | `{ ok }` |
| DELETE | `/api/categories/:id` | Admin | | `{ ok }` |
| POST | `/api/tags` | Admin | `{ name, category_id }` | `{ id }` |
| PUT | `/api/tags/:id` | Admin | `{ name }` | `{ ok }` |
| DELETE | `/api/tags/:id` | Admin | | `{ ok }` |

Categoriile (cu o culoare `#rrggbb`) grupează etichetele cu care se clasifică documentele și ordonează bara laterală. `categories/order` primește lista **completă** de id-uri în noua ordine; dacă între timp s-a adăugat sau șters o categorie, răspunde `400` („Reîncărcați pagina”), ca o ordine veche să nu o suprascrie pe cea nouă.

## Documente

| Metodă | Cale | Acces | Corp | Răspuns |
| --- | --- | --- | --- | --- |
| GET | `/api/documents` | Angajat | | lista documentelor vizibile |
| POST | `/api/documents` | Editor | `multipart`: câmpul `data` (JSON) + fișierele | documentul creat |
| PUT | `/api/documents/:id` | Editor (al lui) / Admin | la fel | documentul modificat |
| DELETE | `/api/documents/:id` | Editor (al lui, fără semnături) / Admin | | `{ ok }` |
| GET | `/api/documents/zip?ids=1,2,3` | Angajat | | arhivă ZIP |
| POST | `/api/documents/:id/remind` | Editor (al lui) / Admin | | `{ mail }` |

- **Lista** (`listDocuments`) conține, pentru fiecare document vizibil: titlul, numărul, data, descrierea, vizibilitatea, informarea și termenele, autorul, etichetele, subdiviziunile și persoanele numite, fișierele (cu versiunile semnate, refuzurile și contribuțiile), lanțurile de semnare cu cine este la rând, și starea personală (văzut, favorit). Pagina o încarcă o dată și filtrează local.
- **Câmpurile din `data`**: `title` (obligatoriu, ≤ 300), `number` (≤ 60), `doc_date` (sau gol: formulare, modele), `description` (≤ 5000), `visibility` (`all` sau `restricted`, cu `unitIds` și `userIds`), `tagIds`, `informare` cu `review_until` opțional, `sign_until` (termenul de semnare), `signers` și, la modificare, `removeFileIds`.
- **`signers`** dă lanțul de semnare al **fiecărui PDF**, în ordinea semnării: `{ "f12": [id, …] }` pentru fișierul existent 12, `{ "n0": [id, …] }` pentru primul fișier încărcat acum. Semnatarii noi trebuie să aibă cont activ (altfel lanțul s-ar bloca). **De ce pe fișier**: un dosar are adesea mai multe PDF-uri semnate de persoane diferite, iar refuzul unuia nu trebuie să oprească celelalte.
- **Fișierele**: cel mult 10 la o încărcare, câte 50 MB; programele și scripturile (`.exe`, `.js`, `.ps1`, `.lnk`, `.iso`… lista `BLOCKED_EXT`) sunt refuzate. Se scriu direct pe disc sub un nume aleator (`data/uploads/<hex>`); la orice eroare cele deja scrise se șterg. Noii semnatari la rând primesc e-mail.
- **Ștergerea** unui document care are deja semnături este permisă doar administratorului (`403`); fișierele lui se șterg de pe disc.
- **ZIP**: cel mult 500 de documente vizibile, câte un dosar pentru fiecare (`<data> <număr> <titlu>`), cu nume unice; dacă arhiva ar depăși limitele, `400`. Documentele devin „văzute”, iar descărcarea apare în jurnal. Arhiva se generează în flux, fără fișiere temporare.
- **`remind`** retrimite e-mailul către semnatarii aflați la rând, cel mult o dată la 5 minute pentru același document (`429`), ca semnatarii să nu fie inundați. `400` dacă nu așteaptă nimeni.

## „Văzut” și favorite

| Metodă | Cale | Acces | Corp | Răspuns |
| --- | --- | --- | --- | --- |
| POST | `/api/documents/:id/seen` | Angajat | | `{ ok }` |
| POST | `/api/documents/seen-many` | Angajat | `{ ids: [...] }` | `{ ok, count }` |
| POST | `/api/documents/seen-all` | Angajat | | `{ ok }` |
| POST | `/api/documents/:id/favorite` | Angajat | `{ on?: boolean }` | `{ ok }` |

„Nevăzut” este notificarea aplicației: documentele noi sau cu o versiune nouă apar evidențiate până când utilizatorul le deschide. Deschiderea unui fișier sau semnarea marchează documentul ca văzut automat. Steaua (favorit) este o preferință personală, fără efect asupra celorlalți; `on: false` o scoate. Documentele invizibile sunt ignorate (`404` pentru unul singur).

## Fișiere

| Metodă | Cale | Acces | Răspuns |
| --- | --- | --- | --- |
| GET | `/api/files/:id` | Angajat (document vizibil) | fișierul (`?download=1` forțează descărcarea) |
| GET | `/api/files/:id/signatures` | Angajat | `{ name, signatures: [...] }` |
| GET | `/api/files/:id/versions` | Angajat | `[{ id, version, size, edited_by_name, created_at }]` |
| GET | `/api/file-versions/:id` | Angajat | versiunea veche, ca descărcare |

- **Servirea** (`sendStored`): doar PDF, PNG și JPEG se deschid în browser, și doar dacă **conținutul** chiar este de acel tip (semnătura primilor octeți, `MAGIC`); orice altceva se descarcă drept `application/octet-stream`. **De ce**: un HTML sau SVG încărcat nu poate rula niciodată ca pagină a aplicației. Cererile parțiale (`Range`) sunt acceptate, ca vizualizatorul PDF să afișeze prima pagină fără să aștepte tot fișierul; doar cererea care începe fișierul se consemnează în jurnal și marchează documentul ca văzut. Numele fișierului se trimite ASCII plus UTF-8 (`filename*`).
- **`signatures`** verifică semnăturile electronice ale unui PDF **pe server și fără rețea** (`src/pdfsig.js`): pentru fiecare semnătură, cine a semnat, când, dacă documentul a fost modificat după semnare, dacă certificatul este de încredere (față de certificatele din `data/`) și ce probleme sunt. `400` pentru fișierele care nu sunt PDF.
- **`versions`** sunt versiunile anterioare ale fișierelor modificate cu editorul din pagină din versiunile 1.x (eliminat în 2.0), păstrate pentru istoric.

## Semnarea PDF-urilor

Fiecare PDF are lanțul lui de semnatari. Semnatarul aflat la rând (sau înlocuitorul lui, cât timp este absent) descarcă versiunea curentă, o semnează cu tokenul și încarcă PDF-ul semnat, care devine versiunea semnată de următorul.

| Metodă | Cale | Acces | Corp | Răspuns |
| --- | --- | --- | --- | --- |
| POST | `/api/files/:id/sign` | cel aflat la rând | `multipart`: un fișier (+ `data: { method? }`) | `{ ok, mail }` |
| POST | `/api/files/:id/refuse` | cel aflat la rând | `{ reason, confirm: true }` | `{ ok, canceled, mail }` |
| POST | `/api/files/:id/resume` | Editor (al lui) / Admin | opțional `multipart` cu PDF-ul nou | `{ ok, mail }` |

- **Semnarea** verifică, *înainte* de a scrie ceva pe disc, că utilizatorul este la rând (`403` altfel). Apoi, pentru un PDF: fișierul încărcat trebuie să fie PDF după conținut, să conțină cel puțin o semnătură, niciuna nevalidă, **să păstreze toate semnăturile versiunii curente și să adauge cel puțin una** (`pdfsig.signatureIds`), și să nu fie identic (SHA-256) cu originalul sau cu versiunea existentă. **De ce**: semnatarul aflat la rând nu poate înlocui conținutul cu alt PDF semnat de el, nici retrimite versiunea anterioară nesemnată. Încrederea în certificat nu blochează încărcarea; se vede la verificare. Totul se aplică într-o tranzacție care verifică din nou rândul (autorul poate schimba lanțul între timp). Se păstrează doar ultima versiune semnată (le conține pe cele anterioare). Următorul semnatar primește e-mail (`mail` spune cui s-a trimis).
- **Refuzul** cere o explicație (≥ 5 caractere, ≤ 2000) și confirmare. Semnăturile acelui fișier se anulează (versiunea semnată se șterge), lanțul lui stă, iar autorul primește un e-mail cu motivul și cu cei ale căror semnături s-au anulat. Celelalte fișiere ale documentului își continuă semnarea.
- **Repunerea în circulație** (doar pentru un fișier refuzat; `409` dacă a fost deja repus) poate înlocui originalul cu un PDF nou; atunci documentul apare din nou „nevăzut” pentru ceilalți. Semnarea reîncepe de la primul semnatar al fișierului.
- Fișierele vechi care nu sunt PDF, cu lanț din versiunile 1.x, se pot doar încărca, fără verificarea semnăturii.

## Semnarea cu tokenul (puntea FleetView)

Semnarea cu tokenul fizic (MoldSign) se face prin agentul FleetView de pe calculatorul utilizatorului, care ascultă local pe `http://127.0.0.1:48625`. Browserul nu contactează MoldSign direct.

| Metodă | Cale | Acces | Corp | Răspuns |
| --- | --- | --- | --- | --- |
| POST | `/api/sign/token` | Angajat | | `{ token, bridge }` |
| POST | `/api/sign/validate` | jetonul de semnare | `{ token }` | `{ ok, user: { username, name } }` |

**Cum**: pagina cere un jeton de semnare (32 de octeți aleatori, valabil 15 minute, legat de utilizator; cel mult 5 active pe persoană, cele mai vechi se renunță) și îl trimite agentului FleetView la adresa `bridge` ca `Bearer`. Agentul, care nu are cookie-ul utilizatorului, îl confirmă server-la-server prin `/api/sign/validate`, apoi semnează PDF-ul cu tokenul, iar pagina încarcă rezultatul prin `/api/files/:id/sign` cu `method: "moldsign"`. Jetoanele se păstrează doar în memorie, ca amprente, și dispar la schimbarea parolei, la dezactivarea sau ștergerea contului. **De ce**: agentul local poate afla cine semnează fără să primească vreodată sesiunea utilizatorului.

## Spre informare (contribuții)

Un document „spre informare” (cu termen opțional, inclusiv ziua-termen) permite oricui îl vede să încarce propria versiune a unui fișier Word sau Excel și/sau un comentariu scurt.

| Metodă | Cale | Acces | Corp | Răspuns |
| --- | --- | --- | --- | --- |
| POST | `/api/files/:id/contributions` | Angajat (document vizibil) | `multipart` (un fișier + `data: { comment }`) sau JSON `{ comment }` | `{ id }` |
| GET | `/api/contributions/:id` | Angajat | | versiunea încărcată, ca descărcare |
| DELETE | `/api/contributions/:id` | autorul contribuției (cât timp informarea e deschisă) / autorul documentului / Admin | | `{ ok }` |

Fișierul trebuie să fie din aceeași familie ca originalul (Word: `.docx .doc .odt .rtf`; Excel: `.xlsx .xls .ods .csv`); comentariul are cel mult 256 de caractere; cel mult 10 contribuții de persoană la un fișier, ca discul să nu poată fi umplut. După termen, contribuțiile se refuză (`400`). Toate contribuțiile sunt vizibile celor care văd documentul; descărcarea poartă numele contribuitorului.

## Setări (admin)

| Metodă | Cale | Corp | Răspuns |
| --- | --- | --- | --- |
| GET | `/api/admin/settings` | | `{ smtp_host, smtp_port, smtp_secure, smtp_user, smtp_from, app_url, has_password, mcp_enabled }` |
| PUT | `/api/admin/settings` | aceleași câmpuri + `smtp_pass?`, `clear_password?`, `mcp_enabled?` | setările |
| POST | `/api/admin/settings/test` | `{ to }` | `{ ok }` |

Setările se păstrează în baza de date, deci rămân la actualizarea aplicației (nu există `.env`). **Parola SMTP nu se trimite niciodată înapoi** (`has_password` spune doar dacă există) și se schimbă doar dacă este completată. `app_url` (`http(s)://…`) este adresa din linkurile e-mailurilor; fără ea se folosește adresa văzută ultima dată în browserul unui administrator, niciodată antetul `Host` al altor utilizatori (ar putea fi falsificat, iar e-mailurile către colegi ar duce pe alt site). `mcp_enabled` permite sau oprește asistenții AI pentru toată instituția. Testul trimite un e-mail real prin serverul SMTP salvat.

## Jurnalul de audit (admin)

| Metodă | Cale | Corp | Răspuns |
| --- | --- | --- | --- |
| GET | `/api/admin/audit` | | `{ rows: [{ id, at, username, ip, action, details }], total, oldest, retentionDays, integrity }` |
| POST | `/api/admin/audit/prune` | `{ until: "AAAA-LL-ZZ" }` | `{ deleted }` |

- **Integritatea**: fiecare înregistrare conține amprenta celei anterioare (`prev_hash` → `hash`), iar `integrity` (`verifyAudit`) recalculează lanțul: `{ ok, checked, legacy }` sau, dacă o înregistrare a fost modificată sau lipsește, `{ ok: false, brokenAt, reason }`. Triggere în baza de date fac rândurile doar-citire și refuză ștergerea celor de azi. Se întorc ultimele 2000 de înregistrări.
- **Curățarea** șterge înregistrările până la o dată anterioară zilei de azi, inclusiv; ziua de azi rămâne întotdeauna, iar curățarea însăși se consemnează. Automat, se păstrează ultimele 90 de zile.

## Copie de rezervă (admin)

| Metodă | Cale | Corp | Răspuns |
| --- | --- | --- | --- |
| GET | `/api/admin/export` | | `ansc-backup-<data>.anscbackup` (flux) |
| POST | `/api/admin/import` | `Content-Type: application/octet-stream`, arhiva însăși | `{ documents, users, created_at, … }` |

Exportul conține toată baza de date și toate fișierele (`src/backup.js`), generat în flux. Importul citește arhiva ca flux (poate avea mulți GB), o verifică și o aplică; un singur import odată (`409`). Dacă arhiva este deteriorată sau nu este un backup e-Management ANSC: `400`, **nimic nu a fost modificat**. Datele din 1.x (lanț de semnare pe document) se convertesc după import (`migrateSigning()`). Un import întrerupt lasă un folder `import-…`, șters la următoarea pornire.

## Serverul MCP (asistenții AI)

### POST `/api/mcp`
- **Acces:** `Authorization: Bearer ansc_…` (un jeton personal, vezi [Jetoane](#jetoane-pentru-asistenții-ai)), cât timp administratorul permite asistenții AI. `GET` și `DELETE` răspund `405` (serverul nu deschide fluxuri și nu păstrează sesiuni).
- **Corp:** JSON-RPC 2.0 (o cerere sau un lot de cel mult 50), transportul MCP „Streamable HTTP” fără stare, versiunile de protocol `2025-06-18`, `2025-03-26`, `2024-11-05`. Corpul poate avea până la 100 MB (fișierele atașate vin în base64). O notificare primește `202` fără corp.
- **Erori:** `401` jeton invalid, expirat sau revocat (cu `WWW-Authenticate`; 30 de încercări greșite de pe un IP → pauză de 10 minute, `429`), `403` asistenții AI opriți sau titularul trebuie să-și schimbe parola; erorile JSON-RPC au codurile standard (`-32600`, `-32601`, `-32602`).
- **Cum:** asistentul acționează **în numele titularului jetonului, cu exact aceleași drepturi**: documentele trec prin `accessClause`, modificările prin aceleași funcții ca formularul din pagină (`createDocument`, `updateDocument`), iar jurnalul de audit consemnează fiecare acțiune cu numele jetonului. Un jeton „doar citire” nu poate modifica nimic.
- **Ce nu poate face un asistent:** semna (cere tokenul fizic), șterge documente, administra conturi sau setări.

**Instrumentele** (`tools/list`, `tools/call`):

| Instrument | Tip | Ce face |
| --- | --- | --- |
| `whoami` | citire | Utilizatorul, rolul, subdiviziunea, dacă jetonul permite modificări, data serverului |
| `search_documents` | citire | Caută documente vizibile după text (fără diacritice și majuscule), etichete, perioade și stări (`my_turn`, `waiting_others`, `unseen`, `mine`, `unsigned`) |
| `get_document` | citire | Un document cu fișierele, lanțurile de semnare și contribuțiile |
| `read_file` | citire | Conținutul unui fișier: textul din Word/Excel/PowerPoint (extras cu un cititor ZIP propriu, cu buget de dezarhivare împotriva arhivelor „bombă”), text simplu, sau PDF-ul și imaginile întregi până la 10 MB |
| `verify_signatures` | citire | Verificarea semnăturilor unui PDF, ca `/api/files/:id/signatures` |
| `list_people`, `list_units`, `list_categories` | citire | Organigrama, angajații și categoriile cu etichete |
| `create_document`, `update_document` | modificare | Creează sau modifică un document (câmpurile din formular, fișiere în base64, cel mult 10 × 50 MB) |
| `remind_signer` | modificare | Retrimite e-mailul semnatarilor aflați la rând |
| `mark_seen` | modificare | Marchează documente ca văzute |

## Sarcini automate

Fără rute, dar parte din comportamentul serverului:

- **Reamintiri de semnare**: în zilele lucrătoare, între 9 și 18, cu o zi înainte de termenul de semnare și apoi zilnic cât timp este depășit, cel aflat la rând (sau înlocuitorul lui) primește un e-mail, cel mult unul pe zi (verificare la 30 de minute).
- **Jurnalul de audit** păstrează ultimele 90 de zile (curățare la pornire și apoi zilnic, consemnată).
- **La pornire**: folderele unui import întrerupt se șterg; fișierele fără document și fișierele lipsă din `data/uploads` se semnalează în jurnalul serverului (nu se șterg automat).
- **Oprirea curată** (`SIGINT`/`SIGTERM`): cererile în curs se termină, apoi baza de date se închide.

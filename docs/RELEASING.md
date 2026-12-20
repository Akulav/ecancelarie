# Versiuni și publicare

e-Management ANSC urmează aceeași convenție de versiuni și publicare ca toate aplicațiile web Akulav (AkulavBox, AutoNode, Workshop, GirlfriendAI, e-Management ANSC, Michelle, University Archive).

## Versiuni

- **[Semantic Versioning](https://semver.org/)**: `MAJOR.MINOR.PATCH`. O schimbare incompatibilă (date, configurare sau API care nu mai funcționează ca înainte) → major; o funcție nouă → minor; o corectură → patch.
- **Un singur fișier de versiune**, sursa adevărului: `version` din `package.json` (`package-lock.json` poartă același număr; `npm version X.Y.Z --no-git-tag-version` le schimbă pe amândouă). Serverul MCP o raportează în `serverInfo`.
- **`CHANGELOG.md`** în formatul [Keep a Changelog](https://keepachangelog.com/). Modificările în lucru stau sub `## [Nelansat]`; la publicare secțiunea devine `## [X.Y.Z] - AAAA-LL-ZZ`, cu subsecțiunile `### Adăugat`, `### Modificat`, `### Corectat`, `### Eliminat` sau `### Securitate`. Cea mai nouă versiune este întotdeauna sus.
- **Commit-ul de publicare** se numește `vX.Y.Z: <ce s-a schimbat, pe scurt>` și primește eticheta **`vX.Y.Z`**.

## Publicarea

1. Schimbați versiunea și mutați notele din `[Nelansat]` sub un titlu nou `## [X.Y.Z] - AAAA-LL-ZZ`.
2. Verificați local: `bash .github/scripts/version.sh` afișează versiunea sau spune ce nu coincide.
3. Commit `vX.Y.Z: …`, eticheta `vX.Y.Z`, apoi împingeți commit-ul și eticheta.

Eticheta pornește [`.github/workflows/release.yml`](../.github/workflows/release.yml):

1. verificările CI rulează din nou ([`ci.yml`](../.github/workflows/ci.yml), apelat ca flux reutilizabil);
2. `version.sh vX.Y.Z` verifică faptul că eticheta este egală cu `package.json` și că `CHANGELOG.md` are secțiunea versiunii, pe care o afișează;
3. `gh release create` publică versiunea pe GitHub cu acea secțiune drept note. GitHub atașează singur **Source code (zip)** și **Source code (tar.gz)** (doar fișierele din git: fără `data/` și `node_modules/`);
4. cele două arhive se descarcă exact cum le servește pagina versiunii, iar sumele lor SHA-256 se încarcă drept **`ecancelarie-X.Y.Z-SHA256SUMS.txt`**.

Nimic nu se compilează pe GitHub: aplicația rulează din sursă (`npm install`, `npm start`).

## Verificarea unei descărcări

```bash
sha256sum -c ecancelarie-X.Y.Z-SHA256SUMS.txt --ignore-missing
```

(Pe Windows: `Get-FileHash ecancelarie-X.Y.Z.zip -Algorithm SHA256` și comparați cu rândul din fișier.)

## CI

[`ci.yml`](../.github/workflows/ci.yml) rulează la fiecare push pe `main` și la fiecare pull request, cu două joburi:

- **Version**: același în toate depozitele, `bash .github/scripts/version.sh`.
- **Checks**: verificările proprii: `npm ci`, sintaxa fiecărui fișier sursă (`src/`, `scripts/`, `public/app.js`), apoi serverul pornit pe un folder de date gol trebuie să servească pagina, `app.js` și `/vendor/vue.js`, iar `/api/me` fără sesiune să răspundă `401`.

---
closed: 2026-12-12T21:44:47Z
agent: claude
---
# Ruční synchronizace balíčků

Šlo o nezdařenou instalaci závislostí ve FAWE a následné úvahy o zapojení do martinman.dev. Instalace z lockfilu i build nakonec prošly, integrace zatím zůstala u návrhu.

### Co se udělalo
- Pád `EACCES`/`EEXIST` způsobila npm cache se soubory vlastněnými `root` (zřejmě po dřívějším `sudo npm`), ne závislosti. Instalace ji obešla dočasnou cache.
- Varování ERESOLVE byl skutečný konflikt TypeScriptu 7 s `vue-tsc`, vyřešený přechodem na `^6.0.3` a novým lockfilem.
- `nuxt prepare` a build prošly, typecheck končí chybami.
- Posouzeno zapojení do webu a ukládání podpisů; k tomu se v kódu nic neměnilo.

### Rozhodnutí
- Claude doporučil samostatnou subdoménu, aby podpisy a dokumenty v IndexedDB nesdílely úložiště s hlavním webem. Uživatel to zatím nepotvrdil.
- K nápadu na cookies a hashování Claude doporučil zůstat u IndexedDB: cookies data posílají na server a z hashe je nelze obnovit.

### Zbývá
- Odpovědět, zda zavést mazání dokumentu a rozpracované práce po 7 dnech, neukládat původní fotku podpisu a opravit vykreslování PDF.
- Opravit chyby po přechodu na pdfjs-dist 6 a ověřit PDF v prohlížeči (zatím neověřeno).
- Opravit vlastnictví cache: `sudo chown -R 502:20 ~/.npm`.
- Přejít na podporovanou verzi Node (24 LTS nebo 26); lokální 25.8.1 podporovaná není.
- Prověřit 17 zranitelností z auditu (3 vysoké).
- Po potvrzení subdomény připravit nasazení a stránky na webu; Netlify a DNS založí uživatel.

### Změněné soubory
- `package.json`

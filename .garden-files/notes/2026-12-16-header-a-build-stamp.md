---
type: feat
scope: ui
commit: pridat header ve stylu gta a oznaceni buildu
---

### Header ve stylu GTA//DB a označení buildu dole

- **Co je jinak:** Nad aplikací je tmavá lišta jako u GTA//DB: odkaz zpět na martinman.dev, logo FAWE, navigace // DOMŮ · // PDF · // EXCEL · // NASTAVENÍ, tlačítko „i“ a badge s otevřeným dokumentem (PDF · 3 STRANY / XLSX · 2 LISTY, skryté bez souboru). Dole uprostřed je pilulka s verzí buildu jako v Budget Trackeru.
- **Proč:** FAWE jako součást martinman.dev měla vypadat sourodě s ostatními nástroji a být jasné, jakou verzi buildu kdo má.
- **Co tím získáš:** Navigace dělá skutečné věci: // PDF a // EXCEL otevřou dialog pro otevření souboru s odpovídajícím filtrem, // DOMŮ resetuje přiblížení, // NASTAVENÍ skrývá „Zapomenout uložená data“ (dostupné i bez otevřeného dokumentu), „i“ ukáže shrnutí soukromí a verzi buildu. Na mobilu rozbalovací nabídka.

<!-- tech -->
- `app/components/FaweHeader.vue`: props `docLabel`, emituje `home` / `open-pdf` / `open-xlsx` / `forget`; žádné externí fonty (system-ui + ui-monospace), takže striktní CSP a „žádné third-party requesty“ zůstávají.
- `app/components/BuildStamp.vue`: fixed pilulka dole, verze z `runtimeConfig.public.faweBuild`.
- `nuxt.config.ts`: `faweBuild()` — UTC CalVer z poslední změny relevantních cest (jako Budget); u nečistého stromu čas buildu, čistý commit dává čas commitu.
- `app/pages/index.vue`: header jako první řádek flex layoutu `word-shell` (sticky tady nefunguje, `overflow: hidden`), `docLabel` computed, `openDocPicker()` přepíná `accept` file inputu.

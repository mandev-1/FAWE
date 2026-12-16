---
closed: 2026-12-13T10:08:36Z
agent: claude
---
# Ruční synchronizace balíčků

Instalace závislostí ve FAWE selhávala kvůli souborům v `~/.npm/_cacache`, které vlastní `root`, ne kvůli konfliktu balíčků. S oddělenou cache prošly `npm ci`, build i `generate`, ale typecheck neprochází.

### Co se udělalo
- Nalezeno 559 souborů v cache vlastněných `root` (pravděpodobně po `sudo npm` z 29. 10.).
- `typescript` snížen z `^7.0.2` na `^6.0.3`, protože `vue-tsc` vyžaduje verzi pod 7.
- Vytvořen a zkontrolován nový lockfile, z něj nainstalováno 671 balíčků; Nuxt je 4.7.1.
- Prošly `nuxt prepare`, `npm run build` i `npm run generate`.
- Do paměti agenta uložena poznámka o úskalích npm prostředí.

### Rozhodnutí
- Použita dočasná oddělená cache, `~/.npm` zůstala beze změny.
- `app/pages/index.vue` agent neupravoval, jde o rozpracovanou práci uživatele.

### Zbývá
- Opravit vlastnictví cache, jinak běžný `npm install` bude dál selhávat: `sudo chown -R "$(id -u):$(id -g)" ~/.npm`
- Opravit 16 chyb `nuxt typecheck` v `index.vue` po přechodu na pdfjs-dist 6:
  - `pdfDocProxy?.destroy()` při zavření či výměně dokumentu spadne na `TypeError`; náhrada je `pdfDocProxy?.loadingTask.destroy()`.
  - `render()` vyžaduje parametr `canvas`.
  - Volba `isEvalSupported` byla odstraněna.
- Node 25.8.1 není Nuxtem podporovaný; doporučen Node 24 LTS.
- `npm audit` hlásí 17 zranitelností (14 středních, 3 vysoké), neřešeno.
- Agent čeká na odpověď, zda má volání pdfjs opravit.

### Změněné soubory
- `package.json`
- `/Users/sharkattack/.claude/projects/-Users-sharkattack-Documents-GitHub-FAWE/memory/npm-env-pitfalls.md`
- `/Users/sharkattack/.claude/projects/-Users-sharkattack-Documents-GitHub-FAWE/memory/MEMORY.md`

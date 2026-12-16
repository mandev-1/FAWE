---
type: feat
scope: storage
commit: sifrovat lokalne ulozene data (ml-kem-768 + aes-256-gcm)
---

### Uložená data jsou šifrovaná, s post-kvantovou obálkou

- **Co je jinak:** Podpisy, dokument i rozpracovaná práce se v prohlížeči ukládají šifrovaně: AES-256-GCM pod klíčem, který obaluje hybrid náhodného tajemství zařízení a sdíleného tajemství ML-KEM-768 (FIPS 203, @noble/post-quantum). Klíčový materiál leží v oddělené IndexedDB databázi `fawe-keys`, takže samotná databáze dat `fawe-local` je bez ní nečitelná.
- **Proč:** Dosah se ukládaly nešifrovaně; kdo zkopíroval databázi, měl hned podpisy i dokument. Teď z ní sám o sobě nic nedostane — a sebrané šifrované bajty odolají i pozdějšímu kvantovému útoku (AES-256 je kvantově odolné, obálka klíče je PQC hybrid).
- **Co tím získáš:** Ochranu proti vyexportování/úniku uložených dat a „harvest now, decrypt later“. **Limit bez hesla:** kdo čte celý profil prohlížeče (oba databáze), data přečte taky — proti majiteli stroje to nechrání, to by vyžadovalo heslo uživatele.
- Staré nešifrované záznamy se při prvním načtení automaticky přeuloží šifrovaně (migrace schema 1 → 2). „Forget saved data“ maže i klíče, takže dříve zkopírovaná data zůstanou navecky nečitelná.

<!-- tech -->
- `app/utils/session/storageCrypto.ts`: `StorageSeal` — ML-KEM-768 encapsulate/decapsulate, HKDF-SHA-256 (device ‖ kem shared secret) → AES-GCM klíč, obálka DEK v raw slotu `wrap` datové DB; `StorageUnavailableError` při ztracených klíčích.
- `app/utils/session/IndexedDbSessionStore.ts`: SCHEMA 2, každý záznam se zapečetí (vlastní IV), `clear()` maže i klíčovou DB, `load()` pri StorageUnavailableError maže nečitelná data a startuje nové.
- Ověřeno: vue-tsc, `nuxt generate` (+CSP), node smoke-testy (KEM/DEK roundtrip, seal/open, odmítnutí poškozeného ciphertextu i špatného device secretu).

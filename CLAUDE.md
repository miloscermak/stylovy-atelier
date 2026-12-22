# Stylový ateliér

Webová aplikace, která naučí model FLUX výtvarný styl z 10–50 obrázků (LoRA trénink na fal.ai) a pak v tomto stylu generuje nové obrázky z textu nebo z fotky. Čistě statická stránka bez backendu a bez build kroku. Běží na https://atelier.inspiruj.se (Netlify, web `stylovy-atelier`, DNS u Hostingeru) jako projekt pro AIdvent. Nasazuje se ručně: `netlify deploy --prod`, push na GitHub sám nic nenasadí.

## Soubory
Veřejný web je jen složka `web/`, nic jiného Netlify nepublikuje.
- `web/index.html` – struktura stránky
- `web/style.css` – vzhled (barvy jako CSS proměnné v `:root`)
- `web/app.js` – logika aplikace (vanilla JS, jedna IIFE, bez knihoven)
- `web/demo.js` – úvodní ukázka „stejný motiv, jiný styl“. Motivy jsou SVG v `index.html`, vlastní fotku návštěvníka překreslují čtyři filtry v canvasu. Nevolá žádné API, fotka neopustí prohlížeč.
- `web/favicon.svg` – ikona
- `web/og.jpg` – náhled pro sdílení (snímek úvodu 1200 × 630)
- `AGENTS.md` – jen odkaz na tento soubor (kvůli jiným AI nástrojům), nic do něj nepsat
- `netlify.toml` – publikace a bezpečnostní hlavičky (CSP)

## Zásady, které se nesmí porušit
- **API klíč nikdy v kódu ani v repozitáři.** Každý uživatel zadává vlastní fal.ai klíč. Klíč jde jen přímo z prohlížeče na fal.ai. Bez zaškrtnutí „Zapamatovat“ je v `sessionStorage` (zmizí se zavřením karty), se zaškrtnutím v `localStorage`.
- **Žádné externí skripty ani inline `<script>`.** CSP v `netlify.toml` povoluje jen `script-src 'self'`, což chrání klíč před XSS. Nový kód patří do `app.js`, případně do dalšího vlastního souboru.
- **Data z API a z importu vkládat do HTML jen přes `escapeHtml()`.** Import stylů z JSON prochází `normalizeImportedStyle()`.
- **Přístup k úložišti jen přes `storeGet/storeSet/storeRemove`.** `localStorage` může v prohlížeči chybět nebo házet výjimky a aplikace musí běžet dál.

## fal.ai API (ověřeno 12/2026)
- Trénink: `fal-ai/flux-lora-fast-training`, $2 za 1 000 kroků (lineárně).
  - **S popisky (výchozí):** každý obrázek se popíše přes `openrouter/router/vision` (vstup `model` + `prompt` + `image_urls`, výstup `output`; `model` je povinný). Dřívější `fal-ai/any-llm/vision` fal.ai ukončil. Prompt záměrně zakazuje zmínky o stylu a technice. Do ZIPu jde `img_001.txt` s textem `TRIGGER, popis obsahu`. Trénink jde s `is_style: false`, protože `is_style` podle dokumentace vlastní popisky vypíná a při vlastních popiscích fal.ai trigger sám nepřidá. Důvod: bez popisků se model učí i obsah datasetu a pak ho kreslí do všeho (ověřeno: fotka muže na pódiu → žena na židli z datasetu).
  - **Bez popisků:** `is_style: true`, popisek je jen trigger.
  - Popisky se účtují podle tokenů, skutečnou cenu vrací odpověď v `usage.cost` a přičítá se k útratě v záhlaví. Popis fotky (Florence-2) cenu nevrací, do útraty se nepočítá.
- Generování: `fal-ai/flux-lora` a `fal-ai/flux-lora/image-to-image`, $0.035/MP, **zaokrouhleno nahoru na celé MP**. Proto mají všechny formáty ≤ 1 MP (1 024 × 1 024 by se účtovalo jako 2 MP).
- Fronta: `https://queue.fal.run/{endpoint}`, stavy jen `IN_QUEUE`, `IN_PROGRESS` a `COMPLETED` (chyba = pole `error` u COMPLETED). Zrušení: `PUT cancel_url` vrací 200 (vyřazeno z fronty), 202 (jen žádost, úloha může doběhnout), 400 (už je hotovo), 404 (neexistuje). Sledování se ukončuje jen u 200 a 404, jinak by se zaplacený styl ztratil.
- CORS předběžné dotazy z prohlížeče procházejí pro frontu, stav, zrušení, upload i `v3`/`v3b.fal.media` (ověřeno 21. 12. 2026).
- Upload: `POST https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3`, pak `PUT` na `upload_url`. Nad 90 MB by byl potřeba vícedílný upload, ten aplikace nemá a ZIP nad 90 MB odmítne.
- FLUX vyžaduje rozměry dělitelné 16. Všechny velikosti počítá `fitForFlux()` (malé fotky zvětší na 1 MP za stejnou cenu, panoramata ořízne na 3 : 1), předvolby v HTML jsou ručně zvolené násobky 16 do 1 MP.
- Image-to-image: výchozí `strength` je 0,7. Při 0,85 (výchozí ve fal.ai) model u silného stylu fotku úplně přemaluje obsahem z datasetu (ověřeno na skutečném výsledku).
- Před image-to-image se fotka automaticky popíše modelem `fal-ai/florence-2-large/detailed-caption` (vstup `image_url`, výstup `results`) a popis jde do promptu. Bez něj model kreslí obsah tréninkových obrázků, protože trénink s `is_style` používá jako popis jen klíčové slovo.
- Výstup obsahuje `has_nsfw_concepts`. Zablokovaný obrázek je černý a účtuje se.

## Jak to funguje
- Rozběhnutý trénink se ukládá do `localStorage` (`stylovy_atelier_pending_training`). Po zavření a znovuotevření stránky se sledování obnoví (`resumePendingTraining`).
- Přechodné chyby (`isTransient`: výpadek sítě, 401/403, 408, 429, 5xx) záznam o tréninku nemažou, konečné chyby ano. Dotazy na frontu se při výpadku samy opakují (`falGetJson`).
- Nový trénink se neodešle přes nedokončený starší bez potvrzení, protože by přepsal jeho záznam.
- Galerie se ukládá do `localStorage` (`stylovy_atelier_gallery_v1`, max. 60 položek). Jen odkazy a údaje, soubory leží na fal.ai a jejich životnost není ověřená.
- Neaktivní tlačítka vždy píšou, co chybí (`trainMissing`, `genMissing`).
- Generování má časový limit 5 minut (`GEN_TIMEOUT_MS`).

## Lokální spuštění
Kvůli `localStorage` je potřeba HTTP server, ne `file://`:

```bash
python3 -m http.server 8765 --directory web
```

Pak otevřít http://localhost:8765. Bez skutečného klíče jde UI testovat s podvrženým `window.fetch`.

## Otevřené body
- Vlastní volání fal.ai s novým popisovačem je testované jen s mockem, ne se skutečným klíčem.
- Ceny ve štítcích `<option>` jsou natvrdo v HTML.
- CSP dovoluje spojení na jakoukoli https adresu (`connect-src https:`). Zúžit na fal.ai jde, až se ze skutečného provozu ověří, jakou adresu vrací upload (`upload_url`).
- Knihovna je pro nového návštěvníka prázdná. Chtělo by to jeden hotový styl na vyzkoušení.

## AIdvent
Projekt je den 21 v AIdventu (`~/ai/advent26`, článek `dny/21.md`). Patička nese podpis AIdventu. Při změně adresy webu upravit i `og:` značky v `web/index.html`.

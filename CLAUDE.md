# Stylový ateliér

Webová aplikace, která naučí model FLUX výtvarný styl z 10–50 obrázků (LoRA trénink na fal.ai) a pak v tomto stylu generuje nové obrázky z textu nebo z fotky. Čistě statická stránka bez backendu a bez build kroku. Nasazená na Netlify jako projekt pro AIdvent.

## Soubory
- `index.html` – struktura stránky
- `style.css` – vzhled (barvy jako CSS proměnné v `:root`)
- `app.js` – veškerá logika (vanilla JS, jedna IIFE, bez knihoven)
- `netlify.toml` – publikace a bezpečnostní hlavičky (CSP)

## Zásady, které se nesmí porušit
- **API klíč nikdy v kódu ani v repozitáři.** Každý uživatel zadává vlastní fal.ai klíč. Klíč jde jen přímo z prohlížeče na fal.ai. Bez zaškrtnutí „Zapamatovat“ je v `sessionStorage` (zmizí se zavřením karty), se zaškrtnutím v `localStorage`.
- **Žádné externí skripty ani inline `<script>`.** CSP v `netlify.toml` povoluje jen `script-src 'self'`, což chrání klíč před XSS. Nový kód patří do `app.js`.
- **Data z API a z importu vkládat do HTML jen přes `escapeHtml()`.** Import stylů z JSON prochází `normalizeImportedStyle()`.
- **Přístup k úložišti jen přes `storeGet/storeSet/storeRemove`.** `localStorage` může v prohlížeči chybět nebo házet výjimky a aplikace musí běžet dál.

## fal.ai API (ověřeno 12/2026)
- Trénink: `fal-ai/flux-lora-fast-training`, $2 za 1 000 kroků (lineárně).
  - **S popisky (výchozí):** každý obrázek se popíše přes `fal-ai/any-llm/vision` (vstup `prompt` + `image_urls`, výstup `output`). Prompt záměrně zakazuje zmínky o stylu a technice. Do ZIPu jde `img_001.txt` s textem `TRIGGER, popis obsahu`. Trénink jde s `is_style: false`, protože `is_style` podle dokumentace vlastní popisky vypíná a při vlastních popiscích fal.ai trigger sám nepřidá. Důvod: bez popisků se model učí i obsah datasetu a pak ho kreslí do všeho (ověřeno: fotka muže na pódiu → žena na židli z datasetu).
  - **Bez popisků:** `is_style: true`, popisek je jen trigger.
  - Cenu `any-llm/vision` se z webu fal.ai nepodařilo ověřit (standardní model, řádově centy za dataset).
- Generování: `fal-ai/flux-lora` a `fal-ai/flux-lora/image-to-image`, $0.035/MP, **zaokrouhleno nahoru na celé MP**. Proto mají všechny formáty ≤ 1 MP (1 024 × 1 024 by se účtovalo jako 2 MP).
- Fronta: `https://queue.fal.run/{endpoint}`, stavy jen `IN_QUEUE`, `IN_PROGRESS` a `COMPLETED` (chyba = pole `error` u COMPLETED). Zrušení: `PUT cancel_url`.
- Upload: `POST https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3`, pak `PUT` na `upload_url`. Nad 90 MB by byl potřeba vícedílný upload, ten aplikace nemá a ZIP nad 90 MB odmítne.
- FLUX vyžaduje rozměry dělitelné 16. Všechny velikosti počítá `fitForFlux()`, předvolby v HTML jsou ručně zvolené násobky 16 do 1 MP.
- Image-to-image: výchozí `strength` je 0,7. Při 0,85 (výchozí ve fal.ai) model u silného stylu fotku úplně přemaluje obsahem z datasetu (ověřeno na skutečném výsledku).
- Před image-to-image se fotka automaticky popíše modelem `fal-ai/florence-2-large/detailed-caption` (vstup `image_url`, výstup `results`) a popis jde do promptu. Bez něj model kreslí obsah tréninkových obrázků, protože trénink s `is_style` používá jako popis jen klíčové slovo.
- Výstup obsahuje `has_nsfw_concepts`. Zablokovaný obrázek je černý a účtuje se.

## Jak to funguje
- Rozběhnutý trénink se ukládá do `localStorage` (`stylovy_atelier_pending_training`). Po zavření a znovuotevření stránky se sledování obnoví (`resumePendingTraining`).
- Přechodné chyby (výpadek sítě, 401/403, 5xx) záznam o tréninku nemažou, konečné chyby ano.
- Generování má časový limit 5 minut (`GEN_TIMEOUT_MS`).

## Lokální spuštění
Kvůli `localStorage` je potřeba HTTP server, ne `file://`:

```bash
python3 -m http.server 8765
```

Pak otevřít http://localhost:8765. Bez skutečného klíče jde UI testovat s podvrženým `window.fetch`.

## Otevřené body
- Netestováno proti živému fal.ai API (jen s mockem). Hlavně CORS u uploadu a skutečný tvar odpovědí.
- Náhledy datasetu načítají fotky v plném rozlišení (paměť u 50 velkých fotek).
- Délky a ceny ve štítcích `<option>` jsou natvrdo v HTML.

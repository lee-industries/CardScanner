# Card Scanner

A standalone desktop app (Electron + TypeScript + React) for scanning trading cards on a black desk under a fixed camera. It works directly with your **card vault data**, the same Neon database and Vercel Blob photo store the Cardfolio website uses, so nothing else has to run, and the PC doesn't need the Cardfolio code at all.

1. **Pick the type:** Pokémon, Baseball, Basketball or Football. Each type has its own identify and research workflow.
2. **Place a card and press Scan card** (or Space). The AI runs only when you press it.
3. The card is **identified**, then **found in your vault** (or marked new), and its **recent sold listings are researched**.
4. An **overlay on the live video** shows what it is, whether you own it, and what it sells for.
5. Review: for a new card, confirm the entry, choose which found sales go into its sales history and which photo to use, then save the batch. For a card you already own, add the newly found sales to its sales history.

No camera yet? The **Simulator** places card photos on a virtual black desk, so you can run the whole flow today.

## Setup on a new PC

Needs Node 20.9+ and git.

```sh
git clone https://github.com/lee-industries/CardScanner.git
cd CardScanner
npm install
npx install-electron   # downloads the Electron runtime
npm run dev
```

If you already have a `.env` file, put it in the CardScanner project folder before starting the app. The app loads it automatically; credentials saved in Settings take precedence. `OPEN_API_KEY` is also accepted as an alias for `OPENAI_API_KEY`.

Otherwise, on first launch, **Settings** opens. Paste a `.env` block with these three keys (or type each one):

| Key | Where to find it |
|---|---|
| `DATABASE_URL` | Vercel → your Cardfolio project → **Storage** → the Neon database → `.env.local` tab |
| `BLOB_READ_WRITE_TOKEN` | Vercel → **Storage** → the Blob store → `.env.local` tab |
| `OPENAI_API_KEY` | platform.openai.com → API keys (the same key the website uses is fine) |

Then **Save & test connection**: it checks the database (and counts your cards), the photo store, and the OpenAI key, without spending any AI credit. Keys saved through Settings are encrypted with your OS account (DPAPI on Windows) in the app's settings file. Keep your local `.env` out of git.

> If Windows says *"An Application Control policy has blocked this file"* when Electron starts, that's Smart App Control blocking `electron.exe`. See **Windows Security → App & browser control → Smart App Control**.

## Scanning

- **Scan card / Space** captures the card. If you've pressed **Calibrate** (with the desk empty), the local detector outlines the card and the photo is cropped to it; otherwise the whole frame is sent. The detector runs on your PC and never calls the AI.
- **Auto** (off by default, needs Calibrate) scans every card on its own as soon as it holds still. One AI identify and one sales search per card.
- **Scan the back too** (Settings): press Scan card for the front, flip the card, then press **Scan back**. The back helps with year, set and number.
- **Change** in the header returns to the type picker. Each session is one type, and its batch saves as one purchase.

**Cost per card:** about 1–2¢ to identify and 3–5¢ for the sales search (OpenAI web search), on your OpenAI account. Identify takes 5–20 s; the sales search 30–60 s, in the background while you scan the next card.

## Research workflows

| | Pokémon | Sports (Baseball, Basketball, Football) |
|---|---|---|
| Identifies | Card name (with ex/V/VMAX/GX), English expansion, collector number (`199/165`), printing (holo, reverse, 1st edition, illustration rare), language, slab grade and cert | Player, year + brand + product (`2017 Panini Prizm`), card number, **parallel**, **serial stamp** (`37/50`), Rookie/Auto/Patch/Short Print, slab grade and cert |
| Set check | Official set name from TCGdex by name + number (corrects misread set symbols) | — |
| Verified sales | **PriceCharting** sold listings for the exact grade tab (Ungraded, PSA 10, or Grade 9 filtered to the grader) | **SportsCardsPro** sold listings, same grade rules |
| AI web search | Same set, number and printing, same grade; PriceCharting, eBay sold, 130point, PSA APR, TCGplayer (raw) | Same parallel and **print run** (any copy of /50), autograph if present, same grade; SportsCardsPro, eBay sold, 130point, Goldin, Fanatics Collect, PSA APR, Card Ladder |
| Pictures | Official TCGdex scan + price-guide picture | Price-guide and listing pictures |

**Verified** sales are read from real sold-listing pages and are kept for the sales history by default. **Unverified** ones come from the AI search with nothing on a fetched page backing them up; they're shown with their link and are opt-in. A card's **value** is the average of its sales history, the same rule as the website.

## In your vault?

Each physical card is its own record in the vault, so a match means *you already own copies of this card*. Only a slab's cert number proves it's the same physical card.

| Verdict | Meaning | What you can do |
|---|---|---|
| Already in vault (same slab) | Same grading cert number | Add the found sales to its sales history; skip |
| In your vault: N copies | Same name, set, number (and parallel/print run for sports) | Add found sales to one of them; skip; or add as another copy |
| On your Want List | Matches a Want List card | Add it to the vault |
| Maybe in your vault | Similar, but something differs (number, parallel) | Compare and decide |
| New card | Not in the vault | Confirm and add to the batch |

## How it works

```
camera / simulator ─► <video> ─► detector (local) ─► Scan card ─► crop (JPEG)
                                                                    │
       ┌──────────────────────── main process (keys stay here) ◄──┘
       │  identify: OpenAI vision, per-type prompt (+ TCGdex set check for Pokémon)
       │  research: OpenAI web search ∥ price-guide search ∥ official data → verified + unverified sales, pictures
       │  vault:    Neon Postgres (read cards, insert purchase + cards, update sales history)
       │  photos:   Vercel Blob, photos/<uuid>.jpg
       ▼
  overlay + review ─► batch ─► one database transaction
```

| Path | What's there |
|---|---|
| `src/main/workflows/` | **Per-type workflows**: `pokemon.ts`, `sports.ts` (identify prompt, research prompt, price guide, official data). |
| `src/main/identify.ts`, `research.ts` | Identification and the found-sales pipeline. |
| `src/main/db.ts`, `photos.ts` | The shared database and photo store. Writes match the website's format exactly. |
| `src/core/records.ts` | Record rules (validation, sales-history records, value). Unit-tested. |
| `src/core/price-guide.ts` | PriceCharting/SportsCardsPro parsing and sale verification. Unit-tested on sample pages. |
| `src/core/match.ts`, `presence.ts` | Vault matching and card detection. Unit-tested. |
| `src/renderer/src/` | UI: type picker, stage and overlay, review, settings. |
| `src/shared/cards.ts` | The data model (the database's shape). |

### The shared database

The Cardfolio website owns the database schema: it creates and migrates the tables. Card Scanner never changes the schema. On connect it checks that every column it writes exists, and otherwise asks you to open the website once so it can update the tables. Cards are written exactly as the website writes them: `PKM-<uuid>` card ids, `PUR-<uuid>` purchase ids, JSON photo, sales and trait lists, and `market_value` = average sale. Both apps can be used at the same time.

`npm run check:db` (with `DATABASE_URL` set in the shell) is a read-only check: required columns, every saved card readable, and the scanner's INSERT/UPDATE statements valid against the live schema (planned with `EXPLAIN`, never run).

## Desk and camera tips

- In **Camera** mode, use the **Zoom** slider or `+` / `−` keys for 1–4× digital zoom. The preview, detector and saved scans use the same crop. Changing zoom turns Auto off and clears calibration; clear the desk and calibrate again before using Auto.
- Enable **Use volume dial for zoom** to use a keyboard's Volume Up / Volume Down dial while the scanner is focused. Switching to another app restores normal volume controls. If registration fails, the app shows a message; use the slider or map your dial to `+` / `−` in your keyboard software. Physical dial behavior depends on the keyboard and macOS and needs testing on your setup.
- **Black, matte desk** (as you have it). Card borders stand out clearly; black-bordered cards (some sports parallels) are harder for the detector to outline, so press Scan card without relying on the outline, or put them in a toploader.
- **Fixed, diffused light** from two sides at about 45° to keep glare off holos and slabs. Calibration locks the webcam's exposure and white balance where the camera allows it.
- **Camera straight down**, with the card filling a third to half of the frame. A 1080p webcam is plenty; crops are sent at up to 1600 px.
- Detector tuning lives in `DEFAULT_CONFIG` in `src/core/presence.ts`. The coverage and motion readouts under the video show live values to tune against.

## Development

```sh
npm test            # unit tests: detection, matching, record rules, price-guide parsing
npm run typecheck
npm run build       # production build into out/
npm run check:db    # read-only check of the shared database
```

Next ideas: perspective correction (find the card's corners and flatten it before identifying), a free local first pass that matches the crop against vault photos before calling the AI, the Want List "Got it" move (Want List → vault, keeping its sales history), and an electron-builder installer.

# Ricette: recipes, shopping list and pantry

A small app (IT / DE / EN) that runs in the browser on phone, laptop and desktop,
works offline, and keeps all your data as plain files in this repository.

- **Two tabs for recipes:** **Import** holds the import tools (link, photo, write by hand, "Save in" folder, imports in
  progress, recently added); **Recipes** is your collection (search, pinned tags, filters, sorting, folders).
- **Recipes:** paste a link and it gets imported automatically, with its photo, or add a recipe by hand.
- **Recipes from photos (free):** tap *Recipe from a photo*, choose 📖 book or ✍️ note, and photograph the page
  (several pages are fine). The text is read for free on GitHub with Tesseract (open-source text recognition),
  turned into title, servings, ingredients and steps, and the recipe appears marked with its source (book title and
  page) and with the original pages attached, ready for you to check. A photo of the dish is taken from Wikipedia,
  with credit to its author. For **handwriting**, let your phone read the text (iPhone Live Text, Google Lens),
  copy it and use *Or paste the text*: the recipe opens straight away for checking.
- **Whole cookbooks (PDF or EPUB):** on the Import tab tap **📚 Whole book**, pick the file, and every recipe in the
  book becomes its own recipe, in a folder named after the book (with the cover). Each one keeps its page number, a
  picture of its page(s) to check against, and the book's own photo when there is one (on the page, or a photo page
  facing it). PDFs with text take a few minutes; scanned PDFs are read page by page with the same free text
  recognition as photos and take longer (roughly 5–15 s per page). Recipes are marked "check" because a book's
  layout can fool the reader. The file is read by GitHub in your private repo and deleted afterwards. The app uploads
  up to 50 MB; for bigger files, put them in the repo's `books/` folder (GitHub website or git) and they're picked up
  automatically. From v59 imports run on your NAS (see `nas/README.md` in the data repository), using no GitHub
  Actions minutes.
- **Photos from the web:** recipes without a picture (typed in, pasted, books without photos, and all the ones you
  already have) get one automatically: Wikipedia first, then Pixabay (with your free key), then Openverse (openly
  licensed photos, no key, a few per run). The GitHub job does it, 40 recipes per sync, and each recipe is only tried
  once. While editing a recipe, **🔍 Search photo online** shows a grid of candidates from all sources. The
  photographer/licence is saved with the picture. Pictures are always stored in your repo: if a site doesn't let the
  phone download one, the app shows it from its address for a moment and GitHub saves the copy.
- **Pixabay key (free, no card):** create an account on pixabay.com and log in, open pixabay.com/api/docs: your key is
  shown in the "Parameters" section next to *key*. Paste it in **Settings → Online**. It is saved in your private data
  repo (`data/prefs.json`), so it works on every device and for the GitHub job. Limit: about 100 requests a minute.
  (Pexels has paused new API keys; if you already have one, it can still be added under Settings → Online.)
- **Ideas from the web ("What should I cook?"):** tick ingredients you have (things about to expire are preselected,
  and you can add others), then **Suggest recipes**. TheMealDB (free, English, ~700 recipes) answers within seconds.
  GialloZafferano, Il Cucchiaio d'Argento, Chefkoch and BBC Good Food are searched by the GitHub job in each site's
  language (results in about a minute, run by the importer on the NAS). Each result shows which of your ingredients
  it uses and what's missing; recipes with more missing ingredients than your limit (Settings → Online, default 3;
  salt, pepper, oil and water don't count) are tucked away under "show more". **Save** adds one to your recipes with
  its photo. Sources can be switched on/off one by one. Sites can change their pages or block automated searches;
  when that happens the app says which site couldn't be reached.
- **Ingredients in three languages:** the pantry check now knows that "Eier", "eggs" and "uova" are the same thing
  (about 190 common ingredients), so German and English recipes are matched against an Italian pantry too.
- **Photos:** add as many as you like to any recipe (camera or files), pick the cover, remove them.
  They're shrunk on the device (about 250 KB each) and kept on every device, so they show offline too.
- **Tags:** recipes get automatic tags from their ingredients, title and time. Each recipe gets one course
  (antipasti, primi, secondi, contorni, desserts, drinks), plus salads, soups, pasta, rice, meat, fish, vegetarian,
  vegan, quick ≤ 30 min and oven-baked. Add your own tags on the recipe page, and remove any automatic tag that
  doesn't fit. In **Settings → Tags** you can rename, switch off, or add keywords to any automatic tag (keywords on a
  course tag win over the guess, e.g. "gnocchi" → Primi). You can also create your own keyword tags (e.g.
  *Aperitivo*: spritz, prosecco) and rename or delete your own tags across all recipes. Tag settings sync like
  everything else, in `data/tags.json`.
- **Origin tags:** recipes also get a country tag (🇮🇹 Italia, 🇬🇷 Grecia…) and a continent tag (🌍 Europa, 🌏 Asia,
  🌍 Medio Oriente, 🌎 America Latina…). They come from the cuisine the website states (schema.org `recipeCuisine`,
  TheMealDB's area), from words of origin in the title ("insalata greca", "Thai curry", "Wiener Schnitzel",
  "alla romana") and from a few hundred well-known dishes (carbonara, paella, moussaka, ramen…). An origin word beats a
  dish name ("Pizza alla messicana" → Messico). If nothing is clear the recipe gets no origin tag rather than a guess.
  Fix it in the recipe's **Origin / cuisine** field (e.g. "Greek", "Italia", "Thai"), or remove the tag; in Settings →
  Tags → Origin you can switch any of them off, rename them or add keywords (e.g. "nonna Fatima" → Marocco, which also
  brings its continent). Filters have an **Origin** group.
- **Sorting and filters:** sort by newest, A–Z, quickest, fewest ingredients, most or recently cooked, or "what I
  have". Filter by tags (grouped into course, diet and more), source (web / book / note), time, or "ready with my
  pantry" across all folders. **Pin** tags (📌 in the filters or in Settings → Tags): pinned tags come first in the
  filters and appear as one-tap shortcuts above your recipes; the others are sorted by how often they're used.
- **What should I cook?** Two orders: **I have most of it** (the biggest share of ingredients already at home first)
  or **Expiring first** (recipes that use what goes bad soonest first, showing which item and when). One tap adds
  what's missing to the shopping list. Salt, pepper, oil and
  water count as always available (you can turn that off).
- **Folders:** organize recipes in folders and sub-folders, each with a cover: your own photo, or automatically the
  newest recipe's photo. Choose where imports go with "Save in" on the Import tab; search looks through every
  folder. Delete a folder with 🗑 inside it (or ⋯ on its tile): keep its recipes (they move up) or delete them too.
- **Times: hands-on work and waiting.** Every recipe shows its total time split into 🔪 work and ⏳ waiting.
  Times stated by the recipe come first: "Prep/Cook/Total time" from websites, and labelled times in books, photos
  and pasted text ("Prep Time: 30 mins", "Cottura: 1 ora e 15 minuti", "Ruhezeit: über Nacht"). Where nothing is
  stated, the app estimates it from the steps. Oven, resting, rising, cooling, fridge, marinating and simmering
  count as waiting ("leave it to cool completely" ≈ 1 h, "until doubled" ≈ 1½ h). Kneading, stirring, frying and
  chopping count as work, plus a little per ingredient and step. Preheating doesn't count. Estimates are marked "≈".
  This works for existing recipes too, with nothing to migrate. Set your own numbers in the editor if you prefer.
  Filter by total time or by hands-on time, and sort by "least hands-on work".
- **Servings:** change the number of people and every quantity scales. In the Recipes view, **👥 People for all
  recipes** sets the number for every recipe at once (recipe pages, shopping list, "What should I cook?"); each recipe
  can still be changed on its own, and the original number stays visible.
- **Calories and protein (estimated, offline):** every recipe shows ≈ kcal and protein per person, plus the total for
  the people you're cooking for, with a per-ingredient breakdown. The app works it out from a built-in table of average
  values per 100 g (Italian, German and English ingredient names, piece weights like "2 uova", spoons, cans, "una noce
  di burro"…); no internet, no API. Ingredients without a quantity ("q.b.") are left out, and unrecognised ones are
  named so you know the estimate is partial. While editing a recipe the estimate updates as you type. Filter by
  ≤ 400/600/800 kcal or ≥ 15/25/35 g protein per person, and sort by fewest calories or most protein.
- **Shopping list:** add a recipe for N people and the ingredients get merged into one list.
  If the pantry already has something, only the missing amount is added. Show the list **by department**, **by
  recipe** or as a **plain list**, and drag ⠿ to put items, departments and recipes in your own order (works with a
  finger on the phone; arrow keys on a computer). The department order (also in Settings) is used by the pantry too,
  and the order syncs to all your devices.
- **From the shop to the pantry:** tick items as you shop, then **Put in pantry**: check quantities, add expiry dates,
  and scan products to link them (scanning the same product twice = two packs). Everything goes into the pantry in
  one go: existing items are topped up, new ones are created in the right department.
- **Departments:** the pantry and the shopping list are grouped by department (fruit & veg, bread, meat & fish,
  dairy & eggs, pasta & rice, pantry staples, condiments, sweets, drinks, frozen). Each department shows what's out or
  running low; change an item's department in its edit window.
- **Barcodes for things you already have:** scanning an unknown product offers to link it to a matching pantry item
  ("Latte intero UHT" → your "Latte"); each item can also link barcodes itself (several per item, e.g. two brands).
- **Pantry:** set a "remind me at" threshold per item. When stock drops to it, the item goes on the
  shopping list by itself. Ticking it off at the shop restocks the pantry, and "I cooked it" uses
  ingredients up.
- **Barcode scanning:** in the pantry, tap *Scan barcode* and point the camera at a package. The product
  name, brand and pack size come from [Open Food Facts](https://world.openfoodfacts.org), a free open database.
  Scanning something you already have adds a pack (or removes one when used up), and the ± buttons then
  move by whole packs. You can also type the number under the barcode. Scanning works offline: the name
  is looked up as soon as you're back online.
- **Expiry dates:** give pantry items an expiry date. Items about to expire are listed at the top
  of the pantry with a count on the tab. Every morning a notification lists what's expiring, even
  with the app closed. Choose how many days ahead in Settings (default 3), or per item.
- **Offline:** everything works without a connection. Changes are saved on the device and sync
  as soon as you're back online, and edits made on two devices get merged.

## Updating an existing setup

From v50 the zip holds one folder, `ricette/`, with `ricette-app/` and `ricette-data/` inside. Each is laid out
exactly like its repository: copy everything in `ricette-app/` to the top of the app repository, and everything in
`ricette-data/` to the top of the data repository, replacing files with the same name. From v51 the zip holds only
the files that changed in that version (a folder is left out when nothing in it changed). `ricette-data/` never contains
your `data/` files, so copying it can't overwrite your recipes. (`ricette-data/.github` is a hidden folder.) Files to
delete are listed in the version's entry below. (Older entries say "copy the contents of `app/`": earlier zips had
an extra `app/` folder.)

- **Your own server instead of GitHub (v62, Jan 2):** Ricette can keep its data on Everyday's server
  (`nannolo45/everyday-app`, `server/`) on your NAS. Until you turn it on in *Settings → Connection* (it was *GitHub
  connection*) nothing changes. The move copies everything from the repository, photos included, and doesn't touch it.
  To move, all on the same day:
  1. On the NAS, Everyday's server v141 or newer, reachable over https, with a key for Ricette:
     `docker exec everyday node /app/now/server/server.mjs user add ricette`.
  2. Sync every device with GitHub, let the import queue run empty, then stop the importer's container.
  3. On every device: *Settings → Connection → Your own server*, address and key, *Move my data here*.
  4. Put the server in the importer's `compose.yaml` and start it again (data repository: `nas/README.md`).
  5. In Everyday, *Settings → Advanced → Ricette*, connect it to the same server with Ricette's key.

  On Android, Everyday reads Ricette's data straight from the app on the phone, and only Everyday can
  (`SharedProvider.java` checks the app's signature). After the move the NAS's backup is your backup.
- **Step photos from GialloZafferano (v61, Dec 30):** a recipe imported from a link now brings the photos of each
  step, shown under that step (tap one to enlarge); before, only the dish photo came over. The loose numbers in the
  text ("noce moscata 1") were references to those photos and are taken out. Other sites work too when they give a
  photo with each step. Recipes already imported from GialloZafferano get their photos by themselves from the
  importer, a few at a time; a step you rewrote keeps your text. In the editor the photos move with their step.
  Data: `stepPhotos` on a recipe, one list of `images/steps/…` paths per step (data repository: `scripts/lib/step-photos.js`).
- **Android app, and a sturdier offline start (v60, Dec 8):** nothing to copy by hand; this went straight to the app
  repository. Ricette is now also a real Android app (APK) with the app's files inside it, so it always starts without
  internet; the browser version keeps working as before. Your data stays on the phone and goes to GitHub as soon as
  there's a connection: right away when it comes back, when you open the app, and every so often while you wait.
  To get it: add the two signing secrets once (see **Android app** below), then open the latest release on
  github.com/nannolo45/ricette-app/releases on the phone and install `ricette.apk`. In the new app, open Settings and
  enter user, repository and token once (it doesn't share storage with Firefox: sync there first). The app tells you
  when a newer APK is out. Also for the browser version: it asks the browser to keep its storage (Firefox may clear
  a site's offline copy and unsynced changes when space runs low, which looks like "it doesn't start offline"); a
  sync on a connection that carries nothing gives up after a minute instead of hanging; failed syncs retry with a
  growing pause instead of every 1.5 s; if the app can't start it says so with a Try again button. Nothing to delete.
- **Imports on the NAS, no more Actions minutes (v59, Dec 4, data repository only):** GitHub's free Actions minutes
  ran out and imports stopped. Now a container on the NAS (UGREEN DH4300 Plus) does what the import workflow did: it
  checks GitHub every minute, runs `scripts/import-recipes.mjs` when something is waiting, and saves the result, so
  links, photos (with the AI model, run by Ollama on the NAS), books, receipts and online searches use no Actions
  minutes. It also sends the expiry reminders every morning. Copy `ricette-data/` into the data repository in one
  commit (5 files: the new `nas/compose.yaml`, `nas/worker.mjs` and `nas/README.md`, and the changed
  `.github/workflows/import-recipes.yml` and `.github/workflows/expiry-reminders.yml`, in the hidden `.github`
  folder), then follow `nas/README.md` to set up the NAS (token, folder, Docker project). The two workflows no longer
  start by themselves (they can still be run by hand as a spare). The app stays v58.3. Nothing to delete.
- **Dried shiitake go with the dry goods (v58.3, Nov 26):** nothing to copy into ricette-app by hand; this went straight
  to the app repository. "Funghi shiitake secchi" was read as fresh shiitake and landed in Frutta e verdura; the food
  dictionary now knows dried shiitake as dried mushrooms. Items, pantry products and recipes already saved are fixed
  once, after the next sync. `js/foods.js` changed (md5 `3fea20ee3f51f787794b3363f1e21d41`): copy it to `scripts/lib/foods.js` in the data repo
  and to `js/foods.js` in Everyday.
- **The keyboard no longer hides the add sheet (v58.2, Nov 26):** nothing to copy by hand; this went straight to the
  app repository. On Android (Firefox) the keyboard covered "Aggiungi alla spesa" and the other bottom sheets, so the
  field you were typing in was half hidden. Sheets now sit right on top of the keyboard. Nothing to do in the data repo.
- **Servings change the amounts of recipes from a link (v58.1, Nov 20):** nothing to copy by hand; this went straight
  to the app repository. Many Italian sites write the amount after the name ("Biscotti secchi 200 g"): it stayed in the
  name, so changing the number of people changed nothing and the pantry didn't recognise the ingredient. Those lines
  are now read like "200 g Biscotti secchi", and recipes already saved are fixed after the next sync. Also: "Farina 00"
  in a photo is no longer read as zero flour. Nothing to do in the data repo.
- **The guide, with every picture (v58, Nov 18):** nothing to copy by hand; this went straight to the app
  repository. All guide pictures were retaken from the current app (phone and computer, IT / EN / DE), and six new ones
  were added: Language and appearance, People, + New shop in a product's sheet, Departments, When something runs out,
  and a receipt that has been read. Nothing to do in the data repo.
- **An AI model reads recipe photos (v57, Nov 9, data repository only):** copy `ricette-data/` into the data
  repository (5 files: `.github/workflows/import-recipes.yml`, `scripts/import-recipes.mjs`, the new
  `scripts/recipe-ai.mjs`, and v56's `scripts/ocr.mjs` and `scripts/lib/recipe-text.js` again in case they aren't up
  yet). The app stays v56. When a recipe photo is waiting, the import job starts a small open AI model (Qwen3 4B, run
  by Ollama on GitHub's machine: free, nothing leaves your private repository) that puts the text in order: amounts back
  with their ingredient, obvious misreadings fixed (*Raucherschinken* → *Räucherschinken*), steps split where they
  belong, a title when the page has one. The model only points at lines the text reader found and every ingredient it
  writes must be in the text, so it can't make a recipe up; if it is missing, slow (over 8 minutes) or its answer looks
  worse than the rules', the rules read the recipe as before. The first photo downloads the model (about 2.5 GB, kept
  between runs); each photo takes a few minutes longer than before, out of the 2,000 free minutes a month. To try
  another model, change `RECIPE_AI_MODEL` at the top of the workflow.
- **Better recipes from photos (v56, Nov 9):** copy `ricette-app/` into the app repository (4 files: `README.md`,
  `sw.js`, `js/app.js`, `js/recipe-text.js`) and `ricette-data/` into the data repository (2 files: `scripts/ocr.mjs`,
  `scripts/lib/recipe-text.js`). Nothing to delete, no new data fields. Ingredient lists with the amount after the name
  (*Mozzarella … 150 g*, *Ei … 1*, common in German books and tables) are now read as ingredients; the amounts printed
  in their own column stay on their row. More headings are known (*Dafür brauchst du*, *Das brauchst du*, *So geht's*,
  *Ti serve*, *What you need*) and are found even when the photo misreads them (*Pi So geht ER*). With several photos,
  an ingredients photo and a method photo are put in the right order whatever order they were taken in. Step numbers
  read wrong (*@.* for *4.*) still start a new step; specks under the method are dropped. Pages in two columns that
  Tesseract keeps apart are no longer interleaved line by line. Dark pages with light text (chalkboard style) are also
  read inverted, keeping the better reading, when ImageMagick is on the runner: to be sure it is, add `imagemagick`
  to the line of `.github/workflows/import-recipes.yml` that installs `tesseract-ocr` (optional). Pasted text (*Or paste
  the text*) gets the same improvements.
- **New shops from a product (v55.1, Nov 3):** this zip goes straight from v54.2 (it includes v55). In the product
  sheet, *+ Nuovo negozio* opens a small panel: the name, and optionally the address (its Maps link is made for you),
  hours (*Lun–Sab 8–20*, *Mattina 7–13*, or day by day later) and how long you usually spend. A name typed and then
  *Salva* on the product used to be lost; now the shop is saved. A name that already exists picks that shop. Settings →
  Spesa e negozi → Negozi marks shops with only a name *da completare*. No new data fields.
- **When something runs out (v55, Nov 3):** copy `ricette-app/` into the app repository (changed files only, guide
  pictures included: upload `guide/it`, `guide/en` and `guide/de` one commit each if a commit would pass 100 files).
  Nothing for the data repository, nothing to delete. When a staple goes to *Poca* / *Finita*, or a product reaches 0
  (no threshold needed) or its threshold, a message asks: *🛒 Aggiungi 1 l* (amount changeable) or *No, grazie*. Things
  that ran out elsewhere show in a card at the top of Dispensa; rows on the list show *🛒 in lista*. Settings → Dispensa
  e promemoria → *Quando qualcosa finisce*: Chiedimi (default), Aggiungi da solo (the old behaviour, with Annulla),
  Non fare niente. Shared pref `lowAction`, `lowSkip` on pantry products, `qtyChosen` on automatic list items.
  Shared with Everyday: new `js/kitchen.js` (handoff https://claude.ai/artifact/2kQ9puH6nvzrcEKeNw6LSE).
- **App icon on Firefox, and v54.1's update (v54.2, Nov 2):** copy `ricette-app/` into the app repository (8 files) and
  delete the old icons `icons/icon.svg`, `icons/icon-192.png`, `icons/icon-512.png`, `icons/apple-touch-icon.png`
  (and `icons/icon-maskable-512.png` if it is there). The manifest and maskable icon of v53.1 had never reached the
  site, and v54.1's offline copy asked for that missing icon, so the update could not install. The icons now have new
  names and are PNG only: Firefox on Android picked the SVG, which Android cannot draw, and kept old icons by their
  address. A missing icon can no longer block an update. After uploading, open the app once so it updates, remove the
  old home-screen shortcut and add it again from Firefox's menu.
- **Red badge for expired food (v54.1, Nov 2):** copy `ricette-app/` into the app repository (4 files). The number on
  the Dispensa tab turns red as soon as something has already expired, and stays in the accent colour while things
  are only about to expire; holding the pointer over the tab says which.
- **Places as tabs, Reparti and Bambino (v54, Nov 2):** copy `ricette-app/` into the app repository (only changed
  files, guide pictures included: upload `guide/it`, `guide/en` and `guide/de` one commit each) and
  `ricette-data/scripts/lib/foods.js` into the data repository. The Dispensa's places are now tabs, three to a row
  with name and count on one line (like Everyday's Viste); the last tile, *✎ Posti*, hides, orders and renames them,
  and shows which departments end up in each. Settings has a new *Reparti* page: the department order (moved from
  *Spesa e negozi*) and, for each department, the place its products go to. A fifth place and a new department,
  *Bambino*, for nappies, creams, formula, baby food, bottles and the like (about 15 new dictionary entries in three
  languages). Pantry groups now use the full department list, so cleaning, personal care and baby things get their own
  group instead of *Altro*. Places, names and the department-to-place links are shared (`places`, `deptPlaces` in
  `prefs.json`). Shared with Everyday (v64 is ready): new `js/depts.js` and `js/foods.js`.
- **App icon fix (v53.1, Nov 2):** copy `ricette-app/` into the app repository (5 files). The installed app showed a blank
  icon: the install now gets its own full-square icon for Android's shaped icons (`icons/icon-maskable-512.png`), and
  the SVG is no longer offered for installing (it stays as the browser tab icon). After uploading, remove the app from
  the phone and install it again from Chrome.
- **Casa e pulizia (v53, Nov 2):** copy `ricette-app/` into the app repository (only changed files). The Dispensa has a
  fourth place next to Credenza, Frigo and Freezer: *Casa e pulizia*, for cleaning products, paper and personal care.
  Products without a chosen place go there by themselves when their department is household or personal care; a place
  you picked stays. Agreed with Everyday (the optional `place` field may now be `home`); from Everyday v63, cleaning and
  care items put away in Everyday also land in the pantry, under Casa e pulizia.
- **Everyday's v62 handover, and one colour everywhere (v52, Nov 2):** copy `ricette-app/` into the app repository
  (only changed files; nothing to delete; nothing for the data repo). The new palette shared by Everyday, Ricette and
  Palestra ("Pulito": cool grey page and white cards in light, the same dark as Everyday), with melanzana as Ricette's
  colour. Light or dark is now a class on the page, kept per device under `ricette-theme` (the guide reads it too); the
  colour under `ricette-accent`; a choice made in v51 carries over. Settings are lists all the way down: *Spesa e
  negozi*, *Dispensa e promemoria* and *Ricette* open a list of rows, each a page about one thing; *Lingua* and
  *Aspetto* are one page, *Lingua e aspetto*. The guide's top bar has two dropdowns (*Mostra la guida per*, *Lingua*)
  and its phone pictures are WebP. Fixed: the Dispensa tab's number and the Filtri count use the colour; the phone's
  status bar matches the top bar instead of the old orange (Android refreshes an installed app's colour on its own
  within about a day); the app icon is melanzana; shop open/closed colours follow the theme.
- **Melanzana, and a choice of theme and colour (v51, Nov 2):** the zip now holds only the files that changed; copy
  `ricette-app/` into the app repository (nothing for the data repo, nothing to delete). The app's colour is now
  *melanzana* (aubergine) instead of terracotta. New page Settings → *Aspetto*: theme *Automatico* (follows the phone or
  computer, as before), *Chiaro* or *Scuro*, and the colour (melanzana, petrolio, terracotta, fiordaliso). Both are per
  device, like the language, and are applied before the page appears, so there is no flash of the wrong colours. The
  guide pages follow the same choice; their pictures are retaken in the new colour. Nothing changes for Everyday.
- **Credenza / Frigo / Freezer, one product sheet, recipes from photos step by step (v50, Nov 2):** copy `ricette-app/`
  and `ricette-data/` into their repositories (the importer in `scripts/` now reads photos by role). Delete `img/` and
  `js/guide.js` from ricette-app if they are still there. Agreed with Everyday (its v60): pantry products may carry
  `place` and `shops`; nothing else changes for Everyday.
  - **Dispensa in places:** *Tutto · Credenza · Frigo · Freezer* at the top, with counts. Products without a place
    show a guess from their aisle (dairy, meat and fish → fridge, frozen → freezer, the rest → cupboard), never
    stored until you pick one. The **+** puts things where you're looking, or *Da solo* each in its place; *Metti in
    dispensa* has a place per row.
  - **One sheet for a product** wherever you open it (list, cart, pantry): tabs *In lista · Nel carrello · In casa*,
    the part for that place, then department, shops and note shared by every copy. *Aggiungi alla lista* and
    *Mettilo in dispensa* from the sheet. Pantry products now have shops: they come back with the product when it
    runs low; a new product put away takes the item's shops.
  - **Recipe from photos, step by step:** ingredients, method (skipped when they share a page), the dish (optional,
    becomes the cover, never read), then a review. Older importers still work: they read the text pages only.
  - The guide (all three languages) is updated, with new pictures.
- **New user guide, shared gear, steadier pantry (v49, Nov 2):** copy the contents of `app/` to the top of
  ricette-app, and the new folder `docs/` next to it (the guide's sources). Delete the old `img/` folder and
  `js/guide.js` from the repository: they are no longer used. Nothing changes in the data repo or for Everyday.
  - **The guide is now a page of its own**, written like Everyday's: *Settings → Guide* opens it in the same tab, in
    the app's language (Italian, English or German), with a table of contents, *📱 Phone / 💻 Computer* at the top
    (remembered, shared with Everyday's and Palestra's guides), pictures that enlarge on a click, and *← Back to the
    app*. It works offline too. Sources: `docs/guide/<lang>.md`; `docs/guide/screenshots.mjs` retakes every picture
    from sample data, `docs/guide/build.py` builds `guide-<lang>.html` (see the comments at the top of both).
  - **The settings gear** is the one all three apps now share: an outlined cog in a rounded square, filled while you're
    in Settings, with the word *Settings* next to it on a wide screen.
  - **Dispensa:** tapping *Poca* or *Finita* no longer makes the product jump up the list under your finger; the order
    catches up when you come back to the tab.
- **Phone or computer in the guide (v48.3, Nov 2):** copy the contents of `app/` to the top of ricette-app, including
  `img/guide/` (27 new pictures; the v48.2 ones keep their names). The guide has a *Telefono / Computer* switch at the top
  that stays in view while you scroll: every section with pictures now has a phone set and a computer set. It starts on
  the device you're using; switching keeps you at the same section.
- **Pictures in the guide (v48.2, Nov 2):** copy the contents of `app/` to the top of ricette-app, including the new
  folder `img/guide/`. Settings → Guide now shows screenshots in your language: the three tabs on a computer under
  *The three tabs*, and phone screens under finding and filtering, adding recipes, shopping and the pantry. Tap one
  to see it full size. They load only when you open the guide (about 220 KB per language).
- **Desktop add panel fix (v48.1, Nov 2):** copy the contents of `app/` to the top of ricette-app. On a wide screen the
  *Add a recipe* panel in the right column no longer spills over its card: the four tabs sit on one row and *Save in*
  stays on one line.
- **One bar, one "+", wide screens (v48, Nov 2):** copy the contents of `app/` to the top of ricette-app. Nothing
  changes in the data repo or in the files shared with Everyday.
  - *Spesa* and *Dispensa* work like *Ricette*: search with *Filtri* next to it. The panel opens under the search,
    with the view at the top (*Raggruppa per* reparti, ricette, negozi… or *In fila*), then the quick filters with
    their counts (shops and *in esaurimento* on Spesa; in scadenza, scaduti, in esaurimento, finiti on Dispensa,
    which can now be combined). Closed, only what's in use stays under the search. Replaces the view button inside
    the search bar, its sheet, and the pantry's two summary chips. *Ricette con quello che hai* moved into the
    pantry's panel.
  - The same **+** at the bottom right on all three tabs. On Spesa and Dispensa it opens a sheet with one field:
    several things at once separated by commas, Enter adds and keeps it open, what was just added shows as chips
    (tap one to open it; "già in lista" when it merged). Dispensa understands «scade 20/11» and has a *Scansiona*
    tab, so the scan icon left the title. The add rows at the top are gone. On Ricette the sheet has tabs *Link*,
    *Foto*, *Libro*, *Da zero*; a new recipe's form has *Va in* Preferite / Da provare.
  - Screens 1100 px and wider use three columns: the filter panel stays open on the left, the content takes the
    middle (the list and the pantry flow into columns), and the right column holds adding, the cart with *Metti in
    dispensa*, or a preview of the recipe you clicked (*Apri la ricetta* opens it).
- **Filter panel (v47, Nov 2):** copy the contents of `app/` to the top of ricette-app. *Filtri* next to the search now
  opens a panel right under it, as in Everyday, instead of a sheet: order (with *Al contrario*) and list/grid at the
  top, then Con la dispensa, ≤ 15 / 30 / 60 min and your pinned tags, then Portata, Alimentazione, Origine, Altri tag
  and *Lavoro, calorie, fonte*, which open in place one at a time. Chips wrap onto new lines; nothing scrolls sideways.
  Closed, only the filters in use stay visible under the search, each with ✕, plus the current order. Replaces
  v46's sideways chip row, the separate order sheet and the list/grid icon by the search.
- **Quicker filters (v46, Nov 1):** copy the contents of `app/` to the top of ricette-app. *Vista e filtri* is split
  up: under the search, a row of switches you can scroll sideways (⇅ order, Con la dispensa, ≤ 30 min, your pinned
  tags, and any other filter in use with ✕); the order has its own short list with *Al contrario* instead of pairs
  like A–Z / Z–A; next to the search an icon switches list/grid; *Filtri* opens only filters, with the rarely used
  ones (other tags, work/calories/protein, source, archived) folded and Origine showing the four most used. People
  for all recipes is now only in Settings → Ricette (a 👥 chip shows when it's set).
- **Green C'è (v45.1, Nov 1):** copy the contents of `app/` again: a staple that's at home now shows *C'è* in green (Poca amber, Finita red, as before).
- **Everyday's trips on the list (v45, Nov 1):** copy the contents of `app/` to the top of ricette-app (nothing in
  the data repo beyond v44's files). When Everyday has planned grocery trips (*Pianifica la spesa*, Everyday v46),
  each item on Ricette's list says which trip it's on ("🛒 domani 10:00 · Esselunga"), a *Prossimo giro* card at the
  top shows only the next trip's items when tapped, and in the Shops view each shop shows its next trip. Everyday
  writes the trips (pref `trips`); Ricette only reads them. Meals planned in Everyday now also count as cooked on the
  recipe (Everyday adds to the same counter as *L'ho cucinata*).
- **Receipts (v44, Nov 1):** copy the contents of `app/` to the top of ricette-app, **and** in the data repo copy
  `scripts/import-recipes.mjs`, `scripts/ocr.mjs`, the new `scripts/lib/receipt.js` and
  `.github/workflows/import-recipes.yml` (a hidden folder: it now installs text recognition for receipts too). In the
  Pantry, ⋯ → *Leggi uno scontrino*: photograph a receipt (a long one in several photos). The GitHub job reads it
  (free, Tesseract, in your private repo) and deletes the photo; a minute or two later the Pantry shows *Scontrino
  letto: N prodotti*. *Metti in dispensa* opens the same screen as after shopping, with the products, their pack sizes
  and the receipt line under each: fix names, untick what doesn't belong, add expiry dates, confirm. Anything that was
  on the shopping list comes off it. Italian and German receipts work best. Also fixed: on the Metti in dispensa
  screen, tapping the button straight after editing a name no longer gets lost.
- **Empty screens (v43, Nov 1):** copy the contents of `app/` to the top of ricette-app (nothing in the data repo).
  Every screen with nothing in it now says why and offers one next step: a new collection welcomes you with *Aggiungi
  una ricetta* and *Collega GitHub*; empty Preferite / Da provare, an empty folder, a search or filters with no results
  (clear them in one tap), an empty list (*Tutto preso*, add from a recipe) and Ingredienti e cibi with nothing to fix.
  An empty pantry asks *Cosa hai sempre in casa?*: tick a few common staples and add them in one go as C'è / Poca /
  Finita products.
- **Recipe editor (v42, Nov 1):** copy the contents of `app/` to the top of ricette-app as usual (nothing changes in
  the data repo). Modifica is now one page of cards: Annulla / Salva at the top, photos as a strip, then Persone,
  Tempo, Cartella and Fonte as rows that open in place. Ingredients are rows under their group headings: tap one to
  change quantity, unit, detail, group or food; drag the handle to reorder; *+ Ingrediente*, *+ Gruppo*, and ⋯ on a
  heading to rename, move or remove a group. *Scrivi come testo* edits or pastes the whole list as text (groups as
  "Name:" lines) with a live count of what needs checking. Steps are numbered cards (move up, split, delete, drag).
  Tags are chips: green ones are automatic (tap to hide), yours have ×. Leaving with unsaved changes asks first.
  Fixing a wrong food is now one thing everywhere: **Correggi** (it was *Non è questo*) teaches the dictionary that
  this name is that food, so it applies to every recipe, the list and the pantry; nothing is pinned to a single item
  any more (older pins still count). "None of these" is gone: pick the right food or make a new one.
- **Ingredient groups (v41, Nov 1):** replace the `app/` folder (ricette-app) **and** in the data repo copy
  `scripts/import-recipes.mjs` and `scripts/lib/recipe-text.js`. Recipes can split their ingredients into groups
  ("Per la frolla", "Per il ripieno"): in the editor, a line ending with ":" starts a group; the recipe page shows a
  heading for each. Pasted text, photos, books and recipe sites that have such sub-headings keep them. Older recipes
  that had "(per la crema)" at the end of several lines get proper groups after the next syncs, and recipes stored as
  plain text lines are tidied into their parsed form.
- **Which food is it: stored and correctable (v40, Nov 1):** replace the `app/` and `tools/` folders (ricette-app;
  `app/js/lang-food.js` is gone, delete it if your upload tool doesn't), **and** in the data repo copy
  `scripts/import-recipes.mjs` and `scripts/lib/foods.js` (and delete `scripts/lib/lang-food.js`, no longer used).
  List items, pantry products and recipe ingredients now remember which food they are (filled in for existing data a
  batch at a time after each sync). If Ricette gets one wrong, tap **Correggi** (before v42: *Non è questo*) in the item's or product's panel
  and pick the right food, say it's none, or make a new one: the name is then recognised that way everywhere, in
  Everyday too (new file `data/foods.json`). **Settings → Ingredienti e cibi** lists the names nothing recognises, your
  own foods and the names you've added. Once, departments saved on list items by older versions are cleared where the
  dictionary now knows better; departments you picked yourself stay.
- **One food dictionary (v39, Nov 1):** replace the `app/` folder (ricette-app; new files `app/js/foods.js` and
  `app/js/kitchen.js`; `lang-food.js`, `categories.js`, `depts.js`, `recipe-tools.js`, `nutrition.js` changed) **and**
  copy `ricette-data/scripts/lib/` into the data repo (new `foods.js`, changed `lang-food.js`: the importer translates
  titles with them). Every "is this the same food?" and "which aisle?" now goes through one dictionary of about 490
  foods, household and personal-care items included, in it/de/en. What you'll notice: departments no longer depend on
  the language you type in (*Blumenkohl* goes to Frutta e verdura like *cavolfiore*); *uova* and *uovo* are the same
  for the recipe page, "Aggiungi alla spesa" and "L'ho cucinata"; *latte di cocco* no longer merges into *latte* on the
  list. New list items no longer store a department; it's worked out when shown, unless you pick one.
  The dictionary's sources are in `tools/foods/` (new folder in ricette-app; see its README). They aren't part of the website.
- **Pantry staples: C'è / Poca / Finita (v38, Nov 1):** replace the `app/` folder (ricette-app; `app/js/shoplist-ui.js`
  and `app/css/shoplist.css` changed, so Everyday gets them again). Nothing to do in the data repo. The pantry has the
  list's layout: scan and ⋯ in the title, the view button in the search bar (views + all four filters), two summary
  chips (in scadenza, in esaurimento) and *Cosa posso cucinare?*. Products can be counted as **C'è / Poca / Finita**
  instead of a quantity (new optional fields `track: 'level'`, `level`): Poca/Finita put them on the list with no
  quantity, cooking leaves them alone, putting them away sets them back to C'è. The app suggests it once for products
  with no expiry and no threshold (⋯ → Scorte or Settings → Dispensa to change it later). The product panel now looks
  like the list's item panel. In the shared item panel, Enter in a field saves instead of deleting.
- **Settings in pages, a short guide in the app (v37, Nov 1):** replace the `app/` folder (ricette-app; new file
  `app/js/guide.js`). Nothing to do in the data repo. Settings (the gear) opens on an index with the sync status and
  seven pages: Collegamento GitHub, Spesa e negozi, Dispensa e promemoria, Ricette (people, tags, origin, photos, web
  ideas), Lingua, Backup, Guida. Tag groups fold away. The pantry with staples (planned as "v36") ships next as v38, once Everyday v37 is out.
- **New shopping list, shared with Everyday (v35, Nov 1):** replace the `app/` folder (ricette-app; new files
  `app/js/shoplist-ui.js` and `app/css/shoplist.css`; `app/js/shoplist.js` and `app/js/recipe-tools.js` changed).
  Nothing to do in the data repo. The list is built from the same pieces Everyday will use: rows without × or drag
  handles (⠿ only in *Mio ordine* or after ⋯ → *Riordina*), a search bar with the view button, a "Vista e filtri" panel
  (views + filters: one shop, running low), an item panel with − / + and shop chips, a cart bar at the bottom
  (*Nel carrello · 3* opens the cart, *Metti in dispensa*), and ⋯ for Condividi, Seleziona, Riordina, Svuota carrello.
  The folder `per-everyday/` in the zip holds the shared files for Everyday's repository (see the handoff).
- **Recipe page for cooking, "Con la dispensa" (v34, Oct 31):** replace the `app/` folder (ricette-app; new files
  `app/js/ui/format.js` and `app/js/views/recipe.js`). Nothing to do in the data repo. The recipe page is now for
  reading and cooking: ☆ star for favourites, each ingredient says *in casa* / *manca* / *ne hai 2* / *sempre*, people
  next to the ingredients, calories on one line, and a bar at the bottom with **🛒 N alla spesa**, **L'ho cucinata** and
  **⋯** (Modifica, Sposta, Condividi, Elimina). Tags are edited in Modifica. "Cosa cucino?" became the **Con la
  dispensa** switch in View and filters (Ho quasi tutto / Scade prima, ideas from the web below); *Cosa posso
  cucinare?* on the Pantry tab turns it on.
- **Recipe stages and the new Recipes tab (v33, Oct 31):** replace the `app/` folder (ricette-app; new file
  `app/js/recipe-stage.js`) **and** `scripts/import-recipes.mjs` and `scripts/book.mjs` in the data repo (new
  imports are marked "to try"). Every recipe now has a stage: **Preferita**, **Provata**, **Da provare** or
  **Archiviata**. After the first sync, recipes from before get one automatically, once for all devices: from a book
  → Da provare, cooked at least once → Preferita, everything else → Provata. Recipes opens on Preferite · Da provare ·
  Tutte; one search bar (typing finds a recipe anywhere) with a "View and filters" panel (order, list or grid, people
  for all recipes, tags, time, nutrition, pantry, archived). The Import tab became the **+** button; what's being
  imported shows at the top of Da provare. Three tabs at the bottom; Settings is the gear at the top. Cooking a recipe
  that was "to try" asks *Com'era?*.
- **Faster sync, Undo, data sizes (v32, Oct 31):** replace the `app/` folder (ricette-app; new files
  `app/js/shell.js` and `app/js/ui/dialogs.js`). Nothing to do in the data repo. A sync now checks which data files
  changed (one folder listing) and downloads only those. Deleting a recipe, folder, list item or pantry product
  happens at once with **Annulla** (Undo) in the message at the bottom; the remaining questions use the app's own
  box instead of the browser's. Settings → GitHub shows how big each data file is.
- **Switching repositories safely, "Empty this device" (Oct 31):** replace the `app/` folder (ricette-app). Nothing
  to do in the data repo.
- **Pantry laid out like the shopping list (Oct 30, evening):** replace the `app/` folder (ricette-app). Nothing to
  do in the data repo.
- **Dishwasher things are household (Oct 30, evening):** replace the `app/` folder (ricette-app). The same
  `depts.js` goes into Everyday (`app/js/depts.js`), so both apps keep deciding alike.
- **Shopping list like Everyday's (Oct 30, evening):** replace the `app/` folder (ricette-app; new files
  `app/js/shoplist.js` and `app/js/depts.js`, both Everyday's, copied unchanged). Nothing to do in the data repo.
- **Item dialog like Everyday's, new "Household & cleaning" department (Oct 30):** replace the `app/` folder
  (ricette-app). Nothing to do in the data repo.
- **Tap an item's name to edit it; "Ricette" at the top goes home (Oct 30):** replace the `app/` folder (ricette-app).
  Nothing to do in the data repo.
- **Shops for several items at once (Oct 30):** replace the `app/` folder (ricette-app). Nothing to do in the data repo.
- **Shops (Oct 30):** replace the `app/` folder (new files `app/js/shops.js`, Everyday's file copied unchanged, and
  `app/js/shop-status.js`). Nothing to do in the data repo: `data/shops.json` is created when you add the first shop.

- **Cleaner book imports, nutrition from the book (Oct 30, evening):** replace the `app/` folder (new file
  `app/js/book-fix.js`). In the repository with your data, replace `scripts/book.mjs`, `scripts/import-recipes.mjs`,
  `scripts/lib/recipe-text.js` and `scripts/lib/times.js` (one commit). Books imported before: open the book's folder
  and tap **Sistema** on the 🧹 banner.

- **Faster scanned books, progress, no more endless imports (Oct 30):** replace the `app/` folder. In the repository with
  your data, replace `scripts/import-recipes.mjs`, `scripts/book.mjs` and `.github/workflows/import-recipes.yml` —
  **all three in one commit**. If a book has been "reading" for hours, its run was most likely stopped by the time
  limit: after updating, start it again with *Actions → Import recipes → Run workflow*.

- **Taps lost during a sync (Oct 29):** replace the `app/` folder. Nothing to do in the data repo.

- **Origin tags (Oct 29, after midnight):** replace the `app/` folder (new file `app/js/geo.js`). In the repository with
  your data, replace `scripts/import-recipes.mjs` and `scripts/online-search.mjs`, so recipes imported from now on
  keep the cuisine the website states. Existing recipes get their origin tags straight away.

- **Times and book fixes (Oct 29, late night):** replace the `app/` folder (new file `app/js/times.js`). In the
  repository with your data, replace `scripts/import-recipes.mjs`, `scripts/book.mjs` and
  `scripts/lib/recipe-text.js`, and add `scripts/lib/times.js`. Books imported before keep their recipes: times printed in
  the book that the old import left in the recipe's notes are read from there, otherwise they're estimated from the
  steps.
- **Photos from the web, ideas from the web (Oct 29, night):** replace the `app/` folder (new files `app/js/online.js`
  and `app/js/lang-food.js`). In the repository with your data, replace `scripts/import-recipes.mjs` and
  `scripts/lib/dish-image.js`, and add `scripts/online-search.mjs` and `scripts/lib/lang-food.js`. Then add your free
  Pixabay key in Settings → Online.
- **Whole books + scroll fix (Oct 29, evening):** replace the `app/` folder. In the repository with your data, also
  replace `scripts/import-recipes.mjs`, `scripts/lib/recipe-text.js` and `.github/workflows/import-recipes.yml`, and add
  `scripts/book.mjs`.
- **Calories, protein, people for all recipes (Oct 29, afternoon):** replace the `app/` folder (new file
  `app/js/nutrition.js`). Nothing to do in the data repo.
- **Import tab, list views and drag and drop, pinned tags, folder deletion (Oct 29):** replace the `app/` folder
  (it has a new file, `app/js/sortable.js`). Nothing to do in the data repo: `data/prefs.json` is created on first use.
- **Course tags and tag settings (Oct 30, evening):** replace the `app/` folder. Nothing to do in the data repo:
  `data/tags.json` is created the first time you change a tag in Settings.
- **Locked connection settings (Oct 30, later):** replace the `app/` folder. Once connected, Settings shows the repository
  and a masked token; use *Change connection* to edit it (an empty token field keeps the current token) or *Disconnect*.
- **Put in pantry, departments, barcode linking (Oct 30):** replace the `app/` folder (and `scripts/lib/parse.js`,
  if you keep the data in a separate repo). Tap **Update** when the bar appears.
- **Tags, filters, sorting, folder covers, "What should I cook?" (Oct 29, late night):** replace the `app/` folder.
  That's all. Tap **Update** when the bar appears.
- **Recipes from photos, free version (Oct 29, night):** replace the `app/` folder. In the repository with your data:
  replace `scripts/import-recipes.mjs` and `.github/workflows/import-recipes.yml`, add `scripts/ocr.mjs` and the
  `scripts/lib/` folder, and delete `scripts/photo-recipes.mjs` if you had added it (and the `ANTHROPIC_API_KEY`
  secret, if you created one). Tap **Update** when the bar appears.
- **Update bar (Oct 29, evening):** replace the `app/` folder. On each phone or computer, fully close and reopen
  the app twice (one time only). From then on, new versions show a "New version available → Update" bar.
- **Barcode scanning (Oct 29):** replace the `app/` folder. That's all.
- **Folders + expiry reminders (Oct 29):** replace the `app/` folder, and add `scripts/expiry-reminders.mjs` and
  `.github/workflows/expiry-reminders.yml` to the repository that holds your data (the same one if you have only one).

Your recipes, pantry and settings stay as they are.

## What's in the repository

| Path | What it is |
|---|---|
| `app/` | the app. **Only this folder** is published as the website. |
| `data/` | your recipes, pantry, shopping list and import queue (JSON) |
| `images/` | recipe photos (created automatically) |
| `scripts/import-recipes.mjs` | reads recipe pages for pasted links |
| `scripts/ocr.mjs` | reads photographed pages with Tesseract (columns, line sizes, paragraphs) |
| `scripts/recipe-ai.mjs` | puts the text of recipe photos in order with a small open AI model (Ollama, on the NAS) |
| `scripts/lib/` | copies of the app's recipe reading code (`recipe-text.js`, `parse.js`, `dish-image.js`) |
| `nas/` | the importer for the NAS (v59): `compose.yaml` for UGREEN Docker, `worker.mjs`, setup in `nas/README.md` |
| `.github/workflows/import-recipes.yml` | the importer on GitHub, now only started by hand (a spare for when the NAS is off) |
| `push/` | notification keys and the devices that turned reminders on (created automatically) |
| `scripts/expiry-reminders.mjs` | builds the daily expiry notifications |
| `.github/workflows/expiry-reminders.yml` | runs it on GitHub, by hand only (the NAS sends the reminders every morning) |
| `.github/workflows/publish-app.yml` | publishes `app/` to GitHub Pages when the app changes |
| `tests/` | automated tests (not needed to use the app) |

The app reads and writes `data/` and `images/` through GitHub's API, using a token stored only on each device.
When you paste a link, it goes into `data/import-queue.json`. The importer then fetches the page, reads
the recipe data most recipe sites embed, saves the recipe and a copy of its photo, and about a minute
later it shows up in the app.

With your own server (v62) the same records and pictures live there instead, and the importer reads and writes the
server (`nas/server.mjs`). In the app: `js/server.js` talks to it, `js/connection.js` does the move, `js/store.js` keeps
the edits that still have to go up, `js/merge.js` joins two edits of the same thing (the same file as Everyday's: change
both), and `js/neighbours.js` shares the data with Everyday on the phone. `tools/test/server-sync.mjs` tests it all
against the real server: `EVERYDAY=/path/to/everyday-app node tools/test/server-sync.mjs all`.

## Public or private?

On a free GitHub account, the website can only be published from a **public** repository.

- **Public repo (free):** the website shows only the app, but anyone who finds
  `github.com/<you>/ricette` can browse your recipes, pantry and photos.
- **Private repo + GitHub Pro (about $4/month):** your data stays private. The website (the app
  itself, without data) is still reachable by anyone with the address, which is harmless:
  without your token it shows an empty app.

Everything else is identical, and you can switch the visibility later in the repo settings.

## Setup (about 10 minutes, once)

1. **Create the repo:** on GitHub, create a new repository named `ricette` (public or private, see above),
   and upload **everything** in this folder.
   *Tip:* on a Mac, Finder hides the `.github` folder and it often gets skipped. Check that
   `.github/workflows/` shows up in the repo. If it doesn't, create the two files with
   "Add file → Create new file" (e.g. name `.github/workflows/import-recipes.yml`) and paste in their contents.
2. **Turn on the website:** go to **Settings → Pages → Build and deployment → Source: GitHub Actions**.
   Then go to **Actions → Publish app → Run workflow**. After a minute the app is live at
   `https://<your-username>.github.io/ricette/`.
3. **Create a token:** go to GitHub **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   - Repository access: *Only select repositories* → `ricette`
   - Permissions → Repository → **Contents: Read and write**
   - Expiration: whatever you're comfortable with. When it expires, make a new one and paste it in again.
4. **On each device:** open the app → **Impostazioni / Einstellungen / Settings**. User and repository
   are already filled in, so just paste the token → **Salva e verifica**.
5. **Install it like an app:**
   - iPhone/iPad (Safari): Share → *Add to Home Screen*
   - Android (Chrome): ⋮ → *Install app*. You can then share a recipe page from the browser straight into the app.
   - Desktop (Chrome/Edge): the install icon in the address bar

## Android app

The same app, packaged as an APK with [Capacitor](https://capacitorjs.com): the web files above are copied into the
APK (the list is the service worker's `SHELL` in `sw.js`, plus `guide/`), so it starts offline every time and keeps
its data like any Android app. It can scan barcodes (camera), take photos, and receive links from *Share → Ricette*.
Expiry notifications are the browser version's for now.

- **Builds:** `.github/workflows/apk.yml` builds it whenever the app changes on `main` and publishes it as a release
  named after the version (`v60`, …) with the file `ricette.apk`. The repository is public, so this costs no Actions
  minutes. The app checks the latest release (at most every 6 hours) and shows "New version available"; the button
  downloads the APK, and installing it over the old one keeps the data.
- **Signing key (once):** add the repository secrets `RICETTE_KEYSTORE_BASE64` and `RICETTE_KEYSTORE_PASSWORD`
  (Settings → Secrets and variables → Actions). Every APK must be signed with the same key, or Android won't install
  it as an update. Without the secrets the workflow only makes a debug APK, kept for a week under the run's Artifacts.
- **On a computer** (Node 24, JDK 21, Android SDK): `tools/apk/build.sh`, with `RICETTE_KEYSTORE` and
  `RICETTE_KEYSTORE_PASSWORD` set for a signed APK.
- **What's where:** `package.json`, `capacitor.config.json`, `android/` (the Android project; the share intent is in
  `MainActivity.java`, what Everyday may read in `SharedProvider.java`, permissions in `AndroidManifest.xml`), `tools/apk/` (build scripts). `www/` and
  `node_modules/` are made by the build and not kept in git.

## Recipes from photos: what to expect

- Nothing to set up and nothing to pay: no API keys. Photos are read by the *Import recipe links* job on GitHub,
  usually within 1–2 minutes (the first photo of a run takes a bit longer while the text reader is installed).
- **Printed books and typed notes** work well: in tests with tilted, unevenly lit phone photos of cookbook pages
  (Italian, German, English, one and two columns) titles, servings, ingredients and steps were all read correctly.
  Shoot the page straight, filling the frame, in good light. Ingredient tables with the amount after the name
  (*Mozzarella … 150 g*) are read too. If the ingredients and the method are on different pages, add both photos to
  the same recipe: the order doesn't matter.
- **Handwriting** is not something Tesseract can read reliably. Use your phone instead: on iPhone open the photo,
  press and hold on the text → *Select All* → *Copy* (Android: Google Lens → *Text* → *Copy*), then in the app
  *Recipe from a photo* → *Or paste the text*. Pasted text is read on the device and opens in the edit form.
- Recipes read from photos are marked *please check* until you open and save them once; the original page is shown
  above the form so you can compare.
- The dish photo comes from the Wikipedia article about the dish (only if one clearly matches, e.g. "Tiramisù
  classico" → *Tiramisù*). If none fits, add your own photo.
- Privacy: the photos only go to your own GitHub repository; just the dish name is sent to Wikipedia.

## Expiry notifications

1. Open the app → Settings → **Turn on notifications**, on every device where you want them.
   - **iPhone/iPad:** this only works in the installed app (Safari → Share → *Add to Home Screen*, iOS 16.4 or later),
     not in a normal Safari tab.
2. That's it. Every morning at about 7:00 (Italy/Germany) the *Expiry reminders* job checks the pantry and
   notifies each device in its own language. To change the time, edit the `cron` line in
   `.github/workflows/expiry-reminders.yml` (it's in UTC). To try it right away: **Actions → Expiry reminders → Run workflow**.

The keys used to send notifications are stored in `push/vapid.json`. That's fine as long as the repo
holding your data stays **private**.

If notifications aren't turned on for a device, the app still reminds you once a day when you open it,
and the pantry tab always shows how many items are expiring.

## Renaming the app repository

Fine to do (e.g. `ricette` → `ricette-app`), but GitHub does not redirect the website address of a renamed repository:
the app moves to `https://<you>.github.io/<new-name>/`. Your data repository and token are unaffected. Afterwards,
open the new address on each device, add it to the home screen again, delete the old icon, and turn notifications off
and on again in Settings. On Android/desktop the new address starts already set up (same site storage); on iPhone a
home-screen app has its own storage, so make sure everything is synced first and paste the token again.

## Good to know

- **Another person, another repository.** Each person needs their own **empty** data repository (create a new one;
  not a fork, template or copy of yours, or it starts with your recipes) and their own token. On a device that was
  used with another repository, changing owner or repository in Settings asks first: **Start empty here** (for
  another person, or a fresh start) or **Keep this device's data and merge it into the new repository**. Changing
  only the token or branch doesn't ask. **Settings → Sync → Empty this device** removes recipes, pantry, list and
  photos from that device only; nothing is deleted in the repository, and the next sync brings back what the
  connected repository holds. Useful when handing a device over or when it shows something odd.

- **Pantry:** laid out like the shopping list. Under the add field there are **Scansiona** and **Cosa posso
  cucinare?**, then a search field (name, brand, department, barcode) and the **⇅** view menu: Reparti (with the
  department shortcuts and the "In scadenza" box), Scadenza (expired / expiring / later / no date), Scorte (out /
  running low / plenty), A–Z and Aggiunti di recente. The view is remembered on each device. Filter chips with
  counts: In scadenza, Scaduti, In esaurimento, Finiti; tap one again to show everything. Rows, −/+ and the
  product dialog work as before.
- **Shopping list (same as Everyday's):** Everyday reads and writes the same list, so the two apps share their
  logic files unchanged (`shoplist.js` for views, grouping and search; `depts.js` for departments; `shops.js` for
  shops) and look alike. Under the add field: a search pill (name, note, recipe and shop names; accents ignored; also
  finds ticked items) and the **⇅** view menu: Reparti, Ricette, Negozi, Mio ordine, A–Z, Aggiunti di recente,
  Aggiunti per primi. Reparti, Ricette and Mio ordine are shared through `data/prefs.json`; the others are remembered
  per device. Departments include 🧽 Casa e pulizia and 🧴 Cura della persona; new items get their department and the
  date they were added straight away. In the Negozi view each item sits under its own first shop, and items without a
  shop are under 🛒 Qualsiasi negozio, last. ⠿ dragging works in Reparti, Ricette, Negozi and Mio ordine, but not
  while searching.
- **Shops:** Settings → Negozi: add your shops with opening hours (by weekday, several time ranges a day, or a
  single date), visit length, address and link; drag them into your order of preference. On the shopping list, tapping
  an item's name opens it, laid out like Everyday's (name, quantity and unit, department, notes, shops, and a field
  to add a new shop on the spot); the box ticks it. There you pick the shops that sell it, in order of preference (none = any shop). For several items at once, tap
  **Seleziona** under the list, tick the items (or *Tutte* on a group header), then **Negozi**: add the shops to what
  each item already has, replace them, or set them back to any shop. The **Negozi** view of the list
  shows the fewest shops that sell everything, each with its items and whether it's open now ("aperto fino alle
  12:30", "apre lun alle 08:00"); dragging a shop group reorders your shops. Shops live in `data/shops.json` in the
  same format as Everyday, so both apps share them; Ricette keeps any field Everyday adds to list items.
- **What a book import keeps out:** front and back matter (introduction, contents, abbreviations, legal notes, "about
  the author", adverts for the author's other books and newsletters) are not recipes. Tables of times ("Timing
  Information": preparation, cooking, total) and nutrition values ("Nutritional Information": calories, fat,
  carbohydrates, protein) stay with the recipe they belong to: the times fill in work and waiting time, and calories
  and protein printed in the book are shown instead of the app's estimate ("as stated in the book"). Websites that
  state nutrition per serving are used the same way. For a book imported before this, its folder shows a 🧹 banner:
  *Tidy up* lists the entries to delete (sure ones ticked, doubtful ones not) and the recipes that get their times and
  nutrition back.
- **How long a book takes:** a PDF with text or an EPUB takes a few minutes. A scanned PDF (photographed pages, no
  text layer) is read page by page with Tesseract: two pages at a time, the first few in all three languages and the
  rest only in the book's language. Count on very roughly 5–15 seconds per page. The app shows "120 of 340 pages read".
  Runs are kept to about 40 minutes each: the pages read so far are saved in `books/.progress/` and the job starts
  itself again until the book is done, so a big book is never lost to the time limit. If a run fails anyway, the book
  shows as stopped with a *Retry* button that carries on from the saved pages. Each run counts towards the free monthly
  GitHub Actions minutes of a private repository (2,000 on GitHub Free).
- **Updating while a book is being imported is safe.** Your phone's copy of the book stays in the app until GitHub has it,
  so tapping *Update* mid-upload only means the upload starts again. A job that is already running finishes; if you
  change files in the data repo meanwhile, the job notices when it saves, starts over from the newest files and reuses
  the pages it has already read. Upload the changed `scripts/` files in **one** commit (drag them all into *Add file →
  Upload files* together), so the job never sees half of an update. If a job ever fails, the book stays queued: run
  *Actions → Import recipes → Run workflow* again.

- "What should I cook?" matches pantry items and recipe ingredients by name, so name them alike: a German recipe
  asking for "Eier" won't find "uova" in the pantry.

- Barcode scanning needs camera permission the first time. On iPhone, allow it for the installed app
  (Settings → the app, or the prompt when you first scan). Products that aren't in Open Food Facts
  can be named by hand, and from then on scanning them is instant.

- Some sites block automated readers. If an import fails, the app offers **Retry** or **Add by hand**,
  with the link already filled in.
- Backups: every change is a commit, so the full history is in the repo. Settings also has a one-click JSON download.
- If you change `app/js/recipe-text.js`, `parse.js` or `dish-image.js`, copy them to `scripts/lib/` too (a test checks they match).
- Updating the app: change files in `app/` and **always** bump `VERSION` in `app/sw.js`: that's what makes devices
  notice the new version (they show an "Update" bar; without the bump they keep the old one).
  The publish workflow runs by itself. Changes to your data don't republish the site.
- Run the importer manually: **Actions → Import recipe links → Run workflow**.
- Run the tests: `node --test tests/unit.test.mjs`, `node tests/e2e.mjs` (needs Playwright), and
  `node tests/scanner.e2e.mjs` (Playwright + ffmpeg, uses a fake camera). `tests/barcode-bench/` benchmarks the barcode decoder.

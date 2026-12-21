/* ============================================================
   SCRAMBLE — script.js
   + IndexedDB map cache (image Blob + geocoords + timestamp)
   + Stale-while-revalidate (serve cached, refresh in background)
   + Schema versioning for force-expiry
   + Zero extra API calls for repeat cities at any grid size
   ============================================================ */

// ── CONFIG ──────────────────────────────────────────────────
// Key is injected at deploy time into config.js (see README). Never commit it.
const API_KEY        = window.SCRAMBLE_CONFIG?.GEOAPIFY_API_KEY ?? "";
const MAP_W          = 1600;
const MAP_H          = 1640;          // fetch taller so canvas crop has room to cut attribution
const MAP_CROP_H     = 1600;          // square we keep; the credit is shown under the board instead (index.html)
const ZOOM           = 16;
const MAP_STYLE      = "osm-carto";

// Cache config — tweak without touching anything else
const CACHE_SCHEMA_VER  = 1;          // bump to force every cached map to re-download
const CACHE_FRESH_MS    = 180 * 24 * 60 * 60 * 1000;   // 6 months — serve fresh, no revalidate
const CACHE_STALE_MS    = 365 * 24 * 60 * 60 * 1000;   // 1 year  — serve stale, revalidate in bg
const CACHE_MAX_ENTRIES = 200;        // LRU eviction ceiling

// ── APP STATE ─────────────────────────────────────────────────
let currentRegion = "";
let currentArea   = "";
let currentCity   = "";
let solvedData    = {};
let personalBests = {};

let gridSize     = 5;
let moveCount    = 0;
let lockedCount  = 0;
let pieces       = [];
let draggedPiece = null;
let dragOffX     = 0;
let dragOffY     = 0;
let boardRect    = null;
let gameId       = 0;   // bumps on every new board; guards the delayed win

// Active object URLs for the current session — revoked on next startGame
let activeBlobUrl = null;

// place|grid of the board currently on screen (null = none)
let activeGame = null;

const EL = {};

// ── ANALYTICS ─────────────────────────────────────────────────
// Umami custom events. No-op if the script is blocked or not loaded.
const track = (name, data) => window.umami?.track(name, data);

// ── STORAGE KEYS ─────────────────────────────────────────────
const KEY_SOLVED  = "scramble_v2_solved";
const KEY_BESTS   = "scramble_v2_bests";
const KEY_UI      = "scramble_v2_ui";
// Many US city names repeat across states (Portland ME/OR, 5× Springfield…),
// so every per-city key includes region and area.
const placeKey    = () => `${currentRegion}|${currentArea}|${currentCity}`;
const KEY_SESSION = (gs) => `scramble_v3_session_${placeKey()}_${gs}`;
const BEST_KEY    = (gs) => `${placeKey()}|${gs}`;

// ── INDEXEDDB MAP CACHE ───────────────────────────────────────
// DB: "ScrambleMapCache"  Store: "maps"  Key: "region|area|city"
// Record: { key, lat, lon, blob, fetchedAt, schemaVer, lastUsed }

const IDB_NAME    = "ScrambleMapCache";
const IDB_VER     = 2;   // v2: keyed by place, not bare city name
const IDB_STORE   = "maps";

let _db = null;  // opened once, reused

function openDB() {
    if (_db) return Promise.resolve(_db);
    return new Promise((resolve, reject) => {
        const req = indexedDB.open(IDB_NAME, IDB_VER);
        req.onupgradeneeded = ({ target }) => {
            const db = target.result;
            // v1 keyed maps by bare city name, so same-name cities shared one map. Start clean.
            if (db.objectStoreNames.contains(IDB_STORE)) db.deleteObjectStore(IDB_STORE);
            const store = db.createObjectStore(IDB_STORE, { keyPath: "key" });
            store.createIndex("lastUsed", "lastUsed", { unique: false });
        };
        req.onsuccess = ({ target }) => resolve(_db = target.result);
        req.onerror   = ({ target }) => reject(target.error);
    });
}

// Run fn(store) in one transaction; resolves with the last request's result.
// Cache failures are never fatal: they log and resolve null.
async function idb(mode, fn) {
    try {
        const db = await openDB();
        return await new Promise((resolve, reject) => {
            const tx  = db.transaction(IDB_STORE, mode);
            const req = fn(tx.objectStore(IDB_STORE));
            tx.oncomplete = () => resolve(req?.result ?? null);
            tx.onerror    = () => reject(tx.error);
        });
    } catch (e) {
        console.warn("Map cache:", e);
        return null;
    }
}

const cacheGet = (key) => idb("readonly", store => store.get(key));

async function cachePut(record) {
    await idb("readwrite", store => store.put(record));
    evictLRU();
}

// Bump lastUsed in place, inside a single transaction.
const cacheTouch = (key) => idb("readwrite", store => {
    const req = store.get(key);
    req.onsuccess = () => {
        if (req.result) store.put({ ...req.result, lastUsed: Date.now() });
    };
});

// Keep at most CACHE_MAX_ENTRIES maps; drop the least recently used.
const evictLRU = () => idb("readwrite", store => {
    const req = store.index("lastUsed").getAllKeys();   // ascending = oldest first
    req.onsuccess = () => {
        req.result.slice(0, Math.max(0, req.result.length - CACHE_MAX_ENTRIES))
            .forEach(key => store.delete(key));
    };
});

// ── CANVAS CROP — removes attribution strip from fetched map image ────────────
// Draws the full MAP_W×MAP_H image onto a MAP_W×MAP_CROP_H canvas,
// discarding the bottom (MAP_H - MAP_CROP_H) pixels where attribution lives.
// Returns a Promise<Blob> of the cropped image.
function cropBlob(sourceBlob) {
    return new Promise((resolve, reject) => {
        const img = new Image();
        const url = URL.createObjectURL(sourceBlob);
        img.onload = () => {
            URL.revokeObjectURL(url);
            const canvas    = document.createElement("canvas");
            canvas.width    = MAP_W;
            canvas.height   = MAP_CROP_H;
            const ctx       = canvas.getContext("2d");
            // Draw the full image; only the top MAP_CROP_H rows land on the canvas
            ctx.drawImage(img, 0, 0);
            canvas.toBlob(blob => {
                if (blob) resolve(blob);
                else      reject(new Error("Canvas crop produced no blob"));
            }, "image/jpeg", 0.92);
        };
        img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Image load failed during crop")); };
        img.src = url;
    });
}

// ── MAP RESOLUTION — the core caching logic ──────────────────
// Returns a blob URL for the current place's map and reports progress via
// setCacheStatus:
//   no entry / old schema  → "fetching", fetch + store            → "fresh"
//   fresh   (< 6 months)   → "cached",  no network
//   stale   (6–12 months)  → "stale",   serve now, refresh in background
//   expired (> 1 year)     → "fetching", fetch + store            → "fresh"
async function resolveMap() {
    const key   = placeKey();
    const entry = await cacheGet(key);
    const age   = entry?.schemaVer === CACHE_SCHEMA_VER ? Date.now() - entry.fetchedAt : Infinity;

    if (age < CACHE_FRESH_MS) {
        setCacheStatus("cached");
        cacheTouch(key);
        return URL.createObjectURL(entry.blob);
    }
    if (age < CACHE_STALE_MS) {
        setCacheStatus("stale");
        cacheTouch(key);
        fetchAndStore(key).catch(e => console.warn("Background map refresh failed:", e));
        return URL.createObjectURL(entry.blob);
    }
    setCacheStatus("fetching");
    const blob = await fetchAndStore(key);
    setCacheStatus("fresh");
    return URL.createObjectURL(blob);
}

// Geocode the current place, fetch its map, crop it, cache it.
async function fetchAndStore(key) {
    if (!API_KEY) throw new Error("Missing Geoapify API key: create config.js (see README)");
    const query   = encodeURIComponent(`${currentCity}, ${currentArea}, ${currentRegion}`);
    const geoResp = await fetch(`https://api.geoapify.com/v1/geocode/search?text=${query}&apiKey=${API_KEY}`);
    if (!geoResp.ok) throw new Error("Geocode request failed");
    const { lon, lat } = (await geoResp.json()).features?.[0]?.properties ?? {};
    if (lon == null) throw new Error(`No geocode results for "${currentCity}"`);

    const mapResp = await fetch(buildMapUrl(lon, lat));
    if (!mapResp.ok) throw new Error("Map image fetch failed");
    const blob = await cropBlob(await mapResp.blob());

    const now = Date.now();
    await cachePut({ key, blob, lat, lon, fetchedAt: now, lastUsed: now, schemaVer: CACHE_SCHEMA_VER });
    return blob;
}

function buildMapUrl(lon, lat) {
    return `https://maps.geoapify.com/v1/staticmap?style=${MAP_STYLE}` +
        `&width=${MAP_W}&height=${MAP_H}&center=lonlat:${lon},${lat}&zoom=${ZOOM}&apiKey=${API_KEY}`;
}

// ── PERSISTENCE ──────────────────────────────────────────────
function loadAllProgress() {
    try { solvedData    = JSON.parse(localStorage.getItem(KEY_SOLVED) ?? "{}"); } catch { solvedData = {}; }
    try { personalBests = JSON.parse(localStorage.getItem(KEY_BESTS)  ?? "{}"); } catch { personalBests = {}; }
}

// One-time migration of v2 bests ("city|gs") to "region|area|city|gs".
// Ambiguous names (solved in more than one state at that size) are dropped.
function migrateBests() {
    let changed = false;
    for (const [k, moves] of Object.entries(personalBests)) {
        const parts = k.split("|");
        if (parts.length !== 2) continue;
        const [city, gs] = parts;
        const matches = [];
        for (const [region, areas] of Object.entries(solvedData))
            for (const [area, cities] of Object.entries(areas))
                if (cities[city]?.includes(Number(gs))) matches.push(`${region}|${area}|${city}|${gs}`);
        if (matches.length === 1) personalBests[matches[0]] ??= moves;
        delete personalBests[k];
        changed = true;
    }
    Object.keys(localStorage)
        .filter(k => k.startsWith("scramble_v2_session_"))
        .forEach(k => localStorage.removeItem(k));
    if (changed) saveAllProgress();
}

function saveAllProgress() {
    localStorage.setItem(KEY_SOLVED, JSON.stringify(solvedData));
    localStorage.setItem(KEY_BESTS,  JSON.stringify(personalBests));
}

function markSolved(region, area, city, gs) {
    ((solvedData[region]       ??= {})[area]  ??= {})[city] ??= [];
    if (!solvedData[region][area][city].includes(gs))
        solvedData[region][area][city].push(gs);
    saveAllProgress();
}

function getBest(gs) {
    return personalBests[BEST_KEY(gs)] ?? null;
}

function updateBest(gs, moves) {
    const key  = BEST_KEY(gs);
    const prev = personalBests[key];
    if (prev == null || moves < prev) {
        personalBests[key] = moves;
        saveAllProgress();
        return true;
    }
    return false;
}

// ── SESSION ───────────────────────────────────────────────────
function saveSession() {
    if (!currentCity || pieces.length === 0) return;
    const positions = pieces.map(p => ({ currX: p.currX, currY: p.currY, isLocked: p.isLocked }));
    localStorage.setItem(KEY_SESSION(gridSize),
        JSON.stringify({ gridSize, moveCount, positions }));
}

function clearSession() {
    localStorage.removeItem(KEY_SESSION(gridSize));
}

// ── UI STATE ─────────────────────────────────────────────────
function saveUIState() {
    localStorage.setItem(KEY_UI, JSON.stringify({
        region:   currentRegion,
        area:     currentArea,
        city:     currentCity,
        gridSize: EL.gridSlider?.value ?? "5"
    }));
}

function restoreUIState() {
    try {
        const raw = localStorage.getItem(KEY_UI);
        if (!raw) return;
        const { region, area, city, gridSize: gs } = JSON.parse(raw);
        if (region && GEO_DB[region]) {
            currentRegion = region;
            EL.regionSelect.value = region;
            populateAreaDropdown();
        }
        if (area && GEO_DB[currentRegion]?.[area]) {
            currentArea = area;
            EL.areaSelect.value    = area;
            EL.areaSelect.disabled = false;
            populateCityDropdown();
            updateAreaProgress();
        }
        if (city && GEO_DB[currentRegion]?.[currentArea]?.includes(city)) {
            currentCity = city;
            EL.citySelect.value    = city;
            EL.citySelect.disabled = false;
        }
        if (gs) {
            EL.gridSlider.value    = gs;
            EL.gridVal.textContent = `${gs}×${gs}`;
        }
        updateBestDisplay();
        updateStartBtn();
    } catch { /* corrupt — skip silently */ }
}

// ── INIT ─────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", () => {
    Object.assign(EL, {
        regionSelect:   document.getElementById("regionSelect"),
        areaSelect:     document.getElementById("areaSelect"),
        citySelect:     document.getElementById("citySelect"),
        gridSlider:     document.getElementById("gridSizeInput"),
        gridVal:        document.getElementById("gridVal"),
        startBtn:       document.getElementById("startBtn"),
        movesValue:     document.getElementById("movesValue"),
        bestMovesValue: document.getElementById("bestMovesValue"),
        puzzleProgress: document.getElementById("puzzleProgressText"),
        stateProgress:  document.getElementById("stateProgressText"),
        progressFill:   document.getElementById("progressFill"),
        cityCountText:  document.getElementById("cityCountText"),
        puzzleBoard:    document.getElementById("puzzleBoard"),
        winOverlay:     document.getElementById("winOverlay"),
        finalMoves:     document.getElementById("finalMoves"),
        finalBest:      document.getElementById("finalBest"),
        citySolvedName: document.getElementById("citySolvedName"),
        newBestBanner:  document.getElementById("newBestBanner"),
        sidebar:        document.getElementById("sidebar"),
        sidebarToggle:  document.getElementById("sidebarToggle"),
        nextCityBtn:    document.getElementById("nextCityBtn"),
        chooseOwnBtn:   document.getElementById("chooseOwnBtn"),
        cacheStatus:    document.getElementById("cacheStatus"),
    });

    loadAllProgress();
    migrateBests();
    openDB().catch(e => console.warn("IndexedDB unavailable — maps won't be cached:", e));
    initSidebar();
    initDropdowns();
    initButtons();
    initResizeObserver();
    restoreUIState();
});

// Measure the actual stage width and write it as a CSS variable, so
// #gameWrapper always has exact numbers. rAF lets layout settle first.
function updateStageVar() {
    requestAnimationFrame(() => {
        const stageEl = document.querySelector(".game-stage");
        if (stageEl) {
            const w = stageEl.getBoundingClientRect().width;
            document.documentElement.style.setProperty("--stage-w", `${w}px`);
        }
    });
}

function initSidebar() {
    EL.sidebarToggle.onclick = () =>
        setSidebarCollapsed(!EL.sidebar.classList.contains("collapsed"));
    updateStageVar();
    window.addEventListener("resize", updateStageVar);
}

const isMobile = () => window.matchMedia("(max-width: 640px)").matches;

function setSidebarCollapsed(collapsed) {
    EL.sidebar.classList.toggle("collapsed", collapsed);
    EL.sidebarToggle.classList.toggle("collapsed", collapsed);
    EL.sidebarToggle.textContent = collapsed ? "▶" : "◀";
    updateStageVar();
}

function initDropdowns() {
    EL.regionSelect.innerHTML = '<option value="">Choose Region…</option>';
    Object.keys(GEO_DB).sort().forEach(r => {
        const opt = document.createElement("option");
        opt.value = opt.textContent = r;
        EL.regionSelect.appendChild(opt);
    });

    EL.regionSelect.onchange = ({ target }) => {
        currentRegion = target.value;
        currentArea = currentCity = "";
        populateAreaDropdown();
        resetCityDropdown();
        updateStartBtn();
        updateAreaProgress();
        saveUIState();
    };

    EL.areaSelect.onchange = ({ target }) => {
        currentArea = target.value;
        currentCity = "";
        populateCityDropdown();
        updateStartBtn();
        updateAreaProgress();
        saveUIState();
    };

    EL.citySelect.onchange = ({ target }) => {
        currentCity = target.value;
        updateStartBtn();
        updateBestDisplay();
        saveUIState();
    };

    EL.gridSlider.oninput = ({ target }) => {
        EL.gridVal.textContent = `${target.value}×${target.value}`;
        updateStartBtn();
        updateBestDisplay();
        saveUIState();
    };
}

function initButtons() {
    // Same board already on screen → Reset; otherwise Start/Resume (keeps saved progress)
    EL.startBtn.onclick    = () => startGame(isBoardActive());
    EL.nextCityBtn.onclick  = nextCity;
    EL.chooseOwnBtn.onclick = () => { track("choose-own"); chooseOwn(EL.citySelect); };
    document.querySelector(".support-link")
        ?.addEventListener("click", () => track("coffee-click"));   // doesn't block the link
}

function isBoardActive() {
    return activeGame === `${placeKey()}|${EL.gridSlider.value}`;
}

function hasSavedSession() {
    return !!currentCity && localStorage.getItem(KEY_SESSION(parseInt(EL.gridSlider.value))) !== null;
}

function updateStartBtn() {
    EL.startBtn.disabled    = !currentCity;
    EL.startBtn.textContent = isBoardActive()   ? "↺ Reset Mission"
                            : hasSavedSession() ? "▶ Resume Mission"
                            :                     "▶ Start Mission";
}

function initResizeObserver() {
    new ResizeObserver(() => { boardRect = null; }).observe(EL.puzzleBoard);
}

function getBoardRect() {
    return boardRect ?? (boardRect = EL.puzzleBoard.getBoundingClientRect());
}

// ── DROPDOWN HELPERS ─────────────────────────────────────────
function populateAreaDropdown() {
    if (!currentRegion) {
        EL.areaSelect.innerHTML = '<option value="">Select Region First</option>';
        EL.areaSelect.disabled  = true;
        return;
    }
    EL.areaSelect.disabled  = false;
    EL.areaSelect.innerHTML = '<option value="">Choose Area…</option>';
    Object.keys(GEO_DB[currentRegion]).sort().forEach(area => {
        const total  = GEO_DB[currentRegion][area].length;
        const solved = Object.keys(solvedData[currentRegion]?.[area] ?? {}).length;
        const opt    = document.createElement("option");
        opt.value    = area;
        opt.textContent = solved === total ? `✅ ${area} (${total})` : `${area} (${total})`;
        EL.areaSelect.appendChild(opt);
    });
}

function resetCityDropdown() {
    EL.citySelect.innerHTML = '<option value="">Select Area First</option>';
    EL.citySelect.disabled  = true;
}

function populateCityDropdown() {
    if (!currentArea) { resetCityDropdown(); return; }
    EL.citySelect.disabled  = false;
    EL.citySelect.innerHTML = '<option value="">Choose City…</option>';
    GEO_DB[currentRegion][currentArea].forEach(city => {
        const grids = solvedData[currentRegion]?.[currentArea]?.[city] ?? [];
        const opt   = document.createElement("option");
        opt.value   = city;
        opt.textContent = grids.length
            ? `✅ ${city} (${[...grids].sort((a,b)=>a-b).join("×, ")}×)`
            : city;
        EL.citySelect.appendChild(opt);
    });
    if (currentCity) EL.citySelect.value = currentCity;
}

// ── PROGRESS UI ───────────────────────────────────────────────
function updateAreaProgress() {
    if (!currentRegion || !currentArea) return;
    const total  = GEO_DB[currentRegion][currentArea].length;
    const solved = Object.keys(solvedData[currentRegion]?.[currentArea] ?? {}).length;
    const pct    = Math.round((solved / total) * 100);
    EL.stateProgress.textContent = `${pct}%`;
    EL.progressFill.style.width  = `${pct}%`;
    EL.cityCountText.textContent  = `${solved} of ${total} objectives cleared`;
}

function updateBestDisplay() {
    const gs   = parseInt(EL.gridSlider.value);
    const best = currentCity ? getBest(gs) : null;
    EL.bestMovesValue.textContent = best ?? "—";
}

function updatePuzzleProgress() {
    EL.puzzleProgress.textContent =
        `${Math.round((lockedCount / pieces.length) * 100)}%`;
}

// ── CACHE STATUS INDICATOR ───────────────────────────────────
// Shows a subtle "⚡ Cached" or "↓ Fetching…" badge next to the start button
function setCacheStatus(state) {
    if (!EL.cacheStatus) return;
    const map = {
        fetching:    { text: "↓ Fetching map…",      cls: "status-fetching"  },
        cached:      { text: "⚡ Map cached",          cls: "status-cached"   },
        stale:       { text: "⚡ Cached · refreshing", cls: "status-stale"    },
        fresh:       { text: "✓ Map fresh",            cls: "status-fresh"    },
        "":          { text: "",                       cls: ""                },
    };
    const { text, cls } = map[state] ?? map[""];
    EL.cacheStatus.textContent = text;
    EL.cacheStatus.className   = `cache-status ${cls}`.trim();
}

// ── GAME START ────────────────────────────────────────────────
async function startGame(forceReset = false) {
    EL.startBtn.textContent = "Uplinking…";
    EL.startBtn.disabled    = true;
    try {
        const blobUrl = await resolveMap();
        // Swap images only once the new map is ready, so a failed fetch keeps the current board intact
        if (activeBlobUrl) URL.revokeObjectURL(activeBlobUrl);
        activeBlobUrl = blobUrl;

        gridSize = parseInt(EL.gridSlider.value);
        if (forceReset) clearSession();
        const session = forceReset ? null : loadSession();

        gameId++;
        moveCount   = session?.moveCount ?? 0;
        lockedCount = 0;
        EL.movesValue.textContent = moveCount;
        EL.winOverlay.classList.remove("animating");
        EL.winOverlay.classList.add("hidden");

        buildBoard(blobUrl);
        if (session) {
            session.positions.forEach((pos, i) => {
                placePiece(pieces[i], pos.currX, pos.currY);
                if (pos.isLocked) lockPiece(pieces[i]);
            });
        } else {
            shufflePieces();
        }

        activeGame = `${placeKey()}|${gridSize}`;
        track("puzzle-start", { city: currentCity, area: currentArea, grid: gridSize, resumed: !!session });
        updateStartBtn();
        if (isMobile()) setSidebarCollapsed(true);   // show the board on phones
        updatePuzzleProgress();
        updateBestDisplay();
    } catch (err) {
        console.error(err);
        setCacheStatus("");
        alert(`Satellite uplink failed: ${err.message}\nCheck your connection and try again.`);
        updateStartBtn();
    }
}

// Saved board for the current place + grid, or null if missing/corrupt/mismatched.
function loadSession() {
    try {
        const s = JSON.parse(localStorage.getItem(KEY_SESSION(gridSize)));
        return s?.positions?.length === gridSize * gridSize ? s : null;
    } catch { return null; }
}

// Fresh gridSize × gridSize set of pieces, each showing its slice of the map.
function buildBoard(blobUrl) {
    boardRect = null;
    EL.ghost  = Object.assign(document.createElement("div"), { className: "ghost-cell" });
    EL.puzzleBoard.replaceChildren(EL.ghost);

    const pct = 100 / gridSize;
    pieces = Array.from({ length: gridSize * gridSize }, (_, i) => {
        const cx = i % gridSize, cy = Math.floor(i / gridSize);
        const el = document.createElement("div");
        el.className = "piece";
        el.style.cssText =
            `width:${pct}%;height:${pct}%;background-image:url(${blobUrl});` +
            `background-size:${gridSize * 100}%;` +
            `background-position:${cx / (gridSize - 1) * 100}% ${cy / (gridSize - 1) * 100}%;`;
        const p = { el, cx, cy, currX: -1, currY: -1, isLocked: false };
        el.addEventListener("pointerdown", e => onDragStart(e, p));
        return p;
    });
    EL.puzzleBoard.append(...pieces.map(p => p.el));
}

// ── SHUFFLE ───────────────────────────────────────────────────
function shufflePieces() {
    const anchor = pieces[Math.floor(pieces.length / 2)];
    placePiece(anchor, anchor.cx, anchor.cy);
    lockPiece(anchor);

    const others = pieces.filter(p => !p.isLocked);
    const slots  = [];
    for (let y = 0; y < gridSize; y++)
        for (let x = 0; x < gridSize; x++)
            if (x !== anchor.cx || y !== anchor.cy) slots.push({ x, y });

    let shuffled = [...slots];
    let deranged = false;
    let attempts = 0;
    while (!deranged && attempts++ < 500) {
        for (let i = shuffled.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
        }
        deranged = others.every((p, i) => p.cx !== shuffled[i].x || p.cy !== shuffled[i].y);
    }
    others.forEach((p, i) => placePiece(p, shuffled[i].x, shuffled[i].y));
    saveSession();
}

// ── PLACE / LOCK ──────────────────────────────────────────────
function placePiece(p, x, y) {
    p.currX = x;  p.currY = y;
    p.el.style.left = `${x * (100 / gridSize)}%`;
    p.el.style.top  = `${y * (100 / gridSize)}%`;
}

function lockPiece(p) {
    if (p.isLocked) return;
    p.isLocked = true;
    p.el.classList.add("locked");
    lockedCount++;
}

function checkLock(p) {
    if (!p.isLocked && p.currX === p.cx && p.currY === p.cy) lockPiece(p);
}

// ── GHOST SNAP ────────────────────────────────────────────────
function showGhost(gx, gy) {
    const pct = 100 / gridSize;
    Object.assign(EL.ghost.style, {
        left: `${gx * pct}%`, top: `${gy * pct}%`, width: `${pct}%`, height: `${pct}%`,
    });
    EL.ghost.classList.add("active");
}

// ── DRAG (Pointer Events: mouse, touch and pen through one path) ─────
function onDragStart(e, p) {
    if (p.isLocked || draggedPiece || !e.isPrimary) return;
    e.preventDefault();
    draggedPiece = p;
    p.el.setPointerCapture(e.pointerId);   // keep receiving moves even off the piece
    p.el.classList.add("dragging");
    p.el.style.willChange = "left, top";

    boardRect = EL.puzzleBoard.getBoundingClientRect();
    const r   = p.el.getBoundingClientRect();
    dragOffX  = e.clientX - r.left;
    dragOffY  = e.clientY - r.top;

    p.el.addEventListener("pointermove",   onDragMove);
    p.el.addEventListener("pointerup",     onDragEnd);
    p.el.addEventListener("pointercancel", onDragEnd);
}

// Pointer position → top-left of the dragged piece, in board pixels
function dragPos(e) {
    const b = getBoardRect();
    return { x: e.clientX - b.left - dragOffX, y: e.clientY - b.top - dragOffY, cell: b.width / gridSize };
}

const toCell = (px, cell) => Math.max(0, Math.min(gridSize - 1, Math.round(px / cell)));

function onDragMove(e) {
    const { x, y, cell } = dragPos(e);
    draggedPiece.el.style.left = `${x}px`;
    draggedPiece.el.style.top  = `${y}px`;
    showGhost(toCell(x, cell), toCell(y, cell));
}

function onDragEnd(e) {
    const el = draggedPiece.el;
    el.removeEventListener("pointermove",   onDragMove);
    el.removeEventListener("pointerup",     onDragEnd);
    el.removeEventListener("pointercancel", onDragEnd);
    const { x, y, cell } = dragPos(e);
    commitDrop(toCell(x, cell), toCell(y, cell));
}

// ── SHARED DROP LOGIC ─────────────────────────────────────────
function commitDrop(gx, gy) {
    EL.ghost.classList.remove("active");
    draggedPiece.el.classList.remove("dragging");
    draggedPiece.el.style.willChange = "";

    const oldX   = draggedPiece.currX;
    const oldY   = draggedPiece.currY;
    const target = pieces.find(p => p.currX === gx && p.currY === gy && p !== draggedPiece);

    if (target?.isLocked || (gx === oldX && gy === oldY)) {
        placePiece(draggedPiece, oldX, oldY);   // snap back
    } else {
        moveCount++;
        EL.movesValue.textContent = moveCount;
        if (target) { placePiece(target, oldX, oldY); checkLock(target); }
        placePiece(draggedPiece, gx, gy);
        checkLock(draggedPiece);
    }

    draggedPiece = null;
    updatePuzzleProgress();
    saveSession();
    if (lockedCount === pieces.length) showWin();
}

// ── WIN ───────────────────────────────────────────────────────
function showWin() {
    const id = gameId;
    setTimeout(() => {
        if (id !== gameId) return;   // player reset/started another board during the delay
        clearSession();
        markSolved(currentRegion, currentArea, currentCity, gridSize);
        updateAreaProgress();
        populateCityDropdown();
        populateAreaDropdown();

        const isNewBest = updateBest(gridSize, moveCount);
        track("puzzle-solve", { city: currentCity, area: currentArea, grid: gridSize, moves: moveCount, newBest: isNewBest });
        const best      = getBest(gridSize);

        EL.finalMoves.textContent     = moveCount;
        EL.finalBest.textContent      = best ?? moveCount;
        EL.citySolvedName.textContent =
            `${currentCity} — ${currentArea} (${gridSize}×${gridSize})`;
        EL.newBestBanner.classList.toggle("hidden", !isNewBest);

        const next = findNextCity();
        EL.nextCityBtn.dataset.city = next ?? "";
        EL.nextCityBtn.textContent  = next ? `Next: ${next} →` : "🏆 Pick a new area →";
        EL.chooseOwnBtn.classList.toggle("hidden", !next);   // the main button already does this

        EL.winOverlay.classList.remove("hidden", "animating");
        void EL.winOverlay.offsetWidth;
        EL.winOverlay.classList.add("animating");

        updateBestDisplay();
    }, 400);
}

// ── NEXT CITY ─────────────────────────────────────────────────
// First unsolved city after the current one in this area (wrapping), or null.
function findNextCity() {
    const cities = GEO_DB[currentRegion]?.[currentArea] ?? [];
    const solved = solvedData[currentRegion]?.[currentArea] ?? {};
    const start  = cities.indexOf(currentCity);
    for (let k = 1; k <= cities.length; k++) {
        const c = cities[(start + k) % cities.length];
        if (!solved[c]) return c;
    }
    return null;
}

function nextCity() {
    const next = EL.nextCityBtn.dataset.city;
    track("next-city", { mode: next ? "next" : "new-area" });
    if (!next) return chooseOwn(EL.areaSelect);   // area cleared → pick a new one
    currentCity = next;
    EL.citySelect.value = next;
    saveUIState();
    updateBestDisplay();
    startGame(false);
}

// Close the win screen, open the sidebar and drop the player into a picker.
function chooseOwn(select) {
    EL.winOverlay.classList.add("hidden");
    setSidebarCollapsed(false);
    select.focus();
    try { select.showPicker(); } catch { /* not supported everywhere; focus is enough */ }
}

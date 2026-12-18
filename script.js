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
const CACHE_SCHEMA_VER  = 1;          // bumped: cached blobs must now be cropped square
const CACHE_FRESH_MS    = 180 * 24 * 60 * 60 * 1000;   // 6 months — serve fresh, no revalidate
const CACHE_STALE_MS    = 365 * 24 * 60 * 60 * 1000;   // 1 year  — serve stale, revalidate in bg
const CACHE_MAX_ENTRIES = 200;        // LRU eviction ceiling

// ── DATA MODEL ───────────────────────────────────────────────
// Structure: { "Region Label": { "Area Label": ["City", ...] } }
const GEO_DB = {
    "United States": {
        "Alabama":        ["Birmingham","Montgomery","Mobile","Huntsville","Tuscaloosa","Hoover","Dothan","Auburn","Decatur","Madison"],
        "Alaska":         ["Anchorage","Fairbanks","Juneau","Sitka","Ketchikan"],
        "Arizona":        ["Phoenix","Tucson","Mesa","Chandler","Scottsdale","Gilbert","Glendale","Tempe","Peoria","Surprise","Yuma","Avondale","Goodyear","Flagstaff","Buckeye"],
        "Arkansas":       ["Little Rock","Fort Smith","Fayetteville","Springdale","Jonesboro","North Little Rock","Conway","Rogers","Pine Bluff","Bentonville"],
        "California":     ["Chico","Los Angeles","San Diego","San Jose","San Francisco","Fresno","Sacramento","Long Beach","Oakland","Bakersfield","Anaheim","Riverside","Santa Ana","Stockton","Irvine","Chula Vista","Fremont","San Bernardino","Modesto","Fontana","Oxnard","Moreno Valley","Huntington Beach","Glendale","Santa Clarita","Garden Grove","Oceanside","Rancho Cucamonga","Santa Rosa","Ontario","Lancaster","Elk Grove","Corona","Palmdale","Salinas","Pomona","Hayward","Escondido","Torrance","Sunnyvale","Orange","Fullerton","Pasadena","Thousand Oaks","Visalia","Simi Valley","Concord","Roseville","Victorville","Santa Clara","Vallejo"],
        "Colorado":       ["Denver","Colorado Springs","Aurora","Fort Collins","Lakewood","Thornton","Arvada","Westminster","Pueblo","Centennial","Boulder","Greeley","Longmont","Loveland","Grand Junction"],
        "Connecticut":    ["Bridgeport","Stamford","New Haven","Hartford","Waterbury","Norwalk","Danbury","New Britain","Bristol","Meriden"],
        "Delaware":       ["Wilmington","Dover","Newark","Middletown","Smyrna"],
        "Florida":        ["Jacksonville","Miami","Tampa","Orlando","St. Petersburg","Hialeah","Tallahassee","Fort Lauderdale","Port St. Lucie","Cape Coral","Pembroke Pines","Hollywood","Miramar","Gainesville","Coral Springs","Miami Gardens","Clearwater","Palm Bay","Pompano Beach","West Palm Beach","Lakeland","Davie","Boca Raton","Sunrise","Plantation","Miami Beach","Largo","Deerfield Beach","Palm Coast","Melbourne","Boynton Beach","Lauderhill","Weston","Fort Myers","Kissimmee","Homestead","Tamarac","Delray Beach","Daytona Beach","North Miami"],
        "Georgia":        ["Atlanta","Augusta","Columbus","Macon","Savannah","Athens","Sandy Springs","Roswell","Johns Creek","Albany","Warner Robins","Alpharetta","Marietta","Valdosta","Smyrna"],
        "Hawaii":         ["Honolulu","Hilo","Kailua","Kapolei","Kaneohe","Waipahu","Pearl City","Waimalu"],
        "Idaho":          ["Boise","Meridian","Nampa","Idaho Falls","Pocatello","Caldwell","Coeur d'Alene","Twin Falls"],
        "Illinois":       ["Chicago","Aurora","Joliet","Naperville","Rockford","Springfield","Elgin","Peoria","Champaign","Waukegan","Cicero","Bloomington","Arlington Heights","Evanston","Decatur","Schaumburg","Bolingbrook","Palatine","Skokie","Des Plaines","Orland Park","Tinley Park","Oak Lawn","Berwyn","Mount Prospect"],
        "Indiana":        ["Indianapolis","Fort Wayne","Evansville","South Bend","Carmel","Fishers","Bloomington","Hammond","Gary","Muncie","Lafayette","Terre Haute","Kokomo","Anderson","Noblesville"],
        "Iowa":           ["Des Moines","Cedar Rapids","Davenport","Sioux City","Iowa City","Waterloo","Council Bluffs","Ames","West Des Moines","Dubuque"],
        "Kansas":         ["Wichita","Overland Park","Kansas City","Olathe","Topeka","Lawrence","Shawnee","Manhattan","Lenexa","Salina"],
        "Kentucky":       ["Louisville","Lexington","Bowling Green","Owensboro","Covington","Richmond","Georgetown","Florence","Hopkinsville","Nicholasville"],
        "Louisiana":      ["New Orleans","Baton Rouge","Shreveport","Lafayette","Lake Charles","Kenner","Bossier City","Monroe","Alexandria","Houma"],
        "Maine":          ["Portland","Lewiston","Bangor","South Portland","Auburn","Biddeford","Sanford","Augusta"],
        "Maryland":       ["Baltimore","Frederick","Rockville","Gaithersburg","Bowie","Annapolis","Hagerstown","College Park","Salisbury","Laurel"],
        "Massachusetts":  ["Boston","Worcester","Springfield","Cambridge","Lowell","Brockton","Quincy","Lynn","New Bedford","Fall River","Newton","Somerville","Lawrence","Framingham","Haverhill","Waltham","Malden","Brookline","Plymouth","Medford"],
        "Michigan":       ["Detroit","Grand Rapids","Warren","Sterling Heights","Ann Arbor","Lansing","Flint","Dearborn","Livonia","Clinton Township","Canton","Westland","Troy","Farmington Hills","Macomb","Shelby","Kalamazoo","Wyoming","Southfield","Rochester Hills"],
        "Minnesota":      ["Minneapolis","St. Paul","Rochester","Duluth","Bloomington","Brooklyn Park","Plymouth","St. Cloud","Eagan","Woodbury","Maple Grove","Eden Prairie","Coon Rapids","Burnsville","Blaine"],
        "Mississippi":    ["Jackson","Gulfport","Southaven","Hattiesburg","Biloxi","Meridian","Tupelo","Greenville","Olive Branch","Horn Lake"],
        "Missouri":       ["Kansas City","St. Louis","Springfield","Columbia","Independence","Lee's Summit","O'Fallon","St. Joseph","St. Charles","St. Peters","Blue Springs","Florissant","Joplin","Chesterfield","Jefferson City"],
        "Montana":        ["Billings","Missoula","Great Falls","Bozeman","Butte","Helena","Kalispell"],
        "Nebraska":       ["Omaha","Lincoln","Bellevue","Grand Island","Kearney","Fremont","Hastings","Norfolk"],
        "Nevada":         ["Las Vegas","Henderson","Reno","North Las Vegas","Sparks","Carson City","Fernley"],
        "New Hampshire":  ["Manchester","Nashua","Concord","Derry","Rochester","Salem","Dover","Merrimack"],
        "New Jersey":     ["Newark","Jersey City","Paterson","Elizabeth","Edison","Woodbridge","Lakewood","Toms River","Hamilton","Trenton","Clifton","Camden","Brick","Cherry Hill","Passaic","Union City","Old Bridge","Gloucester","East Orange","Bayonne","Franklin","North Bergen","Vineland","Union","Piscataway"],
        "New Mexico":     ["Albuquerque","Las Cruces","Rio Rancho","Santa Fe","Roswell","Farmington","Clovis","Hobbs"],
        "New York":       ["New York City","Buffalo","Rochester","Yonkers","Syracuse","Albany","New Rochelle","Mount Vernon","Schenectady","Utica","White Plains","Hempstead","Troy","Niagara Falls","Binghamton","Freeport","Valley Stream","Long Beach","Spring Valley","Poughkeepsie","Ithaca","Elmira","Tonawanda","Jamestown","Newburgh"],
        "North Carolina": ["Charlotte","Raleigh","Greensboro","Durham","Winston-Salem","Fayetteville","Cary","Wilmington","High Point","Concord","Greenville","Asheville","Gastonia","Jacksonville","Chapel Hill","Rocky Mount","Burlington","Wilson","Huntersville","Kannapolis"],
        "North Dakota":   ["Fargo","Bismarck","Grand Forks","Minot","West Fargo"],
        "Ohio":           ["Columbus","Cleveland","Cincinnati","Toledo","Akron","Dayton","Parma","Canton","Youngstown","Lorain","Hamilton","Springfield","Kettering","Elyria","Lakewood","Cuyahoga Falls","Euclid","Middletown","Newark","Mansfield","Mentor","Beavercreek","Cleveland Heights","Strongsville","Dublin"],
        "Oklahoma":       ["Oklahoma City","Tulsa","Norman","Broken Arrow","Lawton","Edmond","Moore","Midwest City","Enid","Stillwater"],
        "Oregon":         ["Portland","Salem","Eugene","Gresham","Hillsboro","Beaverton","Bend","Medford","Springfield","Corvallis","Albany","Tigard","Lake Oswego","Keizer"],
        "Pennsylvania":   ["Philadelphia","Pittsburgh","Allentown","Erie","Reading","Scranton","Bethlehem","Lancaster","Harrisburg","Altoona","York","State College","Wilkes-Barre","Chester","Williamsport","Easton","Lebanon","Hazleton","New Castle","Johnstown"],
        "Rhode Island":   ["Providence","Warwick","Cranston","Pawtucket","East Providence","Woonsocket","Coventry","Cumberland"],
        "South Carolina": ["Columbia","Charleston","North Charleston","Mount Pleasant","Rock Hill","Greenville","Summerville","Sumter","Goose Creek","Hilton Head Island","Florence","Spartanburg","Myrtle Beach","Aiken"],
        "South Dakota":   ["Sioux Falls","Rapid City","Aberdeen","Brookings","Watertown"],
        "Tennessee":      ["Nashville","Memphis","Knoxville","Chattanooga","Clarksville","Murfreesboro","Franklin","Jackson","Johnson City","Bartlett","Hendersonville","Kingsport","Collierville","Smyrna","Cleveland"],
        "Texas":          ["Houston","San Antonio","Dallas","Austin","Fort Worth","El Paso","Arlington","Corpus Christi","Plano","Laredo","Lubbock","Garland","Irving","Amarillo","Grand Prairie","Brownsville","McKinney","Frisco","Pasadena","Mesquite","Killeen","McAllen","Waco","Carrollton","Denton","Midland","Abilene","Beaumont","Round Rock","Odessa","Wichita Falls","Richardson","Lewisville","Tyler","College Station","Pearland","San Angelo","Allen","League City","Sugar Land","Longview","Edinburg","Mission","Bryan","Pharr","Temple","Missouri City","Flower Mound","Harlingen","North Richland Hills"],
        "Utah":           ["Salt Lake City","West Valley City","Provo","West Jordan","Orem","Sandy","Ogden","St. George","Layton","Taylorsville","South Jordan","Lehi","Logan","Murray","Draper"],
        "Vermont":        ["Burlington","South Burlington","Rutland","Essex","Colchester"],
        "Virginia":       ["Virginia Beach","Norfolk","Chesapeake","Richmond","Newport News","Alexandria","Hampton","Roanoke","Portsmouth","Suffolk","Lynchburg","Harrisonburg","Charlottesville","Danville","Blacksburg"],
        "Washington":     ["Seattle","Spokane","Tacoma","Vancouver","Bellevue","Kent","Everett","Renton","Yakima","Federal Way","Spokane Valley","Bellingham","Kennewick","Auburn","Pasco","Marysville","Lakewood","Redmond","Shoreline","Richland"],
        "West Virginia":  ["Charleston","Huntington","Morgantown","Parkersburg","Wheeling","Weirton"],
        "Wisconsin":      ["Milwaukee","Madison","Green Bay","Kenosha","Racine","Appleton","Waukesha","Eau Claire","Oshkosh","Janesville","West Allis","La Crosse","Sheboygan","Wauwatosa","Fond du Lac"],
        "Wyoming":        ["Cheyenne","Casper","Laramie","Gillette","Rock Springs"]
    }
    // "United Kingdom": { "England": [...], "Scotland": [...] }
    // "Canada":         { "Ontario": [...], "British Columbia": [...] }
};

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
let lastTouchX   = 0;
let lastTouchY   = 0;

// Active object URLs for the current session — revoked on next startGame
let activeBlobUrl = null;

// place|grid of the board currently on screen (null = none)
let activeGame = null;

const EL = {};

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

let _db = null;  // module-level DB handle — opened once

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
        req.onsuccess  = ({ target }) => { _db = target.result; resolve(_db); };
        req.onerror    = ({ target }) => reject(target.error);
    });
}

async function cacheGet(key) {
    try {
        const db  = await openDB();
        return await new Promise((resolve, reject) => {
            const tx  = db.transaction(IDB_STORE, "readonly");
            const req = tx.objectStore(IDB_STORE).get(key);
            req.onsuccess = ({ target }) => resolve(target.result ?? null);
            req.onerror   = ({ target }) => reject(target.error);
        });
    } catch (e) {
        console.warn("IDB read failed:", e);
        return null;
    }
}

async function cachePut(record) {
    try {
        const db = await openDB();
        await new Promise((resolve, reject) => {
            const tx  = db.transaction(IDB_STORE, "readwrite");
            const req = tx.objectStore(IDB_STORE).put(record);
            req.onsuccess = resolve;
            req.onerror   = ({ target }) => reject(target.error);
        });
        // After writing, enforce LRU ceiling
        evictLRU(db).catch(e => console.warn("LRU eviction failed:", e));
    } catch (e) {
        console.warn("IDB write failed:", e);
    }
}

async function cacheTouch(key) {
    // Update lastUsed without touching the blob — keeps LRU fresh
    try {
        const db  = await openDB();
        const existing = await new Promise((resolve, reject) => {
            const tx  = db.transaction(IDB_STORE, "readonly");
            const req = tx.objectStore(IDB_STORE).get(key);
            req.onsuccess = ({ target }) => resolve(target.result ?? null);
            req.onerror   = ({ target }) => reject(target.error);
        });
        if (existing) {
            existing.lastUsed = Date.now();
            await new Promise((resolve, reject) => {
                const tx  = db.transaction(IDB_STORE, "readwrite");
                const req = tx.objectStore(IDB_STORE).put(existing);
                req.onsuccess = resolve;
                req.onerror   = ({ target }) => reject(target.error);
            });
        }
    } catch (e) {
        console.warn("IDB touch failed:", e);
    }
}

async function evictLRU(db) {
    // Count entries; if over ceiling, delete oldest by lastUsed
    const all = await new Promise((resolve, reject) => {
        const tx  = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).index("lastUsed").getAll();
        req.onsuccess = ({ target }) => resolve(target.result);
        req.onerror   = ({ target }) => reject(target.error);
    });
    if (all.length <= CACHE_MAX_ENTRIES) return;

    // Sort oldest-first and delete the excess
    all.sort((a, b) => a.lastUsed - b.lastUsed);
    const toDelete = all.slice(0, all.length - CACHE_MAX_ENTRIES);
    const tx       = db.transaction(IDB_STORE, "readwrite");
    const store    = tx.objectStore(IDB_STORE);
    toDelete.forEach(rec => store.delete(rec.key));
}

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
//
// Returns a { blobUrl, lat, lon } object.
//
// Decision tree:
//   1. No cache entry           → fetch geocode + map, store, return blob URL
//   2. Cache hit, wrong schema  → treat as miss (schema bump = force-expiry)
//   3. Cache hit, fresh (<6mo)  → return blob URL immediately, touch lastUsed
//   4. Cache hit, stale (6–12mo)→ return blob URL immediately, revalidate in background
//   5. Cache hit, expired (>1yr)→ fetch fresh, overwrite cache, return new blob URL
//
async function resolveMap(city, area, region) {
    const key   = `${region}|${area}|${city}`;
    const entry = await cacheGet(key);
    const now   = Date.now();

    // Helper: fetch geocode + map image, build a fresh cache record
    async function fetchFresh() {
        if (!API_KEY) throw new Error("Missing Geoapify API key: create config.js (see README)");
        const query   = encodeURIComponent(`${city}, ${area}, ${region}`);
        const geoResp = await fetch(
            `https://api.geoapify.com/v1/geocode/search?text=${query}&apiKey=${API_KEY}`
        );
        if (!geoResp.ok) throw new Error("Geocode request failed");
        const geoJson = await geoResp.json();
        if (!geoJson.features?.length) throw new Error(`No geocode results for "${city}"`);
        const { lon, lat } = geoJson.features[0].properties;

        const mapUrl  = buildMapUrl(lon, lat);
        const mapResp = await fetch(mapUrl);
        if (!mapResp.ok) throw new Error("Map image fetch failed");
        const rawBlob  = await mapResp.blob();
        const blob     = await cropBlob(rawBlob);  // strip attribution from bottom

        return { lat, lon, blob };
    }

    // Helper: turn a DB blob record into a usable object URL
    function blobToUrl(rec) {
        return { blobUrl: URL.createObjectURL(rec.blob), lat: rec.lat, lon: rec.lon };
    }

    // No entry, or schema version mismatch (force-expiry)
    if (!entry || entry.schemaVer !== CACHE_SCHEMA_VER) {
        const { lat, lon, blob } = await fetchFresh();
        await cachePut({ key, lat, lon, blob, fetchedAt: now, schemaVer: CACHE_SCHEMA_VER, lastUsed: now });
        return { blobUrl: URL.createObjectURL(blob), lat, lon };
    }

    const age = now - entry.fetchedAt;

    // Fresh — use immediately, no network call
    if (age < CACHE_FRESH_MS) {
        cacheTouch(key);  // async, don't await
        return blobToUrl(entry);
    }

    // Stale — use immediately AND silently refresh in background
    if (age < CACHE_STALE_MS) {
        cacheTouch(key);
        const result = blobToUrl(entry);
        // Background revalidation — doesn't block game start
        fetchFresh().then(({ lat, lon, blob }) => {
            cachePut({ key, lat, lon, blob, fetchedAt: Date.now(), schemaVer: CACHE_SCHEMA_VER, lastUsed: Date.now() });
            console.log(`[cache] Background refresh complete: ${city}`);
        }).catch(e => console.warn(`[cache] Background refresh failed for ${city}:`, e));
        return result;
    }

    // Expired — fetch fresh and block on it (user waits, but it's been >1 year)
    const { lat, lon, blob } = await fetchFresh();
    await cachePut({ key, lat, lon, blob, fetchedAt: now, schemaVer: CACHE_SCHEMA_VER, lastUsed: now });
    return { blobUrl: URL.createObjectURL(blob), lat, lon };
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

function isSolved(city) {
    return !!solvedData[currentRegion]?.[currentArea]?.[city];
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
    EL.nextCityBtn.onclick = nextCity;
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

function refreshDropdownUI() {
    populateAreaDropdown();
    populateCityDropdown();
    updateAreaProgress();
    updateBestDisplay();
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

    // Revoke previous blob URL to free memory
    if (activeBlobUrl) {
        URL.revokeObjectURL(activeBlobUrl);
        activeBlobUrl = null;
    }

    try {
        // Determine cache status for UI indicator BEFORE resolveMap
        const existingEntry = await cacheGet(placeKey());
        const now           = Date.now();
        if (!existingEntry || existingEntry.schemaVer !== CACHE_SCHEMA_VER) {
            setCacheStatus("fetching");
        } else if (now - existingEntry.fetchedAt < CACHE_FRESH_MS) {
            setCacheStatus("cached");
        } else if (now - existingEntry.fetchedAt < CACHE_STALE_MS) {
            setCacheStatus("stale");
        } else {
            setCacheStatus("fetching");
        }

        const { blobUrl } = await resolveMap(currentCity, currentArea, currentRegion);
        activeBlobUrl = blobUrl;

        // Update indicator now that we have the map
        const afterEntry = await cacheGet(placeKey());
        if (afterEntry && Date.now() - afterEntry.fetchedAt < CACHE_FRESH_MS) {
            setCacheStatus("fresh");
        }

        gridSize = parseInt(EL.gridSlider.value);

        // Load or discard session
        let session = null;
        if (forceReset) {
            clearSession();
        } else {
            try {
                const raw = localStorage.getItem(KEY_SESSION(gridSize));
                session   = raw ? JSON.parse(raw) : null;
            } catch { session = null; }
        }

        if (session?.positions?.length !== gridSize * gridSize) session = null;

        moveCount   = session?.moveCount ?? 0;
        lockedCount = 0;
        EL.movesValue.textContent = moveCount;
        EL.winOverlay.classList.remove("animating");
        EL.winOverlay.classList.add("hidden");
        boardRect = null;

        // Clear board
        while (EL.puzzleBoard.firstChild) EL.puzzleBoard.removeChild(EL.puzzleBoard.firstChild);

        const ghost     = document.createElement("div");
        ghost.id        = "ghostCell";
        ghost.className = "ghost-cell";
        EL.puzzleBoard.appendChild(ghost);

        pieces = [];
        const pctSize  = 100 / gridSize;
        const fragment = document.createDocumentFragment();

        for (let i = 0; i < gridSize * gridSize; i++) {
            const cx  = i % gridSize;
            const cy  = Math.floor(i / gridSize);
            const div = document.createElement("div");
            div.className = "piece";
            div.style.cssText =
                `width:${pctSize}%;height:${pctSize}%;` +
                `background-image:url(${blobUrl});` +
                `background-size:${gridSize * 100}%;` +
                `background-position:` +
                `${(gridSize > 1 ? cx / (gridSize - 1) : 0) * 100}% ` +
                `${(gridSize > 1 ? cy / (gridSize - 1) : 0) * 100}%;`;
            const p = { el: div, cx, cy, currX: -1, currY: -1, isLocked: false };
            div.addEventListener("mousedown",  (e) => onDragStart(e, p));
            div.addEventListener("touchstart", (e) => onTouchStart(e, p), { passive: false });
            pieces.push(p);
            fragment.appendChild(div);
        }
        EL.puzzleBoard.appendChild(fragment);

        if (session) {
            session.positions.forEach((pos, idx) => {
                placePiece(pieces[idx], pos.currX, pos.currY);
                if (pos.isLocked) lockPiece(pieces[idx]);
            });
        } else {
            shufflePieces();
        }

        activeGame = `${placeKey()}|${gridSize}`;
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
    const ghost = document.getElementById("ghostCell");
    if (!ghost) return;
    const pct = 100 / gridSize;
    ghost.style.left   = `${gx * pct}%`;
    ghost.style.top    = `${gy * pct}%`;
    ghost.style.width  = `${pct}%`;
    ghost.style.height = `${pct}%`;
    ghost.classList.add("active");
}

function hideGhost() {
    document.getElementById("ghostCell")?.classList.remove("active");
}

// ── MOUSE DRAG ────────────────────────────────────────────────
function onDragStart(e, p) {
    if (p.isLocked) return;
    e.preventDefault();
    draggedPiece = p;
    p.el.classList.add("dragging");
    p.el.style.willChange = "left, top";

    boardRect = EL.puzzleBoard.getBoundingClientRect();
    dragOffX  = e.clientX - p.el.getBoundingClientRect().left;
    dragOffY  = e.clientY - p.el.getBoundingClientRect().top;

    document.addEventListener("mousemove", onMouseDrag);
    document.addEventListener("mouseup",   onMouseDragEnd);
}

function onMouseDrag(e) {
    if (!draggedPiece) return;
    const b = getBoardRect();
    draggedPiece.el.style.left = `${e.clientX - b.left - dragOffX}px`;
    draggedPiece.el.style.top  = `${e.clientY - b.top  - dragOffY}px`;
    const pSize = b.width / gridSize;
    showGhost(
        clampGrid(Math.round((e.clientX - b.left - dragOffX) / pSize)),
        clampGrid(Math.round((e.clientY - b.top  - dragOffY) / pSize))
    );
}

function onMouseDragEnd(e) {
    document.removeEventListener("mousemove", onMouseDrag);
    document.removeEventListener("mouseup",   onMouseDragEnd);
    if (!draggedPiece) return;
    const b = getBoardRect(), pSize = b.width / gridSize;
    commitDrop(
        clampGrid(Math.round((e.clientX - b.left - dragOffX) / pSize)),
        clampGrid(Math.round((e.clientY - b.top  - dragOffY) / pSize))
    );
}

// ── TOUCH DRAG ────────────────────────────────────────────────
function onTouchStart(e, p) {
    if (p.isLocked) return;
    e.preventDefault();
    draggedPiece = p;
    p.el.classList.add("dragging");
    p.el.style.willChange = "left, top";

    boardRect = EL.puzzleBoard.getBoundingClientRect();
    const touch = e.touches[0];
    dragOffX   = touch.clientX - p.el.getBoundingClientRect().left;
    dragOffY   = touch.clientY - p.el.getBoundingClientRect().top;
    lastTouchX = touch.clientX;
    lastTouchY = touch.clientY;

    document.addEventListener("touchmove",   onTouchDrag,    { passive: false });
    document.addEventListener("touchend",    onTouchDragEnd, { passive: false });
    document.addEventListener("touchcancel", onTouchCancel,  { passive: false });
}

function onTouchDrag(e) {
    if (!draggedPiece) return;
    e.preventDefault();
    const touch = e.touches[0];
    lastTouchX  = touch.clientX;
    lastTouchY  = touch.clientY;
    const b     = getBoardRect();
    draggedPiece.el.style.left = `${touch.clientX - b.left - dragOffX}px`;
    draggedPiece.el.style.top  = `${touch.clientY - b.top  - dragOffY}px`;
    const pSize = b.width / gridSize;
    showGhost(
        clampGrid(Math.round((touch.clientX - b.left - dragOffX) / pSize)),
        clampGrid(Math.round((touch.clientY - b.top  - dragOffY) / pSize))
    );
}

function onTouchDragEnd(e) {
    document.removeEventListener("touchmove",   onTouchDrag);
    document.removeEventListener("touchend",    onTouchDragEnd);
    document.removeEventListener("touchcancel", onTouchCancel);
    if (!draggedPiece) return;
    const touch = e.changedTouches[0];
    const b = getBoardRect(), pSize = b.width / gridSize;
    commitDrop(
        clampGrid(Math.round((touch.clientX - b.left - dragOffX) / pSize)),
        clampGrid(Math.round((touch.clientY - b.top  - dragOffY) / pSize))
    );
}

function onTouchCancel() {
    document.removeEventListener("touchmove",   onTouchDrag);
    document.removeEventListener("touchend",    onTouchDragEnd);
    document.removeEventListener("touchcancel", onTouchCancel);
    if (!draggedPiece) return;
    const b = getBoardRect(), pSize = b.width / gridSize;
    commitDrop(
        clampGrid(Math.round((lastTouchX - b.left - dragOffX) / pSize)),
        clampGrid(Math.round((lastTouchY - b.top  - dragOffY) / pSize))
    );
}

// ── SHARED DROP LOGIC ─────────────────────────────────────────
function commitDrop(gx, gy) {
    hideGhost();
    draggedPiece.el.classList.remove("dragging");
    draggedPiece.el.style.willChange = "";

    const oldX   = draggedPiece.currX;
    const oldY   = draggedPiece.currY;
    const target = pieces.find(p => p.currX === gx && p.currY === gy && p !== draggedPiece);

    if (target?.isLocked) {
        placePiece(draggedPiece, oldX, oldY);
    } else if (gx !== oldX || gy !== oldY) {
        moveCount++;
        EL.movesValue.textContent = moveCount;
        if (target) { placePiece(target, oldX, oldY); checkLock(target); }
        placePiece(draggedPiece, gx, gy);
        checkLock(draggedPiece);
    } else {
        placePiece(draggedPiece, oldX, oldY);
    }

    draggedPiece = null;
    updatePuzzleProgress();
    saveSession();
    if (lockedCount === pieces.length) showWin();
}

function clampGrid(v) { return Math.max(0, Math.min(gridSize - 1, v)); }

// ── WIN ───────────────────────────────────────────────────────
function showWin() {
    setTimeout(() => {
        clearSession();
        markSolved(currentRegion, currentArea, currentCity, gridSize);
        updateAreaProgress();
        populateCityDropdown();
        populateAreaDropdown();

        const isNewBest = updateBest(gridSize, moveCount);
        const best      = getBest(gridSize);

        EL.finalMoves.textContent     = moveCount;
        EL.finalBest.textContent      = best ?? moveCount;
        EL.citySolvedName.textContent =
            `${currentCity} — ${currentArea} (${gridSize}×${gridSize})`;
        EL.newBestBanner.classList.toggle("hidden", !isNewBest);

        EL.winOverlay.classList.remove("hidden", "animating");
        void EL.winOverlay.offsetWidth;
        EL.winOverlay.classList.add("animating");

        updateBestDisplay();
    }, 400);
}

// ── NEXT CITY ─────────────────────────────────────────────────
function nextCity() {
    const cities       = GEO_DB[currentRegion]?.[currentArea] ?? [];
    const nextUnsolved = cities.find(c => !solvedData[currentRegion]?.[currentArea]?.[c]);
    if (nextUnsolved) {
        currentCity = nextUnsolved;
        EL.citySelect.value = currentCity;
        saveUIState();
        updateBestDisplay();
        startGame(false);
    } else {
        EL.winOverlay.classList.add("hidden");
        alert(`All cities in ${currentArea} cleared! Choose a new area.`);
    }
}

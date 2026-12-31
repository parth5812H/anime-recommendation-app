const API = "https://api.tenrai.org/v1";
const resultsEl = document.getElementById("results");
const statusEl = document.getElementById("status");
const paginationEl = document.getElementById("pagination");
const hideWatchedEl = document.getElementById("hideWatched");
const searchInput = document.getElementById("searchInput");

let currentUrl = "";
let currentPage = 1;
let hasNextPage = false;
let totalPages = 1;
let currentItems = [];
// v69 state (declared early: setMode runs at first load)
let lastBrowse = {type: "mode", mode: "season", query: ""};
const observerFilters = {year: "", minScore: 0, sort: "default"};
let sharedListIds = [];

const watched = new Set(JSON.parse(localStorage.getItem("watchedAnime") || "[]"));
const watching = new Set(JSON.parse(localStorage.getItem("watchingAnime") || "[]"));
const favourites = new Set(JSON.parse(localStorage.getItem("favouriteAnime") || "[]"));
// v61: one canonical count source. Older/imported data can leave entries in
// a *Data map whose id is missing from the id list (or vice versa), which
// made the header count (id set) disagree with the list heading (data map).
// Membership is the union of both, so nothing the user saved is dropped and
// header, drawer and heading always read the same set size.
// v63: reconcile runs only at load / login merge for that legacy mismatch,
// and it now persists the cleaned data map too. Removal deletes BOTH the id
// and the data entry (see deleteListEntry), so reconcile is a no-op after a
// removal and can never resurrect an intentionally removed anime. The old
// resurrection came from the cloud: saveToCloud used Firestore merge:true,
// which deep-merges maps, so a deleted data-map key survived in the cloud
// doc, mergeFromCloud copied it back, and reconcile unioned it into the set.
function readStoredMap(key){
  try { return JSON.parse(localStorage.getItem(key) || "{}") || {}; }
  catch { return {}; }
}
function reconcileListMembership(set, idsKey, dataKey){
  const data = readStoredMap(dataKey);
  Object.entries(data).forEach(([k, item]) => {
    const id = Number(item?.mal_id) || Number(k);
    if (id) set.add(id);
  });
  // normalise ids to numbers so set.has(mal_id) always matches
  [...set].forEach(id => { const n = Number(id); if (n !== id) { set.delete(id); set.add(n); } });
  // persist the cleaned pair: data map re-keyed by mal_id, only member ids,
  // so ids and data can never disagree again after this point
  const cleaned = {};
  Object.entries(data).forEach(([k, item]) => {
    const id = Number(item?.mal_id) || Number(k);
    if (id && set.has(id) && !cleaned[id]) cleaned[id] = {...item, mal_id: id};
  });
  localStorage.setItem(idsKey, JSON.stringify([...set]));
  localStorage.setItem(dataKey, JSON.stringify(cleaned));
  return set;
}
// Remove one anime from a list completely: id set, data map and localStorage.
// Callers schedule the cloud save (full overwrite, see saveToCloud).
// v71: any Watched/Favourites change makes For You recommendations stale.
function invalidateForYouCache(){
  try { localStorage.removeItem("observerForYouCache"); } catch { /* optional */ }
}
function deleteListEntry(set, idsKey, dataKey, id){
  const n = Number(id);
  if (idsKey === "watchedAnime" || idsKey === "favouriteAnime") invalidateForYouCache();
  set.delete(n);
  const data = readStoredMap(dataKey);
  delete data[n];
  localStorage.setItem(idsKey, JSON.stringify([...set]));
  localStorage.setItem(dataKey, JSON.stringify(data));
}
function removeWatchedEntry(id){ deleteListEntry(watched, "watchedAnime", "watchedAnimeData", id); }
function removeWatchingEntry(id){ deleteListEntry(watching, "watchingAnime", "watchingAnimeData", id); }
function removeFavouriteEntry(id){ deleteListEntry(favourites, "favouriteAnime", "favouriteAnimeData", id); }
// Watched and Currently Watching are mutually exclusive. An anime present in
// both (old data / cross-device merge) is still being watched — it has
// episode progress — so Watching wins and the Watched entry is dropped.
function enforceWatchingWatchedExclusivity(){
  let changed = false;
  watching.forEach(id => {
    if (watched.has(id)) { removeWatchedEntry(id); changed = true; }
  });
  return changed;
}
// Keep only data entries whose id is a known member. Used on cloud data at
// login merge so stale cloud entries (deleted anime whose data key survived
// the old merge:true saves, id no longer in the cloud id list) are dropped
// instead of being unioned back to life by reconcile.
function filterDataMap(map, allowedIds){
  const out = {};
  for (const [k, item] of Object.entries(map || {})) {
    const id = Number(item?.mal_id) || Number(k);
    if (id && allowedIds.has(id)) out[id] = item;
  }
  return out;
}
function personalListItems(set, data){
  const seen = new Set();
  return Object.values(data || {}).filter(a => {
    const id = Number(a?.mal_id);
    if (!id || !set.has(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}
reconcileListMembership(watched, "watchedAnime", "watchedAnimeData");
reconcileListMembership(watching, "watchingAnime", "watchingAnimeData");
reconcileListMembership(favourites, "favouriteAnime", "favouriteAnimeData");
enforceWatchingWatchedExclusivity();
let currentView = "browse";

const modes = {
  season: () => `${API}/seasons/now?sfw=true&limit=24`,
  upcoming: () => `${API}/seasons/upcoming?sfw=true&limit=24`,
  top: () => `${API}/top/anime?sfw=true&limit=24`,
  popular: () => `${API}/top/anime?filter=bypopularity&sfw=true&limit=24`,
  isekai: () => `${API}/anime?genres=62&order_by=score&sort=desc&sfw=true&limit=24`,
  action: () => `${API}/anime?genres=1&order_by=score&sort=desc&sfw=true&limit=24`,
  romcom: () => `${API}/anime?genres=22,4&order_by=score&sort=desc&sfw=true&limit=24`,
  dark: () => `${API}/anime?genres=14&order_by=score&sort=desc&sfw=true&limit=24`,
  ecchi: () => `${API}/anime?genres=9&order_by=score&sort=desc&limit=24`,
  harem: () => `${API}/anime?genres=35&order_by=score&sort=desc&limit=24`
};

function saveWatched() {
  invalidateForYouCache();
  localStorage.setItem("watchedAnime", JSON.stringify([...watched]));
  scheduleCloudSave();
}
function saveFavourites() {
  invalidateForYouCache();
  localStorage.setItem("favouriteAnime", JSON.stringify([...favourites]));
  scheduleCloudSave();
}
function saveWatching() {
  localStorage.setItem("watchingAnime", JSON.stringify([...watching]));
  scheduleCloudSave();
}
const watchingData = () => JSON.parse(localStorage.getItem("watchingAnimeData") || "{}");
function saveWatchingData(a, currentEpisode){
  const d = watchingData();
  if (watching.has(a.mal_id)) {
    const prevEp = Number(d[a.mal_id]?.currentEpisode) || 0;
    d[a.mal_id] = {...pruneAnime(a),
      currentEpisode: currentEpisode === undefined ? prevEp : Math.max(0, Math.floor(currentEpisode) || 0)};
  } else delete d[a.mal_id];
  localStorage.setItem("watchingAnimeData", JSON.stringify(d));
  scheduleCloudSave();
}
function currentEpisodeOf(id){
  const ep = Number(watchingData()[id]?.currentEpisode);
  return Number.isFinite(ep) && ep > 0 ? Math.floor(ep) : 0;
}
const favouriteData = () => JSON.parse(localStorage.getItem("favouriteAnimeData") || "{}");
function saveFavouriteData(a){
  const d = favouriteData();
  if (favourites.has(a.mal_id)) d[a.mal_id] = a; else delete d[a.mal_id];
  localStorage.setItem("favouriteAnimeData", JSON.stringify(d));
  scheduleCloudSave();
}
function updateDrawerCount(id, n){
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = n ? String(n) : "";
  el.hidden = !n;
}
// v59: live progress stats in the header centre
// v60: counts slide (old up/out, new in from below on increase; reverse on decrease)
function animateProgressCount(el, count){
  const next = String(count);
  const prev = el.dataset.value;
  el.dataset.value = next;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (prev === undefined || prev === next || reduced) {
    if (el._countTimer) { clearTimeout(el._countTimer); el._countTimer = null; }
    el.textContent = next;
    el.style.width = "";
    return;
  }
  const increasing = count > Number(prev);
  if (el._countTimer) clearTimeout(el._countTimer);
  el.style.width = Math.max(prev.length, next.length) + "ch";
  const roll = document.createElement("span");
  roll.className = "count-roll";
  const makeValue = text => {
    const v = document.createElement("span");
    v.className = "count-value";
    v.textContent = text;
    return v;
  };
  if (increasing) {
    roll.append(makeValue(prev), makeValue(next));
    roll.style.transform = "translateY(0)";
  } else {
    roll.append(makeValue(next), makeValue(prev));
    roll.style.transform = "translateY(-1.18em)";
  }
  el.replaceChildren(roll);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    roll.style.transform = increasing ? "translateY(-1.18em)" : "translateY(0)";
  }));
  el._countTimer = setTimeout(() => {
    el._countTimer = null;
    if (el.dataset.value === next) { el.textContent = next; el.style.width = ""; }
  }, 480);
  const btn = el.closest(".progress-stat");
  if (btn) {
    btn.classList.remove("stat-pulse");
    void btn.offsetWidth;
    btn.classList.add("stat-pulse");
    const pill = btn.closest(".progress-stats");
    if (pill) {
      pill.classList.remove("pill-pulse");
      void pill.offsetWidth;
      pill.classList.add("pill-pulse");
    }
  }
}
function updateProgressStats(){
  const values = [
    ["headerWatchedCount", watched.size, "Watched"],
    ["headerWatchingCount", watching.size, "Watching"],
    ["headerFavCount", favourites.size, "Favourites"]
  ];
  values.forEach(([id, count, label]) => {
    const el = document.getElementById(id);
    if (!el) return;
    animateProgressCount(el, count);
    const btn = el.closest(".progress-stat");
    if (btn) {
      btn.setAttribute("aria-label", `Open ${label} list, ${count} anime`);
      btn.title = `${count} ${label}`;
    }
  });
}
function updateWatchedBtn(){ updateDrawerCount("watchedCount", watched.size); updateProgressStats(); }
function updateWatchingBtn(){ updateDrawerCount("watchingCount", watching.size); updateProgressStats(); }
function updateFavBtn(){ updateDrawerCount("favCount", favourites.size); updateProgressStats(); }
document.querySelectorAll("[data-progress-list]").forEach(btn => {
  btn.addEventListener("click", () => {
    document.getElementById(btn.dataset.progressList)?.click();
  });
});

// v57: small toast + auto-move a finished anime from Watching to Watched
let toastTimer = null;
function showToast(message){
  let el = document.getElementById("observerToast");
  if (!el) {
    el = document.createElement("div");
    el.id = "observerToast";
    el.className = "observer-toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}
function moveWatchingToWatched(anime){
  const id = Number(anime?.mal_id);
  if (!id || !watching.has(id)) return false;
  const stored = watchingData()[id];
  const item = anime && anime.title ? anime : (stored || anime);
  watching.delete(id);
  const wd = watchingData();
  delete wd[id];
  localStorage.setItem("watchingAnimeData", JSON.stringify(wd));
  saveWatching();
  watched.add(id);
  if (item) {
    const copy = {...pruneAnime(item)};
    delete copy.currentEpisode;
    saveWatchedData(copy);
  }
  saveWatched();
  updateWatchingBtn();
  updateWatchedBtn();
  const title = item?.title_english || item?.title || "Anime";
  showToast(`Moved to Watched: ${title}`);
  return true;
}
function setDrawerActive(id){
  document.querySelectorAll(".drawer-nav .drawer-item").forEach(b => {
    const on = b.id === id;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current");
  });
}

// Skeleton handoff: shimmering placeholder cards while loading
function showSkeletons(count = 8, append = false){
  const sk = Array.from({length: count}, () => `<article class="card skeleton-card" aria-hidden="true">
      <div class="sk sk-img"></div>
      <div class="card-body">
        <div class="sk-tags"><div class="sk sk-tag"></div><div class="sk sk-tag"></div></div>
        <div class="sk sk-line sk-title"></div>
        <div class="sk sk-line sk-short"></div>
        <div class="sk sk-line"></div>
        <div class="sk sk-line" style="width:85%"></div>
      </div>
    </article>`).join("");
  if (append) resultsEl.insertAdjacentHTML("beforeend", sk);
  else resultsEl.innerHTML = sk;
  resultsEl.classList.remove("handoff");
}

function escapeHtml(text = "") {
  return text.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}


// Pagination bar: < 1 2 3 4 ... 24 > 
function pageWindow(current, total) {
  if (total <= 7) return Array.from({length: total}, (_, i) => i + 1);
  if (current <= 3) return [1, 2, 3, 4, "\u2026", total];
  if (current >= total - 2) return [1, "\u2026", total - 3, total - 2, total - 1, total];
  return [1, "\u2026", current - 1, current, current + 1, "\u2026", total];
}
function renderPagination() {
  if (!paginationEl) return;
  if (currentView !== "browse" || totalPages <= 1) {
    paginationEl.hidden = true;
    paginationEl.innerHTML = "";
    return;
  }
  const btn = (label, page, opts = {}) =>
    `<button type="button" class="page-btn${opts.active ? " active" : ""}" data-page="${page}"` +
    `${opts.disabled ? " disabled" : ""}${opts.active ? ' aria-current="page"' : ""}` +
    `${opts.label ? ` aria-label="${opts.label}"` : ""}>${label}</button>`;
  const parts = [btn("\u2039", currentPage - 1, {disabled: currentPage <= 1, label: "Previous page"})];
  for (const item of pageWindow(currentPage, totalPages)) {
    parts.push(item === "\u2026"
      ? '<span class="page-ellipsis" aria-hidden="true">\u2026</span>'
      : btn(item, item, {active: item === currentPage, label: `Page ${item}`}));
  }
  parts.push(btn("\u203a", currentPage + 1, {disabled: currentPage >= totalPages, label: "Next page"}));
  paginationEl.innerHTML = parts.join("");
  paginationEl.hidden = false;
}
if (paginationEl) {
  paginationEl.addEventListener("click", e => {
    const b = e.target.closest("button[data-page]");
    if (!b || b.disabled) return;
    const page = Number(b.dataset.page);
    if (!page || page === currentPage || page < 1 || page > totalPages) return;
    load(currentUrl, page).then(() => {
      const y = resultsEl.getBoundingClientRect().top + window.scrollY - 90;
      window.scrollTo({top: Math.max(y, 0), behavior: "smooth"});
    });
  });
}

// v62: full anime name in a bottom-left status bar on card hover
// (like the browser/Anikoto link preview), plus native title tooltips.
const hoverStatusEl = document.createElement("div");
hoverStatusEl.className = "hover-status-bar";
hoverStatusEl.setAttribute("aria-hidden", "true");
document.body.appendChild(hoverStatusEl);
const hoverCapable = window.matchMedia("(hover: hover) and (pointer: fine)");
function hideHoverStatus() { hoverStatusEl.classList.remove("show"); }
if (resultsEl) {
  resultsEl.addEventListener("mouseover", e => {
    if (!hoverCapable.matches) return;
    const card = e.target.closest(".card[data-full-title]");
    if (!card) { hideHoverStatus(); return; }
    hoverStatusEl.textContent = card.dataset.fullTitle || "";
    hoverStatusEl.classList.add("show");
  });
  resultsEl.addEventListener("mouseleave", hideHoverStatus);
  resultsEl.addEventListener("mouseout", e => {
    const card = e.target.closest(".card[data-full-title]");
    if (card && !card.contains(e.relatedTarget)) hideHoverStatus();
  });
}
window.addEventListener("scroll", hideHoverStatus, {passive: true});

function render() {
  const hide = hideWatchedEl.checked;
  let items = currentItems.filter(a => !hide || !watched.has(a.mal_id));
  if (window.__observerV69) items = window.__observerV69.applyFilters(items);
  resultsEl.classList.add("handoff");
  resultsEl.innerHTML = items.map((a, idx) => {
    const title = a.title_english || a.title;
    const img = a.images?.jpg?.large_image_url || a.images?.jpg?.image_url || "";
    const genres = [...(a.genres || []), ...(a.themes || [])].slice(0, 3)
      .map(g => `<span class="tag">${escapeHtml(g.name)}</span>`).join("");
    const synopsis = a.synopsis ? escapeHtml(a.synopsis.slice(0, 180)) + "..." : "No synopsis available yet.";
    const isWatched = watched.has(a.mal_id);
    const isWatching = watching.has(a.mal_id);
    const isFav = favourites.has(a.mal_id);
    const curEp = isWatching ? currentEpisodeOf(a.mal_id) : 0;
    const totalEp = Number(a.episodes) > 0 ? Number(a.episodes) : null;
    const heartPath = "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z";
    return `<article class="card" data-full-title="${escapeHtml(title)}" style="animation-delay:${Math.min(idx, 11) * 45}ms">
      <button class="fav-btn ${isFav ? "faved" : ""}" data-fav-id="${a.mal_id}" aria-label="${isFav ? "Remove from favourites" : "Add to favourites"}" title="${isFav ? "Remove from favourites" : "Add to favourites"}">
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <defs><clipPath id="heartClip-${a.mal_id}"><path d="${heartPath}"/></clipPath></defs>
          <g clip-path="url(#heartClip-${a.mal_id})">
            <path class="liquid" d="M-4 25 Q 0 21.5 4 25 T 12 25 T 20 25 T 28 25 V 50 H -4 Z" fill="#ec4899"/>
          </g>
          <path class="heart-outline" d="${heartPath}"/>
        </svg>
      </button>
      ${img ? `<img src="${img}" alt="${escapeHtml(title)} poster" title="${escapeHtml(title)}" loading="lazy">` : ""}
      <div class="card-body">
        <div>${genres}</div>
        <h2 title="${escapeHtml(title)}">${escapeHtml(title)}</h2>
        ${a._reason ? `<p class="reason-line">${escapeHtml(a._reason)}</p>` : ""}
        <p class="meta">⭐ ${a.score ?? "N/A"} · ${a.year ?? a.aired?.prop?.from?.year ?? "TBA"} · ${a.episodes ?? "?"} episodes</p>
        <p class="synopsis">${synopsis}</p>
        <a href="${a.url}" target="_blank" rel="noopener">View on MyAnimeList</a>
        <div class="card-actions">
          <button class="watched-btn ${isWatched ? "done" : ""}" data-id="${a.mal_id}">
            ${isWatched ? "✅ Watched" : "Mark as Watched"}
          </button>
          <button class="watching-btn ${isWatching ? "active-watching" : ""}" data-watching-id="${a.mal_id}" aria-pressed="${isWatching}" title="${isWatching ? "Remove from Currently Watching" : "Add to Currently Watching"}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
            <span>Watching</span>
          </button>
        </div>
        ${isWatching ? `<div class="episode-progress" data-ep-progress="${a.mal_id}">
          <button type="button" class="ep-btn" data-ep-change="-1" data-id="${a.mal_id}" aria-label="One episode less" ${curEp <= 0 ? "disabled" : ""}>−</button>
          <span class="ep-label">Ep <strong data-ep-value>${curEp}</strong> / ${totalEp ?? "?"}</span>
          <button type="button" class="ep-btn" data-ep-change="1" data-id="${a.mal_id}" aria-label="One episode more" ${totalEp !== null && curEp >= totalEp ? "disabled" : ""}>+</button>
        </div>` : ""}
      </div>
    </article>`;
  }).join("") || "<p>No anime found. Try another search.</p>";

  document.querySelectorAll(".watched-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.id);
      const found = currentItems.find(a => a.mal_id === id);
      if (watched.has(id)) {
        // removal deletes id AND data, so it cannot come back on reload/login
        removeWatchedEntry(id);
      } else {
        watched.add(id);
        saveWatched();
        if (found) saveWatchedData(found);
        // mutually exclusive: finished means no longer Currently Watching
        if (watching.has(id)) removeWatchingEntry(id);
      }
      saveWatched();
      saveWatching();
      updateWatchedBtn();
      updateWatchingBtn();
      if (currentView === "watched") {
        currentItems = personalListItems(watched, watchedData());
        statusEl.textContent = watched.size
          ? `✅ Your Watched List — ${watched.size} anime`
          : "Your watched list is empty. Mark some anime as Watched first.";
      } else if (currentView === "watching") {
        showWatching();
        return;
      }
      render();
    });
  });
  document.querySelectorAll(".watching-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.watchingId);
      const found = currentItems.find(a => a.mal_id === id);
      if (watching.has(id)) {
        removeWatchingEntry(id);
      } else {
        watching.add(id);
        saveWatching();
        if (found) saveWatchingData(found);
        // mutually exclusive: still watching means not Watched yet
        if (watched.has(id)) removeWatchedEntry(id);
      }
      saveWatching();
      saveWatched();
      updateWatchingBtn();
      updateWatchedBtn();
      if (currentView === "watching") showWatching();
      else if (currentView === "watched") {
        currentItems = personalListItems(watched, watchedData());
        statusEl.textContent = watched.size
          ? `✅ Your Watched List — ${watched.size} anime`
          : "Your watched list is empty. Mark some anime as Watched first.";
        render();
      } else render();
    });
  });
  document.querySelectorAll(".ep-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.id);
      const delta = Number(btn.dataset.epChange) || 0;
      const found = currentItems.find(a => a.mal_id === id);
      const total = Number(found?.episodes) > 0 ? Number(found.episodes) : null;
      let ep = currentEpisodeOf(id) + delta;
      ep = Math.max(0, total !== null ? Math.min(ep, total) : ep);
      const d = watchingData();
      if (d[id]) d[id] = {...d[id], currentEpisode: ep};
      else if (found) d[id] = {...pruneAnime(found), currentEpisode: ep};
      localStorage.setItem("watchingAnimeData", JSON.stringify(d));
      scheduleCloudSave();
      if (total !== null && ep >= total) {
        moveWatchingToWatched(found || d[id]);
        if (currentView === "watching") showWatching(); else render();
        return;
      }
      const row = btn.closest(".episode-progress");
      if (row) {
        row.querySelector("[data-ep-value]").textContent = ep;
        row.querySelector('[data-ep-change="-1"]').disabled = ep <= 0;
        row.querySelector('[data-ep-change="1"]').disabled = total !== null && ep >= total;
      }
    });
  });
  document.querySelectorAll(".fav-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.favId);
      const nowFav = !favourites.has(id);
      const found = currentItems.find(a => a.mal_id === id);
      if (nowFav) {
        favourites.add(id);
        saveFavourites();
        if (found) saveFavouriteData(found);
      } else {
        removeFavouriteEntry(id);
      }
      saveFavourites();
      btn.classList.toggle("faved", nowFav);
      btn.classList.remove("pop"); void btn.offsetWidth; btn.classList.add("pop");
      btn.setAttribute("aria-label", nowFav ? "Remove from favourites" : "Add to favourites");
      updateFavBtn();
      if (!nowFav && currentView === "favourites") {
        // let the liquid drain, then hand off to the updated list
        setTimeout(() => showFavourites(), 700);
      }
    });
  });
  renderPagination();
  if (window.__observerV69) window.__observerV69.updateShareBar();
}

// v65: only the latest browse request may render. Rapid category taps
// raced each other — a slower earlier fetch resolving last overwrote the
// newer category, so the switch looked like it never happened.
let browseRequestId = 0;
async function load(url, page = 1) {
  const reqId = ++browseRequestId;
  statusEl.textContent = "";
  if (paginationEl) paginationEl.hidden = true;
  setForYouRefreshing(true);
  showSkeletons(8);
  try {
    const joiner = url.includes("?") ? "&" : "?";
    const res = await fetch(`${url}${joiner}page=${page}`);
    if (!res.ok) throw new Error("API error " + res.status);
    const json = await res.json();
    if (reqId !== browseRequestId) return; // superseded by a newer tap
    const data = Array.isArray(json.data) ? json.data : [json.data];
    currentItems = data;
    currentPage = json.pagination?.current_page || page;
    hasNextPage = Boolean(json.pagination?.has_next_page);
    totalPages = json.pagination?.last_visible_page || (hasNextPage ? page + 1 : page);
    const total = json.pagination?.items?.total;
    statusEl.textContent = total
      ? `Page ${currentPage} of ${totalPages} \u00b7 ${total.toLocaleString()} anime`
      : `Showing ${currentItems.length} anime.`;
    render();
  } catch (err) {
    if (reqId !== browseRequestId) return; // a newer tap owns the screen
    resultsEl.innerHTML = "";
    totalPages = 1;
    if (paginationEl) { paginationEl.hidden = true; paginationEl.innerHTML = ""; }
    statusEl.textContent = "Could not load anime right now. Please wait a few seconds and try again.";
    console.error(err);
  }
}


// Popular anime with official English dubs (MyAnimeList IDs)
const DUB_IDS = [16498,5114,1535,9253,11061,30276,40748,38000,31964,21,20,1735,813,23755,28977,20583,9919,1575,30,199,13601,9989,11757,21881,30831,35760,38691,40028,4224,6702,34572,31240,37521,39535,48661,52991,52299,44511,47778,41467,50265,47917,51179,49387,48583,52034,51009,54898];
let dubCache = null;
async function loadDub() {
  const reqId = ++browseRequestId;
  statusEl.textContent = "";
  showSkeletons(8);
  try {
    if (!dubCache) {
      const results = [];
      for (let i = 0; i < DUB_IDS.length; i += 8) {
        const batch = DUB_IDS.slice(i, i + 8);
        const items = await Promise.all(batch.map(async id => {
          const res = await fetch(`${API}/anime/${id}`);
          if (!res.ok) return null;
          const json = await res.json();
          return json.data;
        }));
        results.push(...items.filter(Boolean));
      }
      dubCache = results;
    }
    if (reqId !== browseRequestId) return; // superseded by a newer tap
    currentItems = dubCache;
    hasNextPage = false;
    totalPages = 1;
    statusEl.textContent = `Showing ${currentItems.length} popular anime with English dub.`;
    render();
  } catch (err) {
    if (reqId !== browseRequestId) return;
    resultsEl.innerHTML = "";
    statusEl.textContent = "Could not load English dub anime right now. Please try again.";
    console.error(err);
  }
}

// Gliding tab: sliding pill indicator behind the active category button
const moodsEl = document.querySelector(".moods");
const glidePill = document.createElement("span");
glidePill.className = "glide-pill";
glidePill.setAttribute("aria-hidden", "true");
moodsEl.prepend(glidePill);

let glidePlaced = false;
function moveGlide(btn, animate = true) {
  if (!btn) { glidePill.style.opacity = "0"; return; }
  if (!glidePlaced) { animate = false; glidePlaced = true; }
  if (!animate) glidePill.classList.add("no-anim");
  const catColor = getComputedStyle(btn).getPropertyValue("--cat-color").trim();
  if (catColor) glidePill.style.setProperty("--glide-color", catColor);
  glidePill.style.width = btn.offsetWidth + "px";
  glidePill.style.height = btn.offsetHeight + "px";
  glidePill.style.transform = `translate(${btn.offsetLeft}px, ${btn.offsetTop}px)`;
  glidePill.style.opacity = "1";
  if (!animate) requestAnimationFrame(() => glidePill.classList.remove("no-anim"));
}
function hideGlide() { glidePill.style.opacity = "0"; }
function syncGlide() {
  moveGlide(document.querySelector(".moods button.active"), false);
}
window.addEventListener("resize", syncGlide);
window.addEventListener("load", syncGlide);

function setMode(mode, btn) {
  currentView = "browse";
  lastBrowse = {type: "random", mode: "", query: ""};
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  document.getElementById("randomBtn")?.classList.remove("active");
  if (btn) btn.classList.add("active");
  moveGlide(btn);
  if (mode === "foryou") { lastBrowse = {type: "foryou", mode, query: ""}; loadForYou(); return; }
  if (mode === "dub") { lastBrowse = {type: "dub", mode, query: ""}; loadDub(); return; }
  lastBrowse = {type: "mode", mode, query: ""};
  currentUrl = window.__observerV69 ? window.__observerV69.filteredUrl(modes[mode]()) : modes[mode]();
  load(currentUrl, 1);
}

document.querySelectorAll("button[data-mode]").forEach(btn => {
  btn.addEventListener("click", () => setMode(btn.dataset.mode, btn));
});

function doSearch() {
  currentView = "browse";
  const q = searchInput.value.trim();
  if (!q) return;
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  document.getElementById("randomBtn")?.classList.remove("active");
  hideGlide();
  lastBrowse = {type: "search", mode: "", query: q};
  currentUrl = `${API}/anime?q=${encodeURIComponent(q)}&order_by=score&sort=desc&sfw=true&limit=24`;
  if (window.__observerV69) currentUrl = window.__observerV69.filteredUrl(currentUrl);
  load(currentUrl, 1);
}
// Enter submits through the search form below.
const searchWrap = document.getElementById("searchWrap");
// Keep the anime search readonly until the user actually interacts with it.
// Some browsers/password managers otherwise autofill a saved email into the
// first visible text-like field on page load, despite autocomplete="off".
const unlockSearchInput = () => searchInput.removeAttribute("readonly");
["pointerdown", "touchstart", "focus"].forEach(eventName =>
  searchInput.addEventListener(eventName, unlockSearchInput, { passive: true }));
searchWrap.addEventListener("submit", e => { e.preventDefault(); doSearch(); });
const clearAutofilledSearchEmail = () => {
  if (document.activeElement !== searchInput && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(searchInput.value.trim())) {
    searchInput.value = "";
    searchWrap.classList.remove("has-value");
  }
};
clearAutofilledSearchEmail();
window.addEventListener("load", () => {
  clearAutofilledSearchEmail();
  setTimeout(clearAutofilledSearchEmail, 300);
  setTimeout(clearAutofilledSearchEmail, 1000);
});
const syncSearchPlaceholder = () => searchWrap.classList.toggle("has-value", searchInput.value.length > 0);
searchInput.addEventListener("input", syncSearchPlaceholder);
syncSearchPlaceholder();
const searchClear = document.getElementById("searchClear");
if (searchClear) {
  searchClear.addEventListener("mousedown", e => e.preventDefault());
  searchClear.addEventListener("click", () => {
    searchInput.value = "";
    syncSearchPlaceholder();
    searchInput.focus();
  });
}

document.getElementById("randomBtn").addEventListener("click", async () => {
  const reqId = ++browseRequestId;
  currentView = "browse";
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  const randomBtn = document.getElementById("randomBtn");
  randomBtn.classList.add("active");
  moveGlide(randomBtn);
  statusEl.textContent = "";
  showSkeletons(4);
  try {
    const res = await fetch(`${API}/random/anime`);
    if (!res.ok) throw new Error("API error " + res.status);
    const json = await res.json();
    if (reqId !== browseRequestId) return; // superseded by a newer tap
    currentItems = [json.data];
    hasNextPage = false;
    totalPages = 1;
    statusEl.textContent = "Your random pick:";
    render();
  } catch (err) {
    if (reqId !== browseRequestId) return;
    resultsEl.innerHTML = "";
    statusEl.textContent = "Random pick failed. Try again in a few seconds.";
  }
});

hideWatchedEl.addEventListener("change", render);

const __sharedParam = new URLSearchParams(location.search).get("shared");
if (__sharedParam) { loadSharedList(__sharedParam); }
else setMode("season", document.querySelector('[data-mode="season"]'));

// Home, Watched List and real Firebase Login
const watchedData = () => JSON.parse(localStorage.getItem("watchedAnimeData") || "{}");
function saveWatchedData(a){
  const d = watchedData();
  if (watched.has(a.mal_id)) d[a.mal_id] = a; else delete d[a.mal_id];
  localStorage.setItem("watchedAnimeData", JSON.stringify(d));
  scheduleCloudSave();
}
function goHome() {
  searchInput.value = "";
  if (typeof syncSearchPlaceholder === "function") syncSearchPlaceholder();
  hideWatchedEl.checked = false;
  setMode("season", document.querySelector('[data-mode="season"]'));
  setDrawerActive("homeBtn");
  window.scrollTo({top:0, behavior:"smooth"});
}
document.getElementById("homeBtn").addEventListener("click", goHome);
["homeWordmark", "drawerWordmark"].forEach(id => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener("click", goHome);
  el.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); goHome(); }
  });
});
document.getElementById("watchedListBtn").addEventListener("click", () => {
  setDrawerActive("watchedListBtn");
  currentView = "watched";
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  document.getElementById("randomBtn")?.classList.remove("active");
  hideGlide();
  const items = personalListItems(watched, watchedData());
  currentItems = items;
  hasNextPage = false;
  totalPages = 1;
  statusEl.textContent = watched.size
    ? `✅ Your Watched List — ${watched.size} anime`
    : "Your watched list is empty. Mark some anime as Watched first.";
  render();
  window.scrollTo({top:0, behavior:"smooth"});
});
const loginModal = document.getElementById("loginModal");
const userBar = document.getElementById("userBar");

// ===== Real login: Firebase Auth + Firestore sync (v53) =====
// Firebase web config is public by design; access is controlled by
// Firestore security rules (each user can only read/write users/{their uid}).
const firebaseConfig = {
  apiKey: "AIzaSyBynIsimTaIMu4GL4inUhJGDZiz8ClAn0o",
  authDomain: "observer-2a402.firebaseapp.com",
  projectId: "observer-2a402",
  storageBucket: "observer-2a402.firebasestorage.app",
  messagingSenderId: "19447279304",
  appId: "1:19447279304:web:6429c86a3f0eac1a47fffd",
  measurementId: "G-Q98RWE8RZK"
};
localStorage.removeItem("observerUser"); // old demo-login cleanup
let auth = null, db = null, currentUser = null, pendingName = "";
// v72: logout-from-all-devices via Firestore sessionVersion. Firebase
// client SDK cannot revoke refresh tokens, so each device remembers the
// sessionVersion it logged in with; bumping it in Firestore makes every
// other device sign itself out when its snapshot listener sees a mismatch.
let localSessionVersion = null, sessionUnsub = null;
const sessionKey = uid => `observerSessionVersion:${uid}`;
function storedSessionVersion(uid){
  const raw = localStorage.getItem(sessionKey(uid));
  return raw === null ? null : (Number(raw) || 0);
}
function rememberSessionVersion(uid, v){
  localSessionVersion = v;
  try { localStorage.setItem(sessionKey(uid), String(v)); } catch { /* optional */ }
}
// Pure decision used on login/merge: adopt cloud version on a fresh
// sign-in or first run on this device; sign out if a restored session's
// remembered version no longer matches (logged out from elsewhere).
function sessionDecision(stored, cloudVersion, freshLogin){
  if (freshLogin || stored === null) return "adopt";
  return stored === cloudVersion ? "adopt" : "signout";
}
function stopSessionWatch(){
  if (sessionUnsub) { try { sessionUnsub(); } catch { /* already gone */ } sessionUnsub = null; }
}
function startSessionWatch(user){
  stopSessionWatch();
  if (!db || !user) return;
  sessionUnsub = db.collection("users").doc(user.uid).onSnapshot(snap => {
    if (!currentUser || currentUser.uid !== user.uid) return;
    if (localSessionVersion === null) return; // mergeFromCloud sets it first
    const cloudVersion = Number(snap.data()?.sessionVersion) || 0;
    if (cloudVersion !== localSessionVersion) {
      stopSessionWatch();
      localSessionVersion = null;
      showToast("Logged out from another device");
      statusEl.textContent = "You were logged out from another device. Login again to sync.";
      if (auth) auth.signOut().catch(err => console.error(err));
    }
  }, err => console.error("Session watch failed", err));
}
async function logoutAllDevices(btn){
  if (!currentUser || !db || !auth) return;
  if (!confirm("Logout from all devices? Every phone and computer signed in to Observer will be logged out, including this one.")) return;
  const user = currentUser;
  if (btn) btn.disabled = true;
  try {
    const ref = db.collection("users").doc(user.uid);
    const snap = await ref.get();
    const cloudVersion = Number(snap.data()?.sessionVersion) || 0;
    const nextVersion = cloudVersion + 1;
    // Adopt the new version locally first so our own snapshot listener
    // does not treat this as a remote logout; other devices mismatch.
    rememberSessionVersion(user.uid, nextVersion);
    await ref.set({sessionVersion: nextVersion}, {merge: true});
    stopSessionWatch();
    localSessionVersion = null;
    showToast("Logged out from all devices");
    await auth.signOut();
    statusEl.textContent = "Logged out from all devices. Login again on the devices you use.";
  } catch (err) {
    console.error("Logout all devices failed", err);
    showToast("Could not logout from all devices. Check internet and try again.");
    if (btn) btn.disabled = false;
  }
}
try {
  if (window.firebase) {
    firebase.initializeApp(firebaseConfig);
    auth = firebase.auth();
    db = firebase.firestore();
  }
} catch (err) { console.error("Firebase init failed", err); }

// Keep only the fields the cards render, so the Firestore doc stays small.
function pruneAnime(a) {
  if (!a || !a.mal_id) return a;
  return {
    mal_id: a.mal_id, title: a.title || "", title_english: a.title_english || "",
    url: a.url || "", score: a.score ?? null, year: a.year ?? null,
    episodes: a.episodes ?? null,
    synopsis: a.synopsis ? a.synopsis.slice(0, 300) : "",
    images: {jpg: {image_url: a.images?.jpg?.image_url || "",
                   large_image_url: a.images?.jpg?.large_image_url || ""}},
    genres: (a.genres || []).map(g => ({name: g.name})),
    themes: (a.themes || []).map(g => ({name: g.name})),
    aired: {prop: {from: {year: a.aired?.prop?.from?.year ?? null}}},
    ...(Number(a.anilist_id) > 0 ? {anilist_id: Number(a.anilist_id)} : {}),
    ...(a.format ? {format: a.format} : {}),
    ...(Number(a.user_score) > 0 ? {user_score: Number(a.user_score)} : {}),
    ...(Number.isFinite(Number(a.currentEpisode)) && a.currentEpisode !== undefined
      ? {currentEpisode: Math.max(0, Math.floor(Number(a.currentEpisode)) || 0)} : {})
  };
}
function pruneDataMap(map) {
  const out = {};
  for (const [id, a] of Object.entries(map || {})) out[id] = pruneAnime(a);
  return out;
}
let cloudSaveTimer = null;
function scheduleCloudSave() {
  if (!currentUser || !db) return;
  clearTimeout(cloudSaveTimer);
  cloudSaveTimer = setTimeout(saveToCloud, 800);
}
async function saveToCloud() {
  if (!currentUser || !db) return;
  try {
    // A device logged out from elsewhere must not overwrite the doc
    // (it would revert sessionVersion and undo the remote logout).
    const existing = await db.collection("users").doc(currentUser.uid).get();
    const cloudVersion = Number(existing.data()?.sessionVersion) || 0;
    if (localSessionVersion !== null && cloudVersion !== localSessionVersion) {
      stopSessionWatch();
      localSessionVersion = null;
      showToast("Logged out from another device");
      if (auth) await auth.signOut();
      return;
    }
    // Full overwrite, NOT {merge: true}: Firestore merge deep-merges maps,
    // so a data-map key deleted locally (removed anime) would survive in
    // the cloud doc and mergeFromCloud + reconcile would resurrect it on
    // the next load/login. This doc holds only the fields below, so
    // replacing it wholesale is what makes removals stick everywhere.
    await db.collection("users").doc(currentUser.uid).set({
      name: currentUser.displayName || pendingName || "",
      email: currentUser.email || "",
      watchedAnime: [...watched],
      watchedAnimeData: pruneDataMap(watchedData()),
      watchingAnime: [...watching],
      watchingAnimeData: pruneDataMap(watchingData()),
      favouriteAnime: [...favourites],
      favouriteAnimeData: pruneDataMap(favouriteData()),
      sessionVersion: localSessionVersion ?? storedSessionVersion(currentUser.uid) ?? 0,
      updatedAt: firebase.firestore.FieldValue.serverTimestamp()
    });
  } catch (err) { console.error("Cloud save failed", err); }
}
// On login: union-merge cloud lists with this browser's local lists,
// save the merged result to both, and refresh the UI.
async function mergeFromCloud(user) {
  if (!db) return;
  try {
    const snap = await db.collection("users").doc(user.uid).get();
    const cloud = snap.exists ? (snap.data() || {}) : {};
    // Session-version gate (v72). Existing users have no sessionVersion
    // yet: treat as 0 and adopt it; saveToCloud below writes it back.
    const cloudVersion = Number(cloud.sessionVersion) || 0;
    const freshLogin = sessionStorage.getItem("observerFreshLogin") === (user.email || "");
    sessionStorage.removeItem("observerFreshLogin");
    if (sessionDecision(storedSessionVersion(user.uid), cloudVersion, freshLogin) === "signout") {
      stopSessionWatch();
      localSessionVersion = null;
      showToast("Logged out from another device");
      statusEl.textContent = "You were logged out from another device. Login again to sync.";
      if (auth) await auth.signOut();
      return;
    }
    rememberSessionVersion(user.uid, cloudVersion);
    if (!user.displayName && cloud.name) pendingName = cloud.name;
    (cloud.watchedAnime || []).forEach(id => watched.add(Number(id)));
    (cloud.watchingAnime || []).forEach(id => watching.add(Number(id)));
    (cloud.favouriteAnime || []).forEach(id => favourites.add(Number(id)));
    // Cloud data entries are only trusted for ids that are members on some
    // side (cloud id list or this browser). A cloud data entry whose id is
    // in neither list is a deleted anime left behind by the old merge:true
    // saves — dropping it here is what stops removed anime coming back.
    const cloudWatchedData = filterDataMap(pruneDataMap(cloud.watchedAnimeData), watched);
    const cloudFavData = filterDataMap(pruneDataMap(cloud.favouriteAnimeData), favourites);
    const cloudWatchingData = filterDataMap(pruneDataMap(cloud.watchingAnimeData), watching);
    localStorage.setItem("watchedAnimeData",
      JSON.stringify({...cloudWatchedData, ...watchedData()}));
    localStorage.setItem("favouriteAnimeData",
      JSON.stringify({...cloudFavData, ...favouriteData()}));
    // Watching: union of both sides, keep the higher episode progress.
    const mergedWatching = {...cloudWatchingData};
    for (const [id, item] of Object.entries(watchingData())) {
      const cloudEp = Number(mergedWatching[id]?.currentEpisode) || 0;
      const localEp = Number(item?.currentEpisode) || 0;
      mergedWatching[id] = {...mergedWatching[id], ...item,
        currentEpisode: Math.max(cloudEp, localEp)};
    }
    localStorage.setItem("watchingAnimeData", JSON.stringify(mergedWatching));
    reconcileListMembership(watched, "watchedAnime", "watchedAnimeData");
    reconcileListMembership(watching, "watchingAnime", "watchingAnimeData");
    reconcileListMembership(favourites, "favouriteAnime", "favouriteAnimeData");
    enforceWatchingWatchedExclusivity();
    invalidateForYouCache();
    updateWatchedBtn(); updateWatchingBtn(); updateFavBtn();
    if (currentView === "watched") {
      currentItems = personalListItems(watched, watchedData());
      statusEl.textContent = watched.size
        ? `✅ Your Watched List — ${watched.size} anime`
        : "Your watched list is empty. Mark some anime as Watched first.";
      render();
    } else if (currentView === "watching") {
      currentItems = personalListItems(watching, watchingData());
      statusEl.textContent = watching.size
        ? `Currently Watching — ${watching.size} anime`
        : "Nothing here yet. Tap Watching on any anime to track your episode progress.";
      render();
    } else if (currentView === "favourites") {
      currentItems = personalListItems(favourites, favouriteData());
      statusEl.textContent = favourites.size
        ? `❤️ Your Favourites — ${favourites.size} anime`
        : "No favourites yet. Tap the heart on any anime to add it here.";
      render();
    } else if (currentItems.length) {
      render();
    }
    await saveToCloud();
  } catch (err) { console.error("Cloud load failed", err); }
}
function refreshUser() {
  const label = document.getElementById("loginLabel");
  if (currentUser) {
    const name = currentUser.displayName || pendingName || currentUser.email || "User";
    label.textContent = name;
    userBar.hidden = false;
    userBar.innerHTML = `<span class="user-info"><strong>${escapeHtml(name)}</strong>` +
      `<span class="user-email">${escapeHtml(currentUser.email || "")}</span></span>` +
      `<button id="logoutBtn" class="logout-btn">Logout</button>` +
      `<button id="logoutAllBtn" class="logout-all-btn">Logout from all devices</button>`;
    document.getElementById("logoutBtn").addEventListener("click", async () => {
      try { await auth.signOut(); } catch (err) { console.error(err); }
      statusEl.textContent = "Logged out. Your lists stay saved in this browser.";
    });
    document.getElementById("logoutAllBtn").addEventListener("click", e => logoutAllDevices(e.currentTarget));
  } else {
    label.textContent = "Login";
    userBar.hidden = true;
    userBar.innerHTML = "";
  }
}

// Login / Sign up modal
let authMode = "login";
const authErrorEl = document.getElementById("authError");
const authSuccessEl = document.getElementById("authSuccess");
function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === "signup";
  document.getElementById("authTabLogin").classList.toggle("active", !signup);
  document.getElementById("authTabSignup").classList.toggle("active", signup);
  document.getElementById("authTabLogin").setAttribute("aria-selected", String(!signup));
  document.getElementById("authTabSignup").setAttribute("aria-selected", String(signup));
  document.getElementById("loginName").hidden = !signup;
  document.getElementById("loginPass").autocomplete = signup ? "new-password" : "current-password";
  document.getElementById("authTitle").textContent = signup ? "Create your account" : "Login to Observer";
  document.getElementById("authNote").textContent = signup
    ? "Sign up to sync your Watched, Currently Watching and Favourites on every device."
    : "Login to sync your Watched, Currently Watching and Favourites on every device.";
  document.getElementById("doLoginBtn").textContent = signup ? "Sign up" : "Login";
  document.getElementById("forgotRow").hidden = signup;
  authErrorEl.hidden = true;
  authSuccessEl.hidden = true;
}
document.getElementById("authTabLogin").addEventListener("click", () => setAuthMode("login"));
document.getElementById("authTabSignup").addEventListener("click", () => setAuthMode("signup"));
function showAuthError(msg) {
  authSuccessEl.hidden = true;
  authErrorEl.textContent = msg;
  authErrorEl.hidden = false;
}
function showAuthSuccess(msg) {
  authErrorEl.hidden = true;
  authSuccessEl.textContent = msg;
  authSuccessEl.hidden = false;
}
function friendlyAuthError(err) {
  const code = err && err.code || "";
  if (code.includes("invalid-email")) return "That email does not look correct. Please check it.";
  if (code.includes("email-already-in-use")) return "An account with this email already exists. Try Login instead.";
  if (code.includes("weak-password")) return "Password is too weak. Use at least 6 characters.";
  if (code.includes("user-not-found") || code.includes("wrong-password") || code.includes("invalid-credential"))
    return "Email or password is wrong. Please try again.";
  if (code.includes("too-many-requests")) return "Too many tries. Wait a few minutes and try again.";
  if (code.includes("network")) return "Network problem. Check your internet and try again.";
  if (code.includes("operation-not-allowed")) return "Email login is not switched on yet. Please try later.";
  return "Something went wrong. Please try again.";
}
async function submitAuth() {
  const name = document.getElementById("loginName").value.trim();
  const email = document.getElementById("loginEmail").value.trim();
  const pass = document.getElementById("loginPass").value;
  if (!auth) { showAuthError("Login is not available right now. Check your internet and reload."); return; }
  if (authMode === "signup" && !name) { showAuthError("Please enter your name."); return; }
  if (!email || !pass) { showAuthError("Please enter your email and password."); return; }
  if (authMode === "signup" && pass.length < 6) { showAuthError("Password must be at least 6 characters."); return; }
  const btn = document.getElementById("doLoginBtn");
  btn.disabled = true;
  btn.textContent = authMode === "signup" ? "Creating account..." : "Logging in...";
  authErrorEl.hidden = true;
  authSuccessEl.hidden = true;
  try {
    // Mark explicit sign-in so the session gate adopts the current
    // cloud sessionVersion instead of treating it as a remote logout.
    try { sessionStorage.setItem("observerFreshLogin", email); } catch { /* optional */ }
    if (authMode === "signup") {
      pendingName = name;
      const cred = await auth.createUserWithEmailAndPassword(email, pass);
      try { await cred.user.updateProfile({displayName: name}); } catch (e) { console.error(e); }
      currentUser = cred.user;
      refreshUser();
      scheduleCloudSave();
      statusEl.textContent = `Welcome to Observer, ${name}! Your lists will now sync.`;
    } else {
      const cred = await auth.signInWithEmailAndPassword(email, pass);
      const shown = cred.user.displayName || cred.user.email;
      statusEl.textContent = `Welcome back, ${shown}!`;
    }
    document.getElementById("loginPass").value = "";
    loginModal.hidden = true;
  } catch (err) {
    console.error(err);
    showAuthError(friendlyAuthError(err));
  } finally {
    btn.disabled = false;
    btn.textContent = authMode === "signup" ? "Sign up" : "Login";
  }
}
document.getElementById("authForm").addEventListener("submit", e => {
  e.preventDefault();
  submitAuth();
});
async function forgotPassword() {
  const email = document.getElementById("loginEmail").value.trim();
  if (!auth) { showAuthError("Login is not available right now. Check your internet and reload."); return; }
  if (!email) {
    showAuthError("Enter your email first");
    document.getElementById("loginEmail").focus();
    return;
  }
  const btn = document.getElementById("forgotPassBtn");
  btn.disabled = true;
  btn.textContent = "Sending...";
  authErrorEl.hidden = true;
  authSuccessEl.hidden = true;
  try {
    await auth.sendPasswordResetEmail(email);
    showAuthSuccess("Password reset email sent. Check your inbox.");
  } catch (err) {
    console.error(err);
    const code = err && err.code || "";
    if (code.includes("user-not-found"))
      showAuthError("No account found with this email. Try Sign up instead.");
    else
      showAuthError(friendlyAuthError(err));
  } finally {
    btn.disabled = false;
    btn.textContent = "Forgot password?";
  }
}
document.getElementById("forgotPassBtn").addEventListener("click", forgotPassword);
// Enter submits through #authForm above.
document.getElementById("loginBtn").addEventListener("click", () => {
  if (currentUser) return; // already logged in; Logout is in the drawer user bar
  setAuthMode("login");
  loginModal.hidden = false;
  document.getElementById("loginEmail").focus();
});
document.addEventListener("keydown", e => { if (e.key === "Escape" && !loginModal.hidden) loginModal.hidden = true; });
document.getElementById("closeLoginBtn").addEventListener("click", () => { loginModal.hidden = true; });
loginModal.addEventListener("click", e => { if (e.target === loginModal) loginModal.hidden = true; });
if (auth) {
  auth.onAuthStateChanged(user => {
    currentUser = user;
    if (!user) { pendingName = ""; localSessionVersion = null; stopSessionWatch(); }
    refreshUser();
    if (user) { startSessionWatch(user); mergeFromCloud(user); }
  });
}
refreshUser();

// Favourites list
function showFavourites(){
  currentView = "favourites";
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  document.getElementById("randomBtn")?.classList.remove("active");
  hideGlide();
  const items = personalListItems(favourites, favouriteData());
  currentItems = items;
  hasNextPage = false;
  totalPages = 1;
  statusEl.textContent = favourites.size
    ? `❤️ Your Favourites — ${favourites.size} anime`
    : "No favourites yet. Tap the heart on any anime to add it here.";
  render();
}
function showWatching(){
  currentView = "watching";
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  document.getElementById("randomBtn")?.classList.remove("active");
  hideGlide();
  const items = personalListItems(watching, watchingData());
  currentItems = items;
  hasNextPage = false;
  totalPages = 1;
  statusEl.textContent = watching.size
    ? `Currently Watching — ${watching.size} anime`
    : "Nothing here yet. Tap Watching on any anime to track your episode progress.";
  render();
}
document.getElementById("watchingListBtn").addEventListener("click", () => {
  setDrawerActive("watchingListBtn");
  showWatching();
  window.scrollTo({top:0, behavior:"smooth"});
});
document.getElementById("favListBtn").addEventListener("click", () => {
  setDrawerActive("favListBtn");
  showFavourites();
  window.scrollTo({top:0, behavior:"smooth"});
});
updateFavBtn();
updateWatchedBtn();
updateWatchingBtn();



// ===== Import Anime List (v55, target + episode in v56) =====
const importModal = document.getElementById("importModal");
const importTextEl = document.getElementById("importText");
const importProgressEl = document.getElementById("importProgress");
const importSummaryEl = document.getElementById("importSummary");
const doImportBtn = document.getElementById("doImportBtn");
const importTargetEl = document.getElementById("importTarget");
const closeImportBtn = document.getElementById("closeImportBtn");
const anilistUsernameEl = document.getElementById("anilistUsername");
const anilistPlanningEl = document.getElementById("anilistIncludePlanning");
const anilistImportBtn = document.getElementById("anilistImportBtn");
let importingWatched = false;
let cancelImportWatched = false;
let anilistAbortController = null;

function importEpisodeOf(line) {
  const m = String(line || "").match(/\b(\d+)\s*(?:ep|eps|episode|episodes)\b/i);
  return m ? Math.max(0, parseInt(m[1], 10) || 0) : null;
}
function cleanImportName(line) {
  let name = String(line || "").trim();
  name = name.replace(/^[-*•\d.)\s]+/, "");                 // bullets / numbering
  name = name.replace(/\s*\[[^\]]*\]\s*$/g, "");           // [movie] etc.
  name = name.replace(/\s+\d+\s*(?:ep|eps|episode|episodes)\b.*$/i, ""); // "7 ep friday .."
  name = name.replace(/\s+(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b.*$/i, "");
  name = name.replace(/[\s.]+$/g, "").trim();
  return name;
}
function normalizeImportTitle(text) {
  return String(text || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}
// Season-aware import matching (v58): "my hero academia s3" must land on the
// Season 3 entry, not collapse into Season 1 like every other season did.
const IMPORT_ROMAN_VALUES = {ii:2, iii:3, iv:4, v:5, vi:6, vii:7, viii:8, ix:9, x:10};
const IMPORT_ROMAN_BY_NUM = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
function importOrdinal(n) {
  const suffix = (n % 100 >= 11 && n % 100 <= 13) ? "th"
    : ({1:"st", 2:"nd", 3:"rd"}[n % 10] || "th");
  return n + suffix;
}
function parseImportSeason(name) {
  let text = " " + normalizeImportTitle(name) + " ";
  let season = null, part = null, m;
  if ((m = text.match(/\bs(\d+)\s*p(\d+)\b/))) {          // S1P2
    season = parseInt(m[1], 10); part = parseInt(m[2], 10);
    text = text.replace(m[0], " ");
  }
  if (season === null && (m = text.match(/\b(\d+)(?:st|nd|rd|th)\s+season\b/))) {
    season = parseInt(m[1], 10); text = text.replace(m[0], " ");
  }
  if (season === null && (m = text.match(/\bseason\s*(\d+)\b/))) {
    season = parseInt(m[1], 10); text = text.replace(m[0], " ");
  }
  if (season === null && (m = text.match(/\bs(\d+)\b/))) { // s3
    season = parseInt(m[1], 10); text = text.replace(m[0], " ");
  }
  if (part === null && (m = text.match(/\bpart\s*(\d+)\b/))) {
    part = parseInt(m[1], 10); text = text.replace(m[0], " ");
  }
  if (season === null) {                                    // trailing roman: "... World II"
    const tokens = text.trim().split(/\s+/).filter(Boolean);
    const last = tokens[tokens.length - 1];
    if (tokens.length > 2 && IMPORT_ROMAN_VALUES[last]) {
      season = IMPORT_ROMAN_VALUES[last];
      text = " " + tokens.slice(0, -1).join(" ") + " ";
    }
  }
  const base = text.replace(/\s+/g, " ").trim();
  return {base: base || normalizeImportTitle(name), season, part};
}
function candidateImportSeason(candidate) {
  const titles = [candidate.title_english, candidate.title,
    ...(candidate.title_synonyms || [])].filter(Boolean);
  const seasons = new Set(), parts = new Set();
  for (const title of titles) {
    const t = " " + normalizeImportTitle(title) + " ";
    let m;
    if ((m = t.match(/\bpart\s*(\d+)\b/))) parts.add(parseInt(m[1], 10));
    if ((m = t.match(/\b(\d+)(?:st|nd|rd|th)\s+season\b/))) seasons.add(parseInt(m[1], 10));
    else if ((m = t.match(/\bseason\s*(\d+)\b/))) seasons.add(parseInt(m[1], 10));
    else if (/\bfinal season\b/.test(t)) seasons.add("final");
    const tokens = t.trim().split(/\s+/).filter(Boolean);
    tokens.forEach((token, i) => {
      if (i > 0 && IMPORT_ROMAN_VALUES[token]) seasons.add(IMPORT_ROMAN_VALUES[token]);
    });
    const last = tokens[tokens.length - 1];
    if (/^[2-9]$/.test(last || "")) seasons.add(parseInt(last, 10)); // "KonoSuba 2"
  }
  return {seasons, parts};
}
function stripImportSeasonMarkers(normalizedTitle) {
  let t = " " + normalizedTitle + " ";
  t = t.replace(/\b\d+(?:st|nd|rd|th)\s+season\b/g, " ");
  t = t.replace(/\b(?:the\s+)?final\s+season\b/g, " ");
  t = t.replace(/\bseason\s*\d+\b/g, " ");
  t = t.replace(/\bpart\s*\d+\b/g, " ");
  const tokens = t.trim().split(/\s+/).filter(Boolean)
    .filter((token, i) => !(i > 0 && IMPORT_ROMAN_VALUES[token]));
  if (/^[2-9]$/.test(tokens[tokens.length - 1] || "")) tokens.pop();
  return tokens.join(" ");
}
function importTitleScore(query, candidate) {
  const parsed = parseImportSeason(query);
  const q = parsed.base;
  const titles = [candidate.title_english, candidate.title, candidate.title_japanese,
    ...(candidate.title_synonyms || [])].filter(Boolean);
  let bestBase = 0;
  for (const title of titles) {
    const t = stripImportSeasonMarkers(normalizeImportTitle(title));
    if (!t) continue;
    if (t === q) { bestBase = 1; break; }
    const qTokens = new Set(q.split(" ").filter(Boolean));
    const tTokens = new Set(t.split(" ").filter(Boolean));
    let common = 0;
    qTokens.forEach(token => { if (tTokens.has(token)) common++; });
    let score = common / Math.max(qTokens.size, tTokens.size, 1);
    const qCompact = q.replace(/ /g, ""), tCompact = t.replace(/ /g, "");
    if (tCompact.includes(qCompact) || qCompact.includes(tCompact)) score = Math.max(score, 0.82);
    else if (t.startsWith(q) || q.startsWith(t)) score = Math.max(score, 0.75);
    bestBase = Math.max(bestBase, score);
  }
  const info = candidateImportSeason(candidate);
  let score = bestBase;
  if (parsed.season === null && parsed.part === null) {
    // No season asked: prefer the base / Season 1 entry over later seasons.
    if ([...info.seasons].some(s => s === "final" || s > 1) ||
        [...info.parts].some(p => p > 1)) score -= 0.10;
  } else {
    if (parsed.season === 1) {
      score += (info.seasons.size === 0 || info.seasons.has(1)) ? 0.12 : -0.40;
    } else if (parsed.season > 1) {
      if (info.seasons.has(parsed.season)) score += 0.30;
      else if (info.seasons.has("final") && parsed.season >= 3) score += 0.18;
      else if (info.seasons.size) score -= 0.45;   // a different season
      else score -= 0.16;                          // no marker (arc titles etc.)
    }
    if (parsed.part === 1) {
      score += (info.parts.size === 0 || info.parts.has(1)) ? 0.06 : -0.35;
    } else if (parsed.part > 1) {
      if (info.parts.has(parsed.part)) score += 0.22;
      else if (info.parts.size) score -= 0.38;
      else score -= 0.10;
    } else if ([...info.parts].some(p => p > 1)) {
      score -= 0.18;                               // Part 2 entry, part not asked
    }
  }
  return Math.max(0, Math.min(1.25, score));
}
function importSeasonMismatch(name, candidate) {
  // A clearly different season/part is worse than not-found: adding it would
  // silently duplicate the wrong entry instead of creating the season's own.
  const parsed = parseImportSeason(name);
  const info = candidateImportSeason(candidate);
  if (parsed.season === 1 && info.seasons.size && !info.seasons.has(1)) return true;
  if (parsed.season > 1 && info.seasons.size && !info.seasons.has(parsed.season) &&
      !(info.seasons.has("final") && parsed.season >= 3)) return true;
  if (parsed.part > 1 && info.parts.size && !info.parts.has(parsed.part)) return true;
  if (parsed.part === 1 && info.parts.size && !info.parts.has(1)) return true;
  return false;
}
function importSearchQueries(name) {
  const parsed = parseImportSeason(name);
  const partSuffix = parsed.part ? ` part ${parsed.part}` : "";
  const queries = [];
  if (parsed.season > 1) {
    queries.push(`${parsed.base} season ${parsed.season}${partSuffix}`);
    queries.push(`${parsed.base} ${importOrdinal(parsed.season)} season${partSuffix}`);
    if (IMPORT_ROMAN_BY_NUM[parsed.season]) {
      queries.push(`${parsed.base} ${IMPORT_ROMAN_BY_NUM[parsed.season]}${partSuffix}`);
    }
    queries.push(name);
  } else if (parsed.part > 1) {
    queries.push(`${parsed.base} part ${parsed.part}`);
    queries.push(name);
  } else if (parsed.season === 1) {
    queries.push(parsed.base);   // Season 1 is usually the unmarked base entry
    queries.push(name);
  } else {
    queries.push(name);
  }
  return [...new Set(queries.filter(Boolean))];
}
const importSleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function fetchImportSearch(query, seasonSearch) {
  // Season searches use relevance order (arc-titled seasons have no number in
  // the title); plain searches keep popularity order.
  const url = `${API}/anime?q=${encodeURIComponent(query)}&limit=10` +
    (seasonSearch ? "" : "&order_by=members&sort=desc");
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(url);
    if (res.ok) {
      const json = await res.json();
      return Array.isArray(json.data) ? json.data : [];
    }
    if ((res.status === 429 || res.status >= 500) && attempt === 0) {
      await importSleep(1300);
      continue;
    }
    throw new Error("API error " + res.status);
  }
  return [];
}
async function searchImportAnime(name) {
  const parsed = parseImportSeason(name);
  const seasonSearch = parsed.season > 1 || parsed.part > 1;
  const merged = new Map();
  const queries = importSearchQueries(name);
  for (let i = 0; i < queries.length; i++) {
    if (i > 0) await importSleep(300);   // stay under the API rate limit
    const results = await fetchImportSearch(queries[i], seasonSearch);
    for (const candidate of results) {
      if (!merged.has(candidate.mal_id)) merged.set(candidate.mal_id, candidate);
    }
    if (!seasonSearch) break;
    // Stop early once an exact season/part match is in hand.
    let bestScore = 0;
    for (const candidate of merged.values()) {
      bestScore = Math.max(bestScore, importTitleScore(name, candidate));
    }
    if (bestScore >= 1.05) break;
  }
  return [...merged.values()];
}
function showImportSummary(added, already, notFound, stopped, moved = 0) {
  importSummaryEl.hidden = false;
  importSummaryEl.innerHTML =
    `<p>${stopped ? "Import stopped. " : "Import complete. "}` +
    `<strong>Added ${added}</strong> · Already there ${already} · Not found ${notFound.length}` +
    (moved ? ` · Moved to Watched ${moved}` : "") + `</p>` +
    (notFound.length
      ? `<p class="import-notfound-title">Not found — check the spelling and try again:</p>` +
        `<ul class="import-notfound">${notFound.map(n => `<li>${escapeHtml(n)}</li>`).join("")}</ul>`
      : "");
}
async function importAnimeList() {
  if (importingWatched) return;
  const target = importTargetEl && importTargetEl.value === "watching" ? "watching" : "watched";
  const targetSet = target === "watching" ? watching : watched;
  const targetLabel = target === "watching" ? "Currently Watching" : "Watched";
  const seen = new Map();
  for (const line of importTextEl.value.split(/\r?\n/)) {
    const name = cleanImportName(line);
    if (!name) continue;
    const key = name.toLowerCase();
    const episode = importEpisodeOf(line);
    if (!seen.has(key)) seen.set(key, {name, episode});
    else if (episode !== null) {
      const prev = seen.get(key);
      prev.episode = Math.max(prev.episode || 0, episode);
    }
  }
  const names = [...seen.values()];
  importSummaryEl.hidden = true;
  importSummaryEl.innerHTML = "";
  if (!names.length) {
    importProgressEl.hidden = false;
    importProgressEl.textContent = "Paste at least one anime name first (one per line).";
    importTextEl.focus();
    return;
  }
  importingWatched = true;
  cancelImportWatched = false;
  doImportBtn.disabled = true;
  doImportBtn.textContent = "Importing...";
  closeImportBtn.textContent = "Cancel import";
  importTextEl.disabled = true;
  if (importTargetEl) importTargetEl.disabled = true;
  importProgressEl.hidden = false;

  let added = 0, already = 0, movedToWatched = 0;
  const notFound = [];
  const data = target === "watching" ? watchingData() : watchedData();
  const dataKey = target === "watching" ? "watchingAnimeData" : "watchedAnimeData";
  const idsKey = target === "watching" ? "watchingAnime" : "watchedAnime";
  const updateCount = target === "watching" ? updateWatchingBtn : updateWatchedBtn;
  const watchedMap = target === "watching" ? watchedData() : data;
  const watchingMap = target === "watched" ? watchingData() : data;
  let processed = 0;
  try {
    for (const {name, episode} of names) {
      if (cancelImportWatched) break;
      processed++;
      importProgressEl.textContent = `Importing ${processed}/${names.length}... ${name}`;
      try {
        const results = await searchImportAnime(name);
        let best = null, bestScore = 0;
        results.forEach((candidate, index) => {
          // Tiny order tiebreak: relevance order decides between arc-titled
          // seasons whose titles carry no season number.
          const score = importTitleScore(name, candidate) - index * 0.002;
          if (score > bestScore) { bestScore = score; best = candidate; }
        });
        if (!best || bestScore < 0.34 || importSeasonMismatch(name, best)) {
          notFound.push(name);
        } else {
          const total = Number(best.episodes) > 0 ? Number(best.episodes) : null;
          const ep = episode === null ? null
            : Math.max(0, total !== null ? Math.min(episode, total) : episode);
          const existingEp = target === "watching"
            ? Math.max(Number(data[best.mal_id]?.currentEpisode) || 0, ep || 0) : 0;
          const completed = target === "watching" && total !== null &&
            ((ep !== null && ep >= total) || existingEp >= total);
          if (completed) {
            // Finished on import: straight to Watched, out of Watching.
            if (watching.delete(best.mal_id)) delete data[best.mal_id];
            const copy = {...pruneAnime(best)};
            delete copy.currentEpisode;
            if (watched.has(best.mal_id)) already++; else { watched.add(best.mal_id); added++; }
            watchedMap[best.mal_id] = copy;
            movedToWatched++;
          } else if (targetSet.has(best.mal_id)) {
            already++;
            if (!data[best.mal_id]) {
              data[best.mal_id] = pruneAnime(best);
              if (target === "watching") data[best.mal_id].currentEpisode = ep ?? 0;
            } else if (target === "watching" && ep !== null) {
              data[best.mal_id].currentEpisode =
                Math.max(Number(data[best.mal_id].currentEpisode) || 0, ep);
            }
          } else {
            targetSet.add(best.mal_id);
            data[best.mal_id] = pruneAnime(best);
            if (target === "watching") data[best.mal_id].currentEpisode = ep ?? 0;
            added++;
          }
          // Watched and Currently Watching are mutually exclusive: importing
          // into one list takes the anime out of the other.
          if (target === "watched") {
            watching.delete(best.mal_id);
            delete watchingMap[best.mal_id];
          } else if (!completed) {
            watched.delete(best.mal_id);
            delete watchedMap[best.mal_id];
          }
        }
      } catch (err) {
        console.error("Import search failed", name, err);
        notFound.push(name);
      }
      if (processed % 10 === 0) {  // keep progress safe if the tab closes mid-import
        localStorage.setItem(dataKey, JSON.stringify(data));
        localStorage.setItem(idsKey, JSON.stringify([...targetSet]));
        // opposite list too: exclusivity removals must persist as well
        localStorage.setItem("watchedAnimeData", JSON.stringify(watchedMap));
        localStorage.setItem("watchedAnime", JSON.stringify([...watched]));
        localStorage.setItem("watchingAnimeData", JSON.stringify(watchingMap));
        localStorage.setItem("watchingAnime", JSON.stringify([...watching]));
        updateCount();
      }
      if (processed < names.length && !cancelImportWatched) await importSleep(350);
    }
  } finally {
    localStorage.setItem(dataKey, JSON.stringify(data));
    localStorage.setItem("watchedAnimeData", JSON.stringify(watchedMap));
    localStorage.setItem("watchingAnimeData", JSON.stringify(watchingMap));
    saveWatching();
    saveWatched();
    updateWatchedBtn();
    updateWatchingBtn();
    updateCount();
    if (currentView === "watching") {
      showWatching();
    } else if (currentView === "watched") {
      currentItems = personalListItems(watched, watchedData());
      statusEl.textContent = watched.size
        ? `✅ Your Watched List — ${watched.size} anime`
        : "Your watched list is empty. Mark some anime as Watched first.";
      render();
    } else if (currentItems.length) {
      render();
    }
    if (movedToWatched) {
      showToast(movedToWatched === 1
        ? "Moved to Watched: 1 finished anime"
        : `Moved to Watched: ${movedToWatched} finished anime`);
    }
    importingWatched = false;
    doImportBtn.disabled = false;
    syncImportTargetLabel();
    closeImportBtn.textContent = "Close";
    importTextEl.disabled = false;
    if (importTargetEl) importTargetEl.disabled = false;
    importProgressEl.textContent = cancelImportWatched
      ? `Stopped after ${processed}/${names.length}.`
      : `Done — checked ${names.length} name${names.length === 1 ? "" : "s"} for ${targetLabel}.`;
    showImportSummary(added, already, notFound, cancelImportWatched, movedToWatched);
  }
}

// ===== AniList import (v75) =====
// One public GraphQL request. AniList ids are translated to Observer's MAL
// ids through media.idMal; entries without one cannot be represented safely.
const ANILIST_QUERY = `
query ($userName: String!) {
  MediaListCollection(userName: $userName, type: ANIME) {
    lists {
      name
      status
      isCustomList
      entries {
        status
        progress
        score(format: POINT_10_DECIMAL)
        media {
          id
          idMal
          title { romaji english native }
          coverImage { large extraLarge }
          episodes
          averageScore
          format
          seasonYear
          genres
          description(asHtml: false)
          siteUrl
        }
      }
    }
  }
  User(name: $userName) {
    id
    name
    favourites {
      anime {
        nodes {
          id
          idMal
          title { romaji english native }
          coverImage { large extraLarge }
          episodes
          averageScore
          format
          seasonYear
          genres
          description(asHtml: false)
          siteUrl
        }
      }
    }
  }
}`;

function cleanAniListUsername(value) {
  let name = String(value || "").trim();
  const urlMatch = name.match(/anilist\.co\/user\/([^/?#\s]+)/i);
  if (urlMatch) name = decodeURIComponent(urlMatch[1]);
  return name.replace(/^@/, "").trim();
}
function cleanAniListDescription(text) {
  const el = document.createElement("textarea");
  el.innerHTML = String(text || "").replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ");
  return el.value.replace(/\s+/g, " ").trim().slice(0, 300);
}
function normalizeAniListMedia(media, entry = {}) {
  const malId = Number(media?.idMal) || 0;
  if (!malId) return null;
  const title = media.title || {};
  const cover = media.coverImage || {};
  const average = Number(media.averageScore);
  const userScore = Number(entry.score);
  return {
    mal_id: malId,
    anilist_id: Number(media.id) || null,
    title: title.romaji || title.native || title.english || "Unknown anime",
    title_english: title.english || "",
    url: `https://myanimelist.net/anime/${malId}`,
    score: Number.isFinite(average) && average > 0 ? Math.round(average) / 10 : null,
    user_score: Number.isFinite(userScore) && userScore > 0 ? userScore : null,
    year: Number(media.seasonYear) || null,
    episodes: Number(media.episodes) > 0 ? Number(media.episodes) : null,
    format: media.format || "",
    synopsis: cleanAniListDescription(media.description),
    images: {jpg: {
      image_url: cover.large || cover.extraLarge || "",
      large_image_url: cover.extraLarge || cover.large || ""
    }},
    genres: (media.genres || []).filter(Boolean).map(name => ({name})),
    themes: [],
    aired: {prop: {from: {year: Number(media.seasonYear) || null}}}
  };
}
function planAniListImport(payload, includePlanning = false) {
  const watchedById = new Map();
  const watchingById = new Map();
  const favouritesById = new Map();
  const summary = {
    totalEntries: 0, skippedPlanning: 0, skippedDropped: 0,
    skippedOther: 0, noMalId: 0, favouriteNoMalId: 0
  };
  const lists = payload?.MediaListCollection?.lists || [];
  for (const list of lists) {
    for (const entry of list?.entries || []) {
      summary.totalEntries++;
      const status = entry?.status || list?.status || "";
      if (status === "PLANNING" && !includePlanning) { summary.skippedPlanning++; continue; }
      if (status === "DROPPED") { summary.skippedDropped++; continue; }
      if (!["COMPLETED", "CURRENT", "REPEATING", "PAUSED", "PLANNING"].includes(status)) {
        summary.skippedOther++; continue;
      }
      const anime = normalizeAniListMedia(entry.media, entry);
      if (!anime) { summary.noMalId++; continue; }
      const progress = status === "PLANNING" ? 0
        : Math.max(0, Math.floor(Number(entry.progress)) || 0);
      const finished = status === "COMPLETED" ||
        (anime.episodes !== null && progress >= anime.episodes && progress > 0);
      if (finished) {
        // Watching wins if the same anime also appears as current/paused in
        // a custom list; do not let a completed duplicate override it.
        if (!watchingById.has(anime.mal_id)) watchedById.set(anime.mal_id, anime);
      } else {
        const previous = watchingById.get(anime.mal_id);
        watchingById.set(anime.mal_id, {
          anime,
          progress: Math.max(previous?.progress || 0, progress)
        });
        watchedById.delete(anime.mal_id);
      }
    }
  }
  const favouriteNodes = payload?.User?.favourites?.anime?.nodes || [];
  for (const media of favouriteNodes) {
    const anime = normalizeAniListMedia(media);
    if (!anime) { summary.favouriteNoMalId++; continue; }
    favouritesById.set(anime.mal_id, anime);
  }
  return {
    watched: [...watchedById.values()],
    watching: [...watchingById.values()],
    favourites: [...favouritesById.values()],
    summary
  };
}
function mergeImportedAnimeData(existing, incoming) {
  if (!existing) return pruneAnime(incoming);
  const merged = {...pruneAnime(incoming), ...pruneAnime(existing)};
  // Fill gaps in older Observer data, and always take fresh AniList metadata.
  if (!merged.title) merged.title = incoming.title;
  if (!merged.title_english) merged.title_english = incoming.title_english;
  if (!merged.score) merged.score = incoming.score;
  if (!merged.year) merged.year = incoming.year;
  if (!merged.episodes) merged.episodes = incoming.episodes;
  if (!merged.synopsis) merged.synopsis = incoming.synopsis;
  if (!merged.images?.jpg?.image_url) merged.images = incoming.images;
  if (!merged.genres?.length) merged.genres = incoming.genres;
  if (incoming.anilist_id) merged.anilist_id = incoming.anilist_id;
  if (incoming.format) merged.format = incoming.format;
  if (incoming.user_score) merged.user_score = incoming.user_score;
  delete merged.currentEpisode;
  return merged;
}
function refreshAfterAniListImport() {
  updateWatchedBtn();
  updateWatchingBtn();
  updateFavBtn();
  if (currentView === "watched") {
    currentItems = personalListItems(watched, watchedData());
    statusEl.textContent = watched.size
      ? `✅ Your Watched List — ${watched.size} anime`
      : "Your watched list is empty. Mark some anime as Watched first.";
    render();
  } else if (currentView === "watching") {
    showWatching();
  } else if (currentView === "favourites") {
    showFavourites();
  } else if (currentItems.length) {
    render();
  }
}
function applyAniListImport(plan) {
  const counts = {
    addedWatched: 0, addedWatching: 0, addedFavourites: 0, already: 0
  };
  const watchedMap = watchedData();
  const watchingMap = watchingData();
  const favouriteMap = favouriteData();

  // Watching first: it wins over Watched (v63 mutual exclusivity).
  for (const {anime, progress} of plan.watching) {
    const id = anime.mal_id;
    const wasWatching = watching.has(id);
    const wasWatched = watched.has(id);
    const existingProgress = Number(watchingMap[id]?.currentEpisode) || 0;
    const total = Number(anime.episodes) > 0 ? Number(anime.episodes) : null;
    let nextProgress = Math.max(existingProgress, progress || 0);
    if (total !== null) nextProgress = Math.min(nextProgress, total);
    watching.add(id);
    watchingMap[id] = {
      ...mergeImportedAnimeData(watchingMap[id] || watchedMap[id], anime),
      currentEpisode: nextProgress
    };
    if (wasWatched) {
      watched.delete(id);
      delete watchedMap[id];
    }
    if (wasWatching) counts.already++; else counts.addedWatching++;
  }

  for (const anime of plan.watched) {
    const id = anime.mal_id;
    if (watching.has(id)) { counts.already++; continue; } // Watching wins
    const wasWatched = watched.has(id);
    watched.add(id);
    watchedMap[id] = mergeImportedAnimeData(watchedMap[id], anime);
    if (wasWatched) counts.already++; else counts.addedWatched++;
  }

  for (const anime of plan.favourites) {
    const id = anime.mal_id;
    const wasFavourite = favourites.has(id);
    favourites.add(id);
    favouriteMap[id] = mergeImportedAnimeData(
      favouriteMap[id] || watchedMap[id] || watchingMap[id], anime);
    if (wasFavourite) counts.already++; else counts.addedFavourites++;
  }

  localStorage.setItem("watchedAnimeData", JSON.stringify(watchedMap));
  localStorage.setItem("watchingAnimeData", JSON.stringify(watchingMap));
  localStorage.setItem("favouriteAnimeData", JSON.stringify(favouriteMap));
  // save* persists ids locally and schedules the Firestore full-overwrite
  // save when logged in; Watched/Favourites also invalidate For You cache.
  saveWatched();
  saveWatching();
  saveFavourites();
  refreshAfterAniListImport();
  return counts;
}
function aniListErrorMessage(status, payload, username) {
  const messages = (payload?.errors || []).map(e => String(e?.message || "")).join(" ");
  const lower = messages.toLowerCase();
  if (status === 429 || lower.includes("too many requests") || lower.includes("rate limit")) {
    return "AniList is rate-limiting requests right now. Wait a minute and try again.";
  }
  if (lower.includes("private")) {
    return `“${username}” has a private AniList list. Make the list public on AniList, then try again.`;
  }
  if (status === 404 || lower.includes("not found")) {
    return `AniList user “${username}” was not found. Check the username and make sure the list is public.`;
  }
  if (status >= 500) return "AniList is having trouble right now. Try again in a little while.";
  return messages
    ? `AniList could not return that list: ${messages}`
    : "AniList could not return that list. Check the username and that the list is public.";
}
async function importAniList() {
  if (importingWatched) return;
  const username = cleanAniListUsername(anilistUsernameEl?.value);
  importSummaryEl.hidden = true;
  importSummaryEl.innerHTML = "";
  if (!username) {
    importProgressEl.hidden = false;
    importProgressEl.textContent = "Enter an AniList username first.";
    anilistUsernameEl?.focus();
    return;
  }
  importingWatched = true;
  cancelImportWatched = false;
  anilistAbortController = new AbortController();
  doImportBtn.disabled = true;
  if (anilistImportBtn) {
    anilistImportBtn.disabled = true;
    anilistImportBtn.textContent = "Importing from AniList...";
  }
  if (anilistUsernameEl) anilistUsernameEl.disabled = true;
  if (anilistPlanningEl) anilistPlanningEl.disabled = true;
  importTextEl.disabled = true;
  if (importTargetEl) importTargetEl.disabled = true;
  closeImportBtn.textContent = "Cancel import";
  importProgressEl.hidden = false;
  importProgressEl.textContent = `Fetching ${username}'s public AniList list...`;
  try {
    const response = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: {"Content-Type": "application/json", "Accept": "application/json"},
      body: JSON.stringify({query: ANILIST_QUERY, variables: {userName: username}}),
      signal: anilistAbortController.signal
    });
    let payload = null;
    try { payload = await response.json(); } catch { /* handled below */ }
    const data = payload?.data;
    const hasCollection = !!data?.MediaListCollection;
    const hasUser = !!data?.User;
    if (!response.ok || !hasCollection || !hasUser) {
      throw new Error(aniListErrorMessage(response.status, payload, username));
    }
    if (cancelImportWatched) throw new DOMException("Cancelled", "AbortError");
    const plan = planAniListImport(data, !!anilistPlanningEl?.checked);
    const counts = applyAniListImport(plan);
    const s = plan.summary;
    const noMal = s.noMalId + s.favouriteNoMalId;
    const skipped = s.skippedPlanning + s.skippedDropped + s.skippedOther + noMal;
    importProgressEl.textContent = `Done — imported ${data.User.name || username}'s AniList list.`;
    importSummaryEl.hidden = false;
    importSummaryEl.innerHTML =
      `<p><strong>AniList import complete.</strong> ` +
      `Added ${counts.addedWatched} Watched · ${counts.addedWatching} Watching · ` +
      `${counts.addedFavourites} Favourites · Already there ${counts.already} · Skipped ${skipped}</p>` +
      `<p>Skipped: Planning ${s.skippedPlanning} · Dropped ${s.skippedDropped}` +
      (s.skippedOther ? ` · Other ${s.skippedOther}` : "") +
      ` · No MyAnimeList ID ${noMal}</p>`;
    showToast(`AniList imported: +${counts.addedWatched} Watched, ` +
      `+${counts.addedWatching} Watching, +${counts.addedFavourites} Favourites`);
  } catch (err) {
    const cancelled = cancelImportWatched || err?.name === "AbortError";
    const message = cancelled
      ? "AniList import cancelled. Nothing was changed."
      : (err instanceof TypeError
        ? "Could not reach AniList. Check your internet and try again."
        : (err?.message || "AniList import failed. Try again."));
    importProgressEl.textContent = message;
    importSummaryEl.hidden = false;
    importSummaryEl.innerHTML = `<p>${escapeHtml(message)}</p>`;
    if (!cancelled) console.error("AniList import failed", err);
  } finally {
    importingWatched = false;
    anilistAbortController = null;
    doImportBtn.disabled = false;
    syncImportTargetLabel();
    if (anilistImportBtn) {
      anilistImportBtn.disabled = false;
      anilistImportBtn.textContent = "Import AniList list";
    }
    if (anilistUsernameEl) anilistUsernameEl.disabled = false;
    if (anilistPlanningEl) anilistPlanningEl.disabled = false;
    importTextEl.disabled = false;
    if (importTargetEl) importTargetEl.disabled = false;
    closeImportBtn.textContent = "Close";
  }
}

function syncImportTargetLabel() {
  if (!importingWatched) {
    doImportBtn.textContent = importTargetEl && importTargetEl.value === "watching"
      ? "Import to Currently Watching" : "Import to Watched";
  }
}
if (importTargetEl) importTargetEl.addEventListener("change", syncImportTargetLabel);
document.getElementById("importBtn").addEventListener("click", () => {
  importModal.hidden = false;
  if (anilistUsernameEl) anilistUsernameEl.focus(); else importTextEl.focus();
});
doImportBtn.addEventListener("click", importAnimeList);
if (anilistImportBtn) anilistImportBtn.addEventListener("click", importAniList);
if (anilistUsernameEl) anilistUsernameEl.addEventListener("keydown", e => {
  if (e.key === "Enter") { e.preventDefault(); importAniList(); }
});
closeImportBtn.addEventListener("click", () => {
  if (importingWatched) {
    cancelImportWatched = true;
    if (anilistAbortController) anilistAbortController.abort();
    closeImportBtn.textContent = "Stopping...";
  }
  else importModal.hidden = true;
});
importModal.addEventListener("click", e => {
  if (e.target === importModal && !importingWatched) importModal.hidden = true;
});
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && !importModal.hidden && !importingWatched) importModal.hidden = true;
});


// Hamburger drawer (left sidebar): Home / Watched / Watching / Favourites / Import / Login
(function sideDrawer(){
  const drawer = document.getElementById("sideDrawer");
  const backdrop = document.getElementById("drawerBackdrop");
  const burger = document.getElementById("hamburgerBtn");
  if (!drawer || !backdrop || !burger) return;
  let hideTimer = null;
  function openDrawer(){
    clearTimeout(hideTimer);
    backdrop.hidden = false;
    requestAnimationFrame(() => {
      backdrop.classList.add("show");
      drawer.classList.add("open");
    });
    drawer.setAttribute("aria-hidden", "false");
    burger.setAttribute("aria-expanded", "true");
    burger.setAttribute("aria-label", "Close menu");
    document.body.classList.add("drawer-open");
  }
  function closeDrawer(){
    backdrop.classList.remove("show");
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    burger.setAttribute("aria-expanded", "false");
    burger.setAttribute("aria-label", "Open menu");
    document.body.classList.remove("drawer-open");
    hideTimer = setTimeout(() => { backdrop.hidden = true; }, 380);
  }
  burger.addEventListener("click", () => {
    drawer.classList.contains("open") ? closeDrawer() : openDrawer();
  });
  backdrop.addEventListener("click", closeDrawer);
  document.getElementById("drawerCloseBtn").addEventListener("click", closeDrawer);
  const drawerWordmark = document.getElementById("drawerWordmark");
  if (drawerWordmark) {
    drawerWordmark.addEventListener("click", closeDrawer);
    drawerWordmark.addEventListener("keydown", e => {
      if (e.key === "Enter" || e.key === " ") closeDrawer();
    });
  }
  drawer.querySelectorAll(".drawer-nav button").forEach(btn =>
    btn.addEventListener("click", closeDrawer));
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && drawer.classList.contains("open")) closeDrawer();
  });
})();

// Elastic pull: stretch the page when pulling down at the very top, spring back on release
(function elasticPull(){
  const app = document.querySelector(".app");
  let startY = null, pulling = false;
  const MAX = 110;
  function begin(y, target){
    if (window.scrollY > 0) return;
    if (document.body.classList.contains("drawer-open")) return;
    if (target.closest(".side-drawer, .drawer-backdrop, .hamburger")) return;
    // v65: never start a pull from a tappable control. Category buttons sit
    // near the top (scrollY 0), so a tap with slight downward finger drift
    // crossed the pull threshold, touchmove called preventDefault(), and
    // the browser cancelled the click — category "sometimes" didn't switch.
    // (The mousedown path already excluded buttons; touch did not.)
    if (target.closest("button, a, input, textarea, select, label, [role='button']")) return;
    startY = y; pulling = false;
    app.classList.remove("elastic-snap");
  }
  function move(y, ev){
    if (startY === null) return;
    const dy = y - startY;
    if (dy <= 0 || window.scrollY > 0) { if (pulling) release(); return; }
    if (dy > 8) {
      pulling = true;
      if (ev && ev.cancelable) ev.preventDefault();
      const stretch = MAX * (1 - Math.exp(-dy / 160)); // rubber-band damping
      app.style.transform = `translateY(${stretch.toFixed(1)}px)`;
    }
  }
  function release(){
    if (startY === null) return;
    startY = null;
    if (!pulling) return;
    pulling = false;
    app.classList.add("elastic-snap");
    app.style.transform = "translateY(0)";
    setTimeout(() => { app.classList.remove("elastic-snap"); app.style.transform = ""; }, 800);
  }
  document.addEventListener("touchstart", e => begin(e.touches[0].clientY, e.target), {passive:true});
  document.addEventListener("touchmove", e => move(e.touches[0].clientY, e), {passive:false});
  document.addEventListener("touchend", release);
  document.addEventListener("touchcancel", release);
  document.addEventListener("mousedown", e => {
    if (e.target.closest("button, a, input, textarea, select, label")) return;
    begin(e.clientY, e.target);
  });
  document.addEventListener("mousemove", e => { if (startY !== null && e.buttons) move(e.clientY, null); });
  document.addEventListener("mouseup", release);
})();


/* Sakura petals + stars background (lightweight, decorative) */
(function(){
  const cv=document.getElementById('sakuraCanvas'); if(!cv) return;
  if(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const ctx=cv.getContext('2d'); let W,H,petals=[],stars=[],raf;
  const N = Math.min(42, Math.max(18, Math.floor(innerWidth/36)));
  function resize(){ W=cv.width=innerWidth; H=cv.height=innerHeight; }
  function petal(init){ return {x:Math.random()*W, y:init?Math.random()*H:-20, s:5+Math.random()*8,
    vy:.45+Math.random()*.9, vx:-.35+Math.random()*.7, rot:Math.random()*Math.PI*2,
    vr:(Math.random()-.5)*.03, sway:Math.random()*Math.PI*2, a:.35+Math.random()*.5}; }
  function init(){ resize(); petals=Array.from({length:N},()=>petal(true));
    stars=Array.from({length:70},()=>({x:Math.random()*W,y:Math.random()*H,r:Math.random()*1.4+.3,p:Math.random()*Math.PI*2})); }
  function drawPetal(p){ ctx.save(); ctx.translate(p.x,p.y); ctx.rotate(p.rot);
    ctx.globalAlpha=p.a; ctx.fillStyle='#fda4af';
    ctx.beginPath(); ctx.moveTo(0,-p.s);
    ctx.bezierCurveTo(p.s*.9,-p.s*.5,p.s*.7,p.s*.7,0,p.s);
    ctx.bezierCurveTo(-p.s*.7,p.s*.7,-p.s*.9,-p.s*.5,0,-p.s); ctx.fill();
    ctx.globalAlpha=p.a*.7; ctx.fillStyle='#fff1f2';
    ctx.beginPath(); ctx.ellipse(0,0,p.s*.28,p.s*.55,0,0,Math.PI*2); ctx.fill(); ctx.restore(); }
  let t=0;
  function tick(){ t+=.016; ctx.clearRect(0,0,W,H);
    for(const st of stars){ ctx.globalAlpha=.25+.55*Math.abs(Math.sin(t*1.4+st.p));
      ctx.fillStyle='#e0e7ff'; ctx.beginPath(); ctx.arc(st.x,st.y,st.r,0,Math.PI*2); ctx.fill(); }
    ctx.globalAlpha=1;
    for(let i=0;i<petals.length;i++){ const p=petals[i];
      p.sway+=.02; p.x+=p.vx+Math.sin(p.sway)*.55; p.y+=p.vy; p.rot+=p.vr;
      if(p.y>H+24||p.x<-30||p.x>W+30) petals[i]=petal(false);
      drawPetal(p); }
    raf=requestAnimationFrame(tick); }
  init(); tick();
  let rz; addEventListener('resize',()=>{clearTimeout(rz); rz=setTimeout(init,180);});
  document.addEventListener('visibilitychange',()=>{ if(document.hidden) cancelAnimationFrame(raf); else tick(); });
})();




/* ===== v68: vibration feel on button taps =====
   Tiny haptic tick so buttons feel physical on the phone. Delegated
   pointerdown covers dynamically rendered card/pagination buttons.
   Never preventDefault: v65 mobile tap fix stays intact. */
(function vibrationFeel(){
  if (!navigator.vibrate) return; // unsupported browser: do nothing
  const reduceMotion = window.matchMedia &&
    matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduceMotion) return;
  const SELECTOR = ".moods button, .card-actions button, .fav-btn, " +
    ".pagination .page-btn, .drawer-item, .login-submit, .auth-tab, .share-btn, .clear-filters, .logout-btn, .logout-all-btn";
  let lastVibe = 0;
  document.addEventListener("pointerdown", e => {
    if (e.pointerType !== "touch") return;
    const btn = e.target.closest(SELECTOR);
    if (!btn || btn.disabled) return;
    const now = Date.now();
    if (now - lastVibe < 90) return; // no buzz spam on rapid taps
    lastVibe = now;
    // Favourite gets a slightly stronger double tick; rest a single 10ms.
    navigator.vibrate(btn.classList.contains("fav-btn") ? [15, 40, 15] : 10);
  }, { passive: true });
})();

/* ===== v69: For You recommendations, filter/sort, PWA, share list ===== */
function animeYear(a){ return Number(a?.year ?? a?.aired?.prop?.from?.year) || 0; }
function applyObserverFilters(items){
  // Personal lists keep their own order; filters apply to browsing views.
  if (!["browse", "foryou"].includes(currentView)) return items;
  let out = items.filter(a => {
    if (observerFilters.year && animeYear(a) !== Number(observerFilters.year)) return false;
    if (observerFilters.minScore && !(Number(a.score) >= observerFilters.minScore)) return false;
    return true;
  });
  const by = {
    rating: (x, y) => (Number(y.score) || 0) - (Number(x.score) || 0),
    year: (x, y) => animeYear(y) - animeYear(x),
    popularity: (x, y) => (Number(x.popularity) || 1e9) - (Number(y.popularity) || 1e9),
    title: (x, y) => String(x.title_english || x.title || "")
      .localeCompare(String(y.title_english || y.title || ""))
  }[observerFilters.sort];
  if (by) out = [...out].sort(by);
  return out;
}
function observerFilteredUrl(url){
  // Only /anime search-style endpoints accept these params; seasons/top
  // fall back to client-side filtering in render().
  if (!url.includes("/anime?")) return url;
  const u = new URL(url);
  if (observerFilters.year) {
    u.searchParams.set("start_date", `${observerFilters.year}-01-01`);
    u.searchParams.set("end_date", `${observerFilters.year}-12-31`);
  }
  if (observerFilters.minScore) u.searchParams.set("min_score", String(observerFilters.minScore));
  const sortMap = {rating: ["score", "desc"], year: ["start_date", "desc"],
    popularity: ["popularity", "asc"], title: ["title", "asc"]};
  const mapped = sortMap[observerFilters.sort];
  if (mapped) { u.searchParams.set("order_by", mapped[0]); u.searchParams.set("sort", mapped[1]); }
  return u.toString();
}
function updateShareBar(){
  const bar = document.getElementById("shareBar");
  if (!bar) return;
  const showShare = currentView === "watched" && watched.size > 0;
  const showAdd = currentView === "shared" && sharedListIds.length > 0;
  bar.hidden = !(showShare || showAdd);
  document.getElementById("shareBarBtn").hidden = !showShare;
  document.getElementById("addSharedBtn").hidden = !showAdd;
  const fyBar = document.getElementById("forYouBar");
  if (fyBar) fyBar.hidden = currentView !== "foryou";
}
window.__observerV69 = {applyFilters: applyObserverFilters,
  filteredUrl: observerFilteredUrl, updateShareBar};

// --- Filter bar wiring ---
(function filterBar(){
  const yearSel = document.getElementById("filterYear");
  const scoreSel = document.getElementById("filterScore");
  const sortSel = document.getElementById("filterSort");
  const dot = document.getElementById("filterDot");
  const bar = document.getElementById("filterBar");
  if (!yearSel) return;
  const thisYear = new Date().getFullYear();
  for (let y = thisYear + 1; y >= 1990; y--) {
    const o = document.createElement("option"); o.value = y; o.textContent = y; yearSel.appendChild(o);
  }
  // v74: filters stay collapsed on desktop and mobile until tapped.
  function syncDot(){
    dot.hidden = !(observerFilters.year || observerFilters.minScore ||
      observerFilters.sort !== "default");
  }
  function onChange(){
    observerFilters.year = yearSel.value;
    observerFilters.minScore = Number(scoreSel.value) || 0;
    observerFilters.sort = sortSel.value;
    syncDot();
    // Reload through the API where the endpoint supports the params,
    // otherwise just re-render the current page client-side.
    if (lastBrowse.type === "mode" && modes[lastBrowse.mode] &&
        modes[lastBrowse.mode]().includes("/anime?")) {
      currentUrl = observerFilteredUrl(modes[lastBrowse.mode]());
      load(currentUrl, 1);
    } else if (lastBrowse.type === "search" && lastBrowse.query) {
      currentUrl = observerFilteredUrl(
        `${API}/anime?q=${encodeURIComponent(lastBrowse.query)}&order_by=score&sort=desc&sfw=true&limit=24`);
      load(currentUrl, 1);
    } else render();
  }
  [yearSel, scoreSel, sortSel].forEach(el => el.addEventListener("change", onChange));
  document.getElementById("clearFiltersBtn").addEventListener("click", () => {
    yearSel.value = ""; scoreSel.value = "0"; sortSel.value = "default"; onChange();
  });
})();

// --- For You recommendations ---
async function fetchAnimeDetails(ids){
  const out = [];
  for (let i = 0; i < ids.length; i += 8) {
    const batch = ids.slice(i, i + 8);
    const items = await Promise.all(batch.map(async id => {
      try {
        const res = await fetch(`${API}/anime/${id}`);
        if (!res.ok) return null;
        return (await res.json()).data;
      } catch { return null; }
    }));
    out.push(...items.filter(Boolean));
  }
  return out;
}
function setForYouUpdated(ts){
  const el = document.getElementById("forYouUpdated");
  if (!el) return;
  if (!ts) { el.textContent = ""; return; }
  const when = new Date(ts).toLocaleString("en-IN",
    {day: "numeric", month: "short", hour: "numeric", minute: "2-digit"});
  el.textContent = `Updated ${when}`;
}
function setForYouRefreshing(on){
  const btn = document.getElementById("forYouRefreshBtn");
  if (!btn) return;
  btn.disabled = !!on;
  btn.classList.toggle("refreshing", !!on);
  btn.lastChild.textContent = on ? " Refreshing\u2026" : " Refresh";
}
async function loadForYou(forceRefresh = false){
  if (forceRefresh) invalidateForYouCache();
  const reqId = ++browseRequestId;
  currentView = "foryou";
  statusEl.textContent = "";
  if (paginationEl) paginationEl.hidden = true;
  const favItems = personalListItems(favourites, favouriteData());
  const watchedItems = personalListItems(watched, watchedData());
  const seeds = [];
  const seenSeed = new Set();
  [...favItems.map(a => ({a, w: 2})), ...watchedItems.map(a => ({a, w: 1}))]
    .forEach(({a, w}) => {
      const id = Number(a.mal_id);
      if (id && !seenSeed.has(id) && seeds.length < 8) {
        seenSeed.add(id);
        seeds.push({id, title: a.title_english || a.title || "an anime you liked", w});
      }
    });
  if (!seeds.length) {
    setForYouUpdated(null);
    currentItems = []; totalPages = 1;
    statusEl.textContent = "For You needs a little taste first — mark some anime as Watched or tap the heart on favourites, then come back.";
    resultsEl.innerHTML = "<p>Your recommendations will appear here once you have watched or favourited a few anime.</p>";
    updateShareBar();
    return;
  }
  showSkeletons(8);
  const seedKey = seeds.map(s => s.id).sort((x, y) => x - y).join(",");
  try {
    const cached = JSON.parse(localStorage.getItem("observerForYouCache") || "null");
    if (cached && cached.seedKey === seedKey &&
        Date.now() - cached.ts < 24 * 60 * 60 * 1000 && Array.isArray(cached.items)) {
      if (reqId !== browseRequestId) return;
      currentItems = cached.items.filter(a =>
        !watched.has(a.mal_id) && !watching.has(a.mal_id) && !favourites.has(a.mal_id));
      totalPages = 1;
      statusEl.textContent = `For You — picked from your ${seeds.length} favourites & watched anime`;
      setForYouUpdated(cached.ts);
      setForYouRefreshing(false);
      render();
      return;
    }
  } catch { /* cache is optional */ }
  try {
    const scored = new Map();
    await Promise.all(seeds.map(async seed => {
      try {
        const res = await fetch(`${API}/anime/${seed.id}/recommendations`);
        if (!res.ok) return;
        const json = await res.json();
        (json.data || []).slice(0, 40).forEach(rec => {
          const id = Number(rec.entry?.mal_id);
          if (!id || watched.has(id) || watching.has(id) || favourites.has(id)) return;
          const prev = scored.get(id) || {id, score: 0, reason: seed.title, best: 0};
          const add = (Number(rec.votes) || 1) * seed.w;
          prev.score += add;
          if (add > prev.best) { prev.best = add; prev.reason = seed.title; }
          scored.set(id, prev);
        });
      } catch { /* one seed failing must not kill the page */ }
    }));
    if (reqId !== browseRequestId) { if (currentView === "foryou") setForYouRefreshing(false); return; }
    const top = [...scored.values()].sort((x, y) => y.score - x.score).slice(0, 24);
    const details = await fetchAnimeDetails(top.map(t => t.id));
    if (reqId !== browseRequestId) { if (currentView === "foryou") setForYouRefreshing(false); return; }
    const reasonById = new Map(top.map(t => [t.id, t.reason]));
    const orderById = new Map(top.map((t, i) => [t.id, i]));
    currentItems = details
      .map(a => ({...a, _reason: `Because you liked ${reasonById.get(a.mal_id) || "your favourites"}`}))
      .sort((x, y) => (orderById.get(x.mal_id) ?? 99) - (orderById.get(y.mal_id) ?? 99));
    totalPages = 1;
    statusEl.textContent = currentItems.length
      ? `For You — picked from your ${seeds.length} favourites & watched anime`
      : "No fresh recommendations right now. Favourite a few more anime and try again.";
    const freshTs = Date.now();
    try {
      localStorage.setItem("observerForYouCache",
        JSON.stringify({ts: freshTs, seedKey, items: currentItems}));
    } catch { /* storage full: skip cache */ }
    setForYouUpdated(freshTs);
    setForYouRefreshing(false);
    render();
  } catch (err) {
    if (reqId !== browseRequestId) return;
    resultsEl.innerHTML = "";
    setForYouRefreshing(false);
    statusEl.textContent = "Could not load recommendations right now. Please try again.";
    console.error(err);
  }
}

document.getElementById("forYouRefreshBtn")?.addEventListener("click", () => loadForYou(true));

// --- Share list ---
function encodeSharedIds(ids){ return ids.map(id => Number(id).toString(36)).join("."); }
function decodeSharedIds(text){
  return String(text || "").split(".").map(p => parseInt(p, 36))
    .filter(n => Number.isFinite(n) && n > 0);
}
async function copyText(text){
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; }
    ta.remove();
    return ok;
  }
}
async function shareMyList(){
  if (!watched.size) { showToast("Your Watched list is empty — mark some anime first."); return; }
  let ids = [...watched];
  let url = `${location.origin}${location.pathname}?shared=${encodeSharedIds(ids)}`;
  let note = "";
  if (url.length > 1800) {
    // Very long lists make fragile URLs: share favourites first, then fill.
    const favFirst = [...favourites].filter(id => watched.has(id));
    const rest = ids.filter(id => !favourites.has(id));
    ids = [];
    for (const id of [...favFirst, ...rest]) {
      const trial = `${location.origin}${location.pathname}?shared=${encodeSharedIds([...ids, id])}`;
      if (trial.length > 1800) break;
      ids.push(id);
    }
    url = `${location.origin}${location.pathname}?shared=${encodeSharedIds(ids)}`;
    note = ` (first ${ids.length} of ${watched.size} — list too long for one link)`;
  }
  if (navigator.share) {
    try { await navigator.share({title: "My Observer anime list", url}); return; }
    catch { /* user cancelled or share failed: fall through to copy */ }
  }
  const ok = await copyText(url);
  showToast(ok ? `Share link copied — ${ids.length} anime${note}`
               : "Could not copy automatically. Long-press the address bar to copy the link.");
}
async function loadSharedList(param){
  const reqId = ++browseRequestId;
  currentView = "shared";
  lastBrowse = {type: "shared", mode: "", query: ""};
  sharedListIds = decodeSharedIds(param).slice(0, 300);
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  hideGlide();
  if (!sharedListIds.length) {
    statusEl.textContent = "That share link looks empty or broken.";
    resultsEl.innerHTML = "";
    return;
  }
  statusEl.textContent = "";
  showSkeletons(8);
  const details = await fetchAnimeDetails(sharedListIds);
  if (reqId !== browseRequestId) return;
  const order = new Map(sharedListIds.map((id, i) => [id, i]));
  currentItems = details.sort((x, y) => (order.get(x.mal_id) ?? 99) - (order.get(y.mal_id) ?? 99));
  totalPages = 1;
  statusEl.textContent = `Shared list — ${currentItems.length} anime. Like it? Add them all to your Watched list below.`;
  render();
}
document.getElementById("shareListBtn")?.addEventListener("click", shareMyList);
document.getElementById("shareBarBtn")?.addEventListener("click", shareMyList);
document.getElementById("addSharedBtn")?.addEventListener("click", () => {
  let added = 0;
  currentItems.forEach(a => {
    const id = Number(a.mal_id);
    if (!id || watched.has(id)) return;
    watched.add(id);
    saveWatchedData(a);
    if (watching.has(id)) removeWatchingEntry(id);
    added++;
  });
  saveWatched(); saveWatching();
  updateWatchedBtn(); updateWatchingBtn();
  showToast(added ? `Added ${added} anime to your Watched list` : "All of these are already in your Watched list");
  render();
});

// --- PWA: service worker + install prompt ---
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(err =>
      console.warn("Observer service worker not registered:", err));
  });
}
let deferredInstallPrompt = null;
window.addEventListener("beforeinstallprompt", e => {
  e.preventDefault();
  deferredInstallPrompt = e;
  const btn = document.getElementById("installBtn");
  if (btn) btn.hidden = false;
});
document.getElementById("installBtn")?.addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  try { await deferredInstallPrompt.userChoice; } catch { /* dismissed */ }
  deferredInstallPrompt = null;
  document.getElementById("installBtn").hidden = true;
});
window.addEventListener("appinstalled", () => {
  const btn = document.getElementById("installBtn");
  if (btn) btn.hidden = true;
  showToast("Observer installed — find it on your home screen");
});

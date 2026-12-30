const API = "https://api.tenrai.org/v1";
const resultsEl = document.getElementById("results");
const statusEl = document.getElementById("status");
const loadMoreBtn = document.getElementById("loadMoreBtn");
const hideWatchedEl = document.getElementById("hideWatched");
const searchInput = document.getElementById("searchInput");

let currentUrl = "";
let currentPage = 1;
let hasNextPage = false;
let currentItems = [];

const watched = new Set(JSON.parse(localStorage.getItem("watchedAnime") || "[]"));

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
  localStorage.setItem("watchedAnime", JSON.stringify([...watched]));
}

function escapeHtml(text = "") {
  return text.replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

function render() {
  const hide = hideWatchedEl.checked;
  const items = currentItems.filter(a => !hide || !watched.has(a.mal_id));
  resultsEl.innerHTML = items.map(a => {
    const title = a.title_english || a.title;
    const img = a.images?.jpg?.large_image_url || a.images?.jpg?.image_url || "";
    const genres = [...(a.genres || []), ...(a.themes || [])].slice(0, 3)
      .map(g => `<span class="tag">${escapeHtml(g.name)}</span>`).join("");
    const synopsis = a.synopsis ? escapeHtml(a.synopsis.slice(0, 180)) + "..." : "No synopsis available yet.";
    const isWatched = watched.has(a.mal_id);
    return `<article class="card">
      ${img ? `<img src="${img}" alt="${escapeHtml(title)} poster" loading="lazy">` : ""}
      <div class="card-body">
        <div>${genres}</div>
        <h2>${escapeHtml(title)}</h2>
        <p class="meta">⭐ ${a.score ?? "N/A"} · ${a.year ?? a.aired?.prop?.from?.year ?? "TBA"} · ${a.episodes ?? "?"} episodes</p>
        <p>${synopsis}</p>
        <div class="watch-row">
          <a class="watch-btn" href="https://www.crunchyroll.com/search?q=${encodeURIComponent(title)}" target="_blank" rel="noopener">▶️ Crunchyroll</a>
          <a class="watch-btn" href="https://www.netflix.com/search?q=${encodeURIComponent(title)}" target="_blank" rel="noopener">▶️ Netflix</a>
          <a class="watch-btn" href="https://www.youtube.com/results?search_query=${encodeURIComponent(title + ' anime episode 1')}" target="_blank" rel="noopener">▶️ YouTube</a>
          <a class="watch-btn" href="https://www.primevideo.com/search?phrase=${encodeURIComponent(title)}" target="_blank" rel="noopener">▶️ Prime Video</a>
          <a class="watch-btn" href="https://www.hotstar.com/in/explore?search_query=${encodeURIComponent(title)}" target="_blank" rel="noopener">▶️ Hotstar</a>
        </div>
        <a href="${a.url}" target="_blank" rel="noopener">View on MyAnimeList</a>
        <button class="watched-btn ${isWatched ? "done" : ""}" data-id="${a.mal_id}">
          ${isWatched ? "✅ Watched" : "Mark as Watched"}
        </button>
      </div>
    </article>`;
  }).join("") || "<p>No anime found. Try another search.</p>";

  document.querySelectorAll(".watched-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const id = Number(btn.dataset.id);
      watched.has(id) ? watched.delete(id) : watched.add(id);
      saveWatched();
      const found = currentItems.find(a => a.mal_id === id);
      if (found) saveWatchedData(found);
      render();
    });
  });
  loadMoreBtn.hidden = !hasNextPage;
}

async function load(url, page = 1, append = false) {
  statusEl.textContent = "Loading anime...";
  try {
    const joiner = url.includes("?") ? "&" : "?";
    const res = await fetch(`${url}${joiner}page=${page}`);
    if (!res.ok) throw new Error("API error " + res.status);
    const json = await res.json();
    const data = Array.isArray(json.data) ? json.data : [json.data];
    currentItems = append ? [...currentItems, ...data] : data;
    currentPage = page;
    hasNextPage = Boolean(json.pagination?.has_next_page);
    const total = json.pagination?.items?.total;
    statusEl.textContent = total
      ? `Showing ${currentItems.length} of ${total.toLocaleString()} anime. Use Load More for more.`
      : `Showing ${currentItems.length} anime.`;
    render();
  } catch (err) {
    statusEl.textContent = "Could not load anime right now. Please wait a few seconds and try again.";
    console.error(err);
  }
}


// Popular anime with official English dubs (MyAnimeList IDs)
const DUB_IDS = [16498,5114,1535,9253,11061,30276,40748,38000,31964,21,20,1735,813,23755,28977,20583,9919,1575,30,199,13601,9989,11757,21881,30831,35760,38691,40028,4224,6702,34572,31240,37521,39535,48661,52991,52299,44511,47778,41467,50265,47917,51179,49387,48583,52034,51009,54898];
let dubCache = null;
async function loadDub() {
  statusEl.textContent = "Loading English dub anime...";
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
    currentItems = dubCache;
    hasNextPage = false;
    statusEl.textContent = `Showing ${currentItems.length} popular anime with English dub.`;
    render();
  } catch (err) {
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
  glidePill.style.width = btn.offsetWidth + "px";
  glidePill.style.height = btn.offsetHeight + "px";
  glidePill.style.transform = `translate(${btn.offsetLeft}px, ${btn.offsetTop}px)`;
  glidePill.style.opacity = "1";
  if (!animate) requestAnimationFrame(() => glidePill.classList.remove("no-anim"));
}
function hideGlide() { glidePill.style.opacity = "0"; }
function syncGlide() {
  moveGlide(document.querySelector("button[data-mode].active"), false);
}
window.addEventListener("resize", syncGlide);
window.addEventListener("load", syncGlide);

function setMode(mode, btn) {
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  if (btn) btn.classList.add("active");
  moveGlide(btn);
  if (mode === "dub") { loadDub(); return; }
  currentUrl = modes[mode]();
  load(currentUrl, 1, false);
}

document.querySelectorAll("button[data-mode]").forEach(btn => {
  btn.addEventListener("click", () => setMode(btn.dataset.mode, btn));
});

function doSearch() {
  const q = searchInput.value.trim();
  if (!q) return;
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  hideGlide();
  currentUrl = `${API}/anime?q=${encodeURIComponent(q)}&order_by=score&sort=desc&sfw=true&limit=24`;
  load(currentUrl, 1, false);
}
document.getElementById("searchBtn").addEventListener("click", doSearch);
searchInput.addEventListener("keydown", e => { if (e.key === "Enter") doSearch(); });

document.getElementById("randomBtn").addEventListener("click", async () => {
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  hideGlide();
  statusEl.textContent = "Picking a random anime...";
  try {
    const res = await fetch(`${API}/random/anime`);
    if (!res.ok) throw new Error("API error " + res.status);
    const json = await res.json();
    currentItems = [json.data];
    hasNextPage = false;
    statusEl.textContent = "Your random pick:";
    render();
  } catch (err) {
    statusEl.textContent = "Random pick failed. Try again in a few seconds.";
  }
});

hideWatchedEl.addEventListener("change", render);
loadMoreBtn.addEventListener("click", () => load(currentUrl, currentPage + 1, true));

setMode("season", document.querySelector('[data-mode="season"]'));

// Home, Watched List and demo Login
const watchedData = () => JSON.parse(localStorage.getItem("watchedAnimeData") || "{}");
function saveWatchedData(a){
  const d = watchedData();
  if (watched.has(a.mal_id)) d[a.mal_id] = a; else delete d[a.mal_id];
  localStorage.setItem("watchedAnimeData", JSON.stringify(d));
}
document.getElementById("homeBtn").addEventListener("click", () => {
  searchInput.value = "";
  hideWatchedEl.checked = false;
  setMode("season", document.querySelector('[data-mode="season"]'));
  window.scrollTo({top:0, behavior:"smooth"});
});
document.getElementById("watchedListBtn").addEventListener("click", () => {
  document.querySelectorAll("button[data-mode]").forEach(b => b.classList.remove("active"));
  hideGlide();
  const items = Object.values(watchedData());
  currentItems = items;
  hasNextPage = false;
  statusEl.textContent = items.length
    ? `✅ Your Watched List — ${items.length} anime`
    : "Your watched list is empty. Mark some anime as Watched first.";
  render();
  window.scrollTo({top:0, behavior:"smooth"});
});
const loginModal = document.getElementById("loginModal");
const userBar = document.getElementById("userBar");
function refreshUser(){
  const user = JSON.parse(localStorage.getItem("observerUser") || "null");
  if (user) {
    userBar.hidden = false;
    userBar.innerHTML = `👋 Welcome, <strong>${escapeHtml(user.name)}</strong> <button id="logoutBtn" class="logout-btn">Logout</button>`;
    document.getElementById("loginBtn").textContent = "👤 " + user.name;
    document.getElementById("logoutBtn").addEventListener("click", () => {
      localStorage.removeItem("observerUser"); refreshUser();
    });
  } else {
    userBar.hidden = true;
    document.getElementById("loginBtn").textContent = "👤 Login";
  }
}
document.getElementById("loginBtn").addEventListener("click", () => { loginModal.hidden = false; });
document.getElementById("closeLoginBtn").addEventListener("click", () => { loginModal.hidden = true; });
loginModal.addEventListener("click", e => { if (e.target === loginModal) loginModal.hidden = true; });
document.getElementById("doLoginBtn").addEventListener("click", () => {
  const name = document.getElementById("loginName").value.trim();
  const email = document.getElementById("loginEmail").value.trim();
  if (!name || !email) { alert("Please enter your name and email."); return; }
  localStorage.setItem("observerUser", JSON.stringify({name, email}));
  loginModal.hidden = true;
  refreshUser();
  statusEl.textContent = `Welcome to Observer, ${name}!`;
});
refreshUser();

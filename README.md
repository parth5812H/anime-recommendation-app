# 🎌 Observer

A live anime discovery web app powered by the free [Tenrai API](https://tenrai.org/), which provides MyAnimeList data. No API key is needed, and new or upcoming anime appear automatically.

## Features
- 🆕 New This Season and 🔜 Upcoming anime, updated automatically
- 🏆 Top Rated and 🔥 Most Popular anime
- Mood filters: Isekai, Action, Rom-Com and Dark
- 🔍 Search any anime by name
- 🎲 Surprise Me random anime pick
- Poster, score, year, episode count and synopsis on every card
- ✅ Mark as Watched, 👀 Currently Watching with episode progress (+ / − per anime), and ❤️ Favourites, saved in the browser with localStorage
- 📥 Import a public AniList list by username (Completed → Watched; Watching/Repeating/Paused → Currently Watching with progress; favourites included; Planning optional, Dropped skipped), or paste an anime list into Watched or Currently Watching (a count like “7 ep” sets the starting episode)
- 🏁 Finishing the last episode in Currently Watching (or importing a completed count) moves the anime to Watched automatically; Watched and Currently Watching are mutually exclusive, and removing an anime from a list removes it everywhere (browser + cloud)
- 🔐 Real account login (Firebase Auth) — Watched, Currently Watching and Favourites sync across devices with Cloud Firestore
- 📄 Pagination bar to browse thousands of anime
- 🙈 Hide watched anime
- Responsive design for mobile and desktop

## How to Run
Open `index.html` in your browser. An internet connection is required because data is fetched live from the Tenrai API.

## Built With
- HTML
- CSS
- JavaScript
- Tenrai API (MyAnimeList data)
- AniList GraphQL API (public list import)
- Firebase Authentication + Cloud Firestore

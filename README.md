# Scramble — Map Recon

Pick a city, its map gets scrambled into an N×N grid, drag the tiles back into place.
Inspired by [tripgeo Scrambled Maps](https://www.tripgeo.com/scrambledmaps).

## Geoapify API key

The key is **not** stored in the repo.

- **Production (GitHub Pages):** add a repository secret named `GEOAPIFY_API_KEY`
  (Settings → Secrets and variables → Actions). The Pages workflow writes it into `config.js` at deploy time.
- **Local dev:** `cp config.example.js config.js`, add your key, then serve the folder
  (for example `python3 -m http.server`). `config.js` is gitignored.

> A browser app can't truly hide its key: it ships to every visitor.
> In the [Geoapify dashboard](https://myprojects.geoapify.com/), limit the key to your Pages origin
> (`https://<user>.github.io`) and `localhost`.

## Adding places

Cities live in `cities.js` as `{ "Region": { "Area": ["City", ...] } }`. Add a region by adding a key.

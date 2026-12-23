# Deathwatch Lettering Tool

A static single-page web app (plain HTML, CSS and ES modules, no build step) that puts raised lettering and symbols on 3D models. The app lives in `src/`; libraries and fonts are vendored in `src/vendor` and `src/fonts`. See `README.md` for the feature overview and code layout.

## Testing: always on localhost

All testing happens on a local server. The app must keep working when served from localhost, on every branch.

- `python serve.py` serves `src/` at <http://localhost:8080> (pass another port as an argument if 8080 is taken).
- `docker compose up -d` does the same through nginx, with `src/` mounted live.
- Opening `src/index.html` as a file does not work; the modules and fonts need a web server.

Keep every path in `src/` relative. The live site sits in a subfolder (`/Deathwatch_Lettering_Tool/`), so a path that starts with `/` works on localhost and breaks when published. Do not add absolute URLs to the live site either. GitHub Pages only serves files, so nothing may depend on server rewrites, redirects or custom headers.

## Deploying: GitHub Pages, from `main` only

The live site is <https://fireb1scuit.github.io/Deathwatch_Lettering_Tool/>. `.github/workflows/deploy.yml` publishes the `src/` folder as the site root on every push to `main`. The repository setting **Settings > Pages > Source** has to be **GitHub Actions**.

- A push to `main` publishes, so `main` only gets finished work. Day-to-day work happens on the `dev` branch: commit in small steps and push it regularly. `dev` is merged into `main` when the user says so.
- Work is tested on localhost before it is merged into `main`.
- Do not merge or push to `main` unless the user asks for it.

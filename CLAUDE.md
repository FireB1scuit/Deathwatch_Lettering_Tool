# Deathwatch Lettering Tool

A static single-page web app (plain HTML, CSS and ES modules, no build step) that puts raised lettering and symbols on 3D models. The app lives in `src/`; libraries and fonts are vendored in `src/vendor` and `src/fonts`. See `README.md` for the feature overview and code layout.

## Testing: always on localhost

All testing happens on a local server. The app must keep working when served from localhost, on every branch.

- `python serve.py` serves `src/` at <http://localhost:8080> (pass another port as an argument if 8080 is taken).
- `docker compose up -d` does the same through nginx, with `src/` mounted live.
- Opening `src/index.html` as a file does not work; the modules and fonts need a web server.

Keep every path in `src/` relative and do not add anything that only works on the Firebase domain (absolute URLs to the live site, Firebase SDK calls, Firebase-only rewrites or redirects). If `firebase.json` gains a behaviour the app depends on, `serve.py` and `docker/nginx.conf` need the same behaviour.

## Deploying: Firebase Hosting, from `main` only

The live site is <https://deathwatch-lettering.web.app> (Firebase project `deathwatch-lettering`, free Spark plan). `firebase.json` serves the `src/` folder as the site root.

- Do not deploy from a feature branch or with uncommitted changes. `firebase deploy` uploads whatever is in `src/` on disk, so a deploy from a work-in-progress branch publishes unfinished work.
- Work is tested on localhost until it is merged into `main` and `main` is ready to publish. Only then is Firebase updated.
- Do not run `firebase deploy` unless the user asks for it.
- To publish: check out an up-to-date, clean `main` and run `firebase deploy --only hosting`. If Firebase workflows exist in `.github/workflows/`, a merge to `main` deploys automatically and the manual command is not needed.

# Deathwatch Lettering Tool

A single-page web app that puts raised Deathwatch litany lettering and symbols on any 3D model, ready for printing. Paint a region on the model and it is filled with lines of 3D letters that follow the surface; place symbols that warp to the armour's curve. Everything runs in the browser, nothing is uploaded.

The app lives in [`src/`](src/). The original brief is in [`Concept design/concept.md`](Concept%20design/concept.md).

## Run it locally

The app is plain HTML and ES modules with no build step, but it must be opened through a web server (opening `index.html` as a file will not load the modules or fonts).

**With Docker**

```
docker compose up -d
```

Then open <http://localhost:8080>. `src/` is mounted into the container, so edits and branch switches show up on refresh. Stop it with `docker compose down`.

**Without Docker**

```
python serve.py
```

Then open <http://localhost:8080>. Pass another port as an argument if 8080 is taken (`python serve.py 9000`).

## Deploy on Firebase Hosting

The live site is <https://deathwatch-lettering.web.app>, hosted on the free Firebase Spark plan. [`firebase.json`](firebase.json) serves `src/` as the site root and [`.firebaserc`](.firebaserc) names the Firebase project.

Test on localhost first. The site is only updated from `main`, once `main` is ready to publish:

```
npm install -g firebase-tools
firebase login
git checkout main
git pull
firebase deploy --only hosting
```

The first two commands are needed once per machine. `firebase deploy` uploads whatever is in `src/` on disk, so deploy from a clean `main`, not from a feature branch or with uncommitted changes.

All paths are relative, and every library and font is vendored in `src/vendor` and `src/fonts`, so the site has no outside dependencies.

## Using it

- **Start**: drop an STL or 3MF onto the page, or pick a test model. Dropping a new model (or a saved project) later asks before replacing the current scene.
- **View**: left-drag orbits, right-drag pans, wheel zooms. While a paint tool is active, drag on empty space or hold Alt to orbit.
- **Lettering mode**
  - *Region*: paint an area with the brush (round, square, triangle, single face), the bucket (flood fill limited by angle) or the lasso. Shift erases. Press **Auto-fill** to fill it with litany words, or **Edit text** to type your own and set bold, italic or strike-through on the selected part.
  - *Text line*: click a point on the model and one line of text is placed there.
  - Letter size, spacing, how far the letters stand out and reach in, edge gaps, rotation and alignment are typed in on the right.
- **Symbols mode**: pick a square, circle or triangle (or upload an STL, 3MF or SVG) and click on the model. Move, rotate and scale it with the handles or exact values, duplicate it, bend it by hand, or tick **Warp to the surface**.
- **Main object mode**: rotate the model with the wheels or exact angles, or use **Lay on face** to put a side on the ground. The model always stays centred.
- **Export** (top right): a 3MF with the model, each lettering item and each symbol as separate parts of one object, or a single STL.
- **Save project**: a `.3mf` that opens in Bambu Studio as an assembly and can be dropped back into this tool to keep working.
- **Esc** steps back (closes the text editor, drops the tool, deselects). **Delete** removes the selected item.

### Fonts

Rockwell cannot be shipped with the tool for licence reasons, so the default is Rokkitt, an open slab serif in the same style. To use the real Rockwell, press **Rockwell from this PC** in the Letters section (Chrome and Edge), or **Upload font** and pick the `.ttf` files yourself. Uploaded fonts are stored inside saved projects.

## Code layout

| File | What it does |
| --- | --- |
| `src/index.html`, `src/css/style.css` | Page skeleton and styling |
| `src/js/main.js` | App state, panels, tools, export and project files |
| `src/js/viewport.js` | three.js scene, camera, lights, gizmo, display toggles |
| `src/js/model.js`, `src/js/meshprep.js` | Working mesh: welding, subdivision, adjacency, painting |
| `src/js/unfold.js` | Flattens a patch of surface and maps flat shapes back onto it |
| `src/js/text.js`, `src/js/lettering.js` | Fonts, glyph meshes, line layout, letter solids |
| `src/js/symbols.js` | Symbol shapes, bending and surface warp |
| `src/js/io.js` | STL and 3MF reading and writing |

Third-party code: [three.js](https://threejs.org) (MIT), [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) (MIT), [opentype.js](https://opentype.js.org) (MIT). Fonts: Rokkitt, Cinzel and Roboto Condensed (see the licence files in `src/fonts`).

This is an unofficial fan-made tool and is not affiliated with Games Workshop.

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

## Deploy on GitHub Pages

The live site is <https://fireb1scuit.github.io/Deathwatch_Lettering_Tool/>. Every push to `main` runs [`deploy.yml`](.github/workflows/deploy.yml), which publishes the `src/` folder as it is.

This needs one setting, once: in the repository open **Settings → Pages** and set **Source** to **GitHub Actions**. If the workflow fails with "GitHub Pages is switched off", that setting is missing: change it, then choose **Re-run failed jobs** on the Actions tab.

Work happens on the `dev` branch. Test on localhost before merging it into `main`, because a push to `main` goes live.

All paths are relative, and every library and font is vendored in `src/vendor` and `src/fonts`, so the site has no outside dependencies.

## Using it

- **Start**: drop an STL or 3MF onto the page, or pick the Tacticus shoulder pad or the flat plate. Dropping a new model (or a saved project) later asks before replacing the current scene.
- **Layout**: the silver side lists the model, the lettering, the symbols and the battle damage, and its headings switch between the four modes. The options of whatever is selected are on the right. Drag the edge of either side to resize it.
- **View**: left-drag orbits, right-drag pans, wheel zooms. While a paint tool is active, drag on empty space or hold Alt to orbit.
- **Lettering**
  - *Region*: paint an area with the brush (round, square, triangle, single face), the bucket (fills a face up to its edges, also rounded ones) or the lasso. Shift erases. Press **Fill region** to fill it with litany words and **Shuffle the words** for a different set, or **Edit text** to type your own and set bold, italic or strike-through on the selected part.
  - *Text line*: click a point on the model and it is filled with litany words there. Enter a **Character limit** (dots and spaces count): the line gets as many whole words as fit within it, and fewer if the model has no room for more. **Shuffle the words** and **Edit text** work as they do for a region.
  - Letters keep clear of symbols: they are laid out again whenever a symbol is placed, moved or deleted. Set the distance with **Gap to symbols** under Spacing, or turn off **Go round symbols** there.
  - Letter size, spacing, how far the letters stand out and reach in, edge gaps, rotation and alignment are typed in on the right.
- **Symbols**: pick one of 47 Inquisition and Deathwatch symbols, a plain shape, or your own STL, 3MF or SVG, then click on the model.
  - A new symbol starts half as tall as the model stands, measured up from the way the model is turned. It never starts below 4 mm (the smallest size library artwork prints at) or wider than half the model's diagonal.
  - Drag a symbol to slide it over the surface; it follows the curve and stays upright. Pull its gold corner to size and turn it. Blue middle lines show while you drag, and the symbol settles on them and on every 45° (hold Alt to stop that).
  - *Swap* changes the artwork and keeps the place, size and turn. *Centre*, *Straighten*, *Mirror* and *Duplicate* do what they say.
  - Size, turn and height can be typed in, and the *Move*, *Rotate* and *Scale* handles are still there for exact work. Turn off **Warp to the surface** for a rigid symbol, or bend it by hand.
- **Battle damage**: scratches, dents and bullet hits carved into the model, as in [build-a-tiny-war-doggo](https://github.com/FireB1scuit/build-a-tiny-war-doggo).
  - Set how many of each go on every cm², so a large model gets more marks than a small one, and their average size (a scratch's length, the others' width). Sizes start to the scale of the model. **Depth** sets how deep they go; a mark never goes deeper than 40% of the wall under it.
  - **Keep clear of lettering and symbols** (on by default) keeps the marks a **Gap** away from them, and the damage follows when they move. Letters and symbols are not damaged themselves.
  - Raising an amount adds marks and leaves the others where they are. **Shuffle the damage** scatters them anew, **Repair it** takes them all away.
  - The damage is exported with the model and stored in saved projects as settings, so it can still be changed later.
- **Model**: rotate the model with the wheels or exact angles, or use **Lay on face** to put a side on the ground. The model always stays centred.
- **Export** (top right): a 3MF with the model, each lettering item and each symbol as separate parts of one object, or a single STL.
- **Save project**: a `.3mf` that opens in Bambu Studio as an assembly and can be dropped back into this tool to keep working.
- **Esc** steps back (closes the text editor, drops the tool, deselects). **Delete** removes the selected item.

### Fonts

Rockwell cannot be shipped with the tool for licence reasons, so the default is Rokkitt, an open slab serif in the same style. To use the real Rockwell, press **Rockwell from this PC** in the Letters section (Chrome and Edge), or **Upload font** and pick the `.ttf` files yourself. Uploaded fonts are stored inside saved projects.

### Changing the symbol library

[`tools/symbols/symbols.txt`](tools/symbols/symbols.txt) lists every symbol and how it is put together. `render.mjs` draws the source artwork and `build.py` widens lines and gaps that are too thin to print and writes `src/assets/symbols.json`. Each script explains how to run it. The app itself needs neither.

## Code layout

| File | What it does |
| --- | --- |
| `src/index.html`, `src/css/style.css` | Page skeleton and styling |
| `src/js/main.js` | App state, panels, tools, export and project files |
| `src/js/viewport.js` | three.js scene, camera, lights, gizmo, display toggles |
| `src/js/model.js`, `src/js/meshprep.js` | Working mesh: welding, subdivision, adjacency, painting |
| `src/js/unfold.js` | Flattens a patch of surface and maps flat shapes back onto it |
| `src/js/text.js`, `src/js/lettering.js` | Fonts, glyph meshes, line layout, letter solids |
| `src/js/obstacles.js` | Works out where symbols are, so letters stay clear of them |
| `src/js/symbols.js` | Symbol library and shapes, bending and surface warp |
| `src/js/damage.js` | Battle damage: scatters scratches, dents and bullet hits, refines the mesh where they fall and carves them in |
| `src/js/symboldrag.js` | Dragging, sizing and turning symbols on the model, middle lines, placing preview |
| `src/assets/symbols.json` | The symbol library, made by `tools/symbols` |
| `src/assets/tacticus-shoulder-pad.stl.gz` | The example model, a gzipped STL |
| `src/assets/start-pad.webp` | Picture on the start page, a pad made with this tool |
| `src/js/io.js` | STL and 3MF reading and writing |

Third-party code: [three.js](https://threejs.org) (MIT), [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh) (MIT), [opentype.js](https://opentype.js.org) (MIT). Fonts: Rokkitt, Cinzel and Roboto Condensed for lettering, Barlow and UnifrakturCook for the interface (see the licence files in `src/fonts`).

Symbols:

- The Inquisition, Deathwatch, chamber militant and Imperial badges are adapted from [Certseeds/wh40k-icon](https://github.com/Certseeds/wh40k-icon) (drawings by shitake, farvig and 夜行漫记), licensed [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). `src/assets/symbols.json` is shared under the same licence, so prints that use them are not for selling.
- The other symbols are adapted from [game-icons.net](https://game-icons.net) and its artists, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- "Ordo Xenos", "Ordo Hereticus" and the shields, seals and combinations are this project's own arrangements, not official artwork. The badges are trademarks of Games Workshop.

This is an unofficial fan-made tool and is not affiliated with Games Workshop.

## Fire's Toolbox

This tool is part of [Fire's Toolbox](https://fireb1scuit.github.io/FireB1scuit-s-minihobby-toolbox/). The hub button, the banner, the logo and the shared colours come from `src/toolbox`, which is a copy: change them in the [hub repository](https://github.com/FireB1scuit/FireB1scuit-s-minihobby-toolbox) and run `npm run sync` there.

"""Step 2 of 2: turns the drawings from render.mjs into src/assets/symbols.json.

    python tools/symbols/build.py <work folder>

Adapted from pauldron-forge/tools/chapters. The symbols end up a few millimetres wide on
a resin print, so every shape is checked at SIZE mm: lines thinner than LINE are thickened,
gaps thinner than GAP are widened, and slots packed too tightly to print are filled in.
Also writes sheet.png to the work folder to look them over. Needs numpy, opencv, scikit-image.
"""
import json, os, re, sys
from concurrent.futures import ProcessPoolExecutor
import cv2, numpy as np
from skimage.morphology import skeletonize

HERE = os.path.dirname(os.path.abspath(__file__))
N, ART = 1024, 900
SIZE, LINE, GAP = 5.0, 0.21, 0.175
PX = ART / SIZE
R_LINE, R_GAP = LINE * PX / 2, GAP * PX / 2
WORK = sys.argv[1]
INDEX = json.load(open(WORK + '/index.json', encoding='utf8'))
disc = lambda r: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * int(round(r)) + 1,) * 2)
inner = lambda m: cv2.distanceTransform(m.astype(np.uint8), cv2.DIST_L2, 5)


def drawing(key):
    """A source drawing as one shape, cropped to its outline, with a cut wherever two colours touch."""
    im = cv2.imread(f'{WORK}/{INDEX[key]}', cv2.IMREAD_UNCHANGED).astype(np.float32)
    solid = im[..., 3] > 127
    c = im[..., :3]
    if key == 'wings': solid &= c.max(-1) < 60  # leave out the blood drop between them
    far = solid & (inner(solid) > 4)
    seam = np.zeros_like(solid)
    for ax in (0, 1):
        a, b = np.roll(c, 3, ax), np.roll(c, -3, ax)
        seam |= (np.abs(a - b).max(-1) > 60) & far
    if seam.any():  # keep each colour's own body, lose only the line between them
        solid &= ~cv2.dilate(seam.astype(np.uint8), disc(3)).astype(bool)
    ys, xs = np.where(solid)
    return solid[ys.min():ys.max() + 1, xs.min():xs.max() + 1].astype(np.uint8)


def fill(m):
    out = m.copy(); cv2.drawContours(out, cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)[0], -1, 1, -1)
    return out


def place(m, x=0, y=0, size=100, turn=0, mirror=False):
    if mirror: m = m[:, ::-1]
    k = ART * size / 100 / max(m.shape); a = np.radians(turn); c, s = np.cos(a) * k, np.sin(a) * k
    cx, cy = m.shape[1] / 2, m.shape[0] / 2
    T = np.float32([[c, -s, N / 2 + x / 100 * ART - c * cx + s * cy], [s, c, N / 2 - y / 100 * ART - s * cx - c * cy]])
    return cv2.warpAffine(m.copy() * 255, T, (N, N), flags=cv2.INTER_AREA if k < 1 else cv2.INTER_LINEAR) > 127


def refit(m):
    ys, xs = np.where(m); return place(m[ys.min():ys.max() + 1, xs.min():xs.max() + 1].astype(np.uint8))


def compose(spec):
    out = np.zeros((N, N), bool)
    for part in spec.split(';'):
        w = part.split(); flags = [t for t in w[1:] if t in ('cut', 'f', 'fill')]; nums = [float(t) for t in w[1:] if t not in ('cut', 'f', 'fill')]
        m = place(fill(drawing(w[0])) if 'fill' in flags else drawing(w[0]), *nums, mirror='f' in flags)
        out = out & ~m if 'cut' in flags else (out & ~cv2.dilate(m.astype(np.uint8), disc(GAP * PX)).astype(bool)) | m
    return refit(out)


def widen(m, r):
    """Bring every part of m that is thinner than 2r up to that width. Pointed tips are left alone."""
    d = inner(m); sk = skeletonize(m) & (d < r) & (d > 0)
    n, lab, st, _ = cv2.connectedComponentsWithStats(sk.astype(np.uint8), connectivity=8)
    grow = np.zeros_like(m)
    for i in range(1, n):
        x, y, w, h, area = st[i]; on = lab[y:y + h, x:x + w] == i; low = d[y:y + h, x:x + w][on]
        # a tip narrows steadily to nothing; a real line keeps going at much the same width
        if area > 2.6 * r and np.percentile(low, 75) - np.percentile(low, 25) < 0.3 * r or area > 7 * r: grow[y:y + h, x:x + w] |= on
    return m | (cv2.distanceTransform((~grow).astype(np.uint8), cv2.DIST_L2, 5) < r) if grow.any() else m


def specks(m, r):
    """Drop loose bits too small to print."""
    n, lab, st, _ = cv2.connectedComponentsWithStats(m.astype(np.uint8), connectivity=8)
    keep = np.r_[False, st[1:, 4] > (2.4 * r) ** 2]
    return keep[lab]


def thin(m, r):
    return m & ~cv2.morphologyEx(m.astype(np.uint8), cv2.MORPH_OPEN, disc(r)).astype(bool)


def printable(m):
    m = specks(m, R_LINE * 0.7)
    pad = cv2.copyMakeBorder(m.astype(np.uint8), 40, 40, 40, 40, cv2.BORDER_CONSTANT).astype(bool)
    cutout = pad & ~widen(~pad, R_GAP)
    # where widened gaps leave slivers, the slots were too close together: close them up instead
    lost = thin(cutout, R_LINE * 0.8) & ~thin(pad, R_LINE * 0.8)
    lost = specks(lost, R_LINE * 0.6)
    if lost.any():
        near = cv2.dilate(lost.astype(np.uint8), disc(R_LINE * 1.3)).astype(bool)
        filled = cv2.morphologyEx(pad.astype(np.uint8), cv2.MORPH_CLOSE, disc(R_GAP)).astype(bool)
        cutout = np.where(near, filled, cutout)
    out = widen(cutout, R_LINE)
    # last, close any hairline the thickening made, and round off jagged leftovers
    out = cv2.morphologyEx(out.astype(np.uint8), cv2.MORPH_CLOSE, disc(R_GAP * 0.62))
    out = cv2.morphologyEx(out, cv2.MORPH_OPEN, disc(R_LINE * 0.3)).astype(bool)
    out = ~specks(~out, R_GAP * 0.9) & True
    out = specks(out, R_LINE * 0.8)[40:-40, 40:-40]
    return cv2.GaussianBlur(refit(out).astype(np.float32), (0, 0), 2.2) > 0.5


def trace(m):
    cs, _ = cv2.findContours(cv2.resize(cv2.GaussianBlur(m.astype(np.uint8) * 255, (0, 0), 1.5), None, fx=2, fy=2, interpolation=cv2.INTER_CUBIC).__gt__(127).astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    d = ''
    for c in cs:
        q = np.round(cv2.approxPolyDP(c, 1.7, True)[:, 0] / 2).astype(int)
        if len(q) < 3: continue
        d += f'M{q[0][0]} {q[0][1]}l' + ' '.join(f'{a} {b}' for a, b in np.diff(q, axis=0)) + 'z'
    return d.replace(' -', '-')


def one(spec):
    before = compose(spec); m = printable(before)
    return m, (before & m).sum() / (before | m).sum(), thin(m, R_LINE * 0.8).sum() / m.sum()


def sheet(shapes, cell=170, across=9):
    rows = -(-len(shapes) // across)
    im = np.full((rows * (cell + 24), across * cell), 255, np.uint8)
    for k, (name, m) in enumerate(shapes):
        x, y = k % across * cell, k // across * (cell + 24)
        im[y:y + cell, x:x + cell] = 255 - cv2.resize(m.astype(np.uint8) * 255, (cell, cell), interpolation=cv2.INTER_AREA)
        cv2.putText(im, name, (x + 4, y + cell + 14), cv2.FONT_HERSHEY_SIMPLEX, 0.38, 0, 1, cv2.LINE_AA)
    cv2.imwrite(WORK + '/sheet.png', im)


if __name__ == '__main__':
    groups, jobs, shapes = [], [], []
    for line in open(HERE + '/symbols.txt', encoding='utf8'):
        if line[0] == '[': groups.append({'name': line.strip()[1:-1], 'symbols': []})
        elif '|' in line and line[0] != '#': jobs.append((groups[-1], *(t.strip() for t in line.split('|'))))
    with ProcessPoolExecutor(max(1, min(6, (os.cpu_count() or 2) // 2))) as ex:
        for (group, name, _), (m, kept, slim) in zip(jobs, ex.map(one, [j[2] for j in jobs])):
            print(f'{name:28} kept {kept:.2f}  too thin {slim:.3f}')
            group['symbols'].append({'id': re.sub(r'[^a-z0-9]+', '-', name.lower()).strip('-'), 'name': name, 'path': trace(m)})
            shapes.append((name, m))
    ids = [s['id'] for g in groups for s in g['symbols']]
    assert len(set(ids)) == len(ids), 'two symbols share a name'
    sheet(shapes)
    with open(HERE + '/../../src/assets/symbols.json', 'w', encoding='utf8', newline='\n') as f:
        json.dump({'size': N, 'groups': groups}, f, ensure_ascii=False, indent=1)
    print(len(ids), 'symbols')

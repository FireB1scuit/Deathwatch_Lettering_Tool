// Small DOM helpers for building the panels.

export function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'html') node.innerHTML = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k in node && k !== 'list') node[k] = v;
    else node.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(kid));
  }
  return node;
}

export const section = (title, ...kids) => el('div', { class: 'section' }, title && el('h3', {}, title), ...kids);

// A section that folds away. It stays the way the user left it.
const folds = new Map();
export function fold(title, open, ...kids) {
  return el('details', { class: 'fold', open: folds.get(title) ?? open, ontoggle: (e) => folds.set(title, e.currentTarget.open) }, el('summary', {}, title), ...kids);
}
export const row = (label, ...controls) => el('label', { class: 'row' }, el('span', { class: 'lbl' }, label), el('span', { class: 'ctl' }, ...controls));
export const note = (text) => el('p', { class: 'note' }, text);

export function button(text, onclick, cls = '', title = '') {
  return el('button', { class: 'btn ' + cls, onclick, title, type: 'button' }, text);
}

// A typed-in number box (no sliders anywhere in this tool).
export function numberBox(value, onchange, opt = {}) {
  const input = el('input', {
    type: 'number', class: 'num', value: round(value, opt.digits ?? 2), step: opt.step ?? 0.1,
    min: opt.min, max: opt.max, title: opt.title,
  });
  input.addEventListener('change', () => {
    let v = parseFloat(input.value);
    if (isNaN(v)) v = value;
    if (opt.min !== undefined) v = Math.max(opt.min, v);
    if (opt.max !== undefined) v = Math.min(opt.max, v);
    input.value = round(v, opt.digits ?? 2);
    value = v;
    onchange(v);
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); e.stopPropagation(); });
  return input;
}

export const num = (label, value, onchange, opt = {}) => row(label, numberBox(value, onchange, opt), opt.unit && el('span', { class: 'unit' }, opt.unit));

export function xyz(label, values, onchange, opt = {}) {
  const boxes = ['x', 'y', 'z'].map((axis, i) => {
    const b = numberBox(values[i], (v) => { values[i] = v; onchange(values.slice(), i); }, opt);
    b.classList.add('axis-' + axis);
    return b;
  });
  return el('div', { class: 'row xyz' }, el('span', { class: 'lbl' }, label), el('span', { class: 'ctl' }, ...boxes, opt.unit && el('span', { class: 'unit' }, opt.unit)));
}

export function check(label, value, onchange, title = '') {
  const input = el('input', { type: 'checkbox', checked: !!value, onchange: () => onchange(input.checked) });
  return el('label', { class: 'row check', title }, input, el('span', {}, label));
}

export function select(label, options, value, onchange) {
  const s = el('select', { onchange: () => onchange(s.value) },
    ...options.map((o) => el('option', { value: o.value ?? o, selected: (o.value ?? o) === value }, o.label ?? o)));
  return label === null ? s : row(label, s);
}

// A group of mutually exclusive tool buttons.
export function toolbar(items, active, onpick) {
  return el('div', { class: 'tools' }, ...items.map((it) => el('button', {
    type: 'button', class: 'tool' + (it.id === active ? ' on' : ''), title: it.title || it.label,
    onclick: () => onpick(it.id === active && !it.sticky ? null : it.id),
  }, it.label)));
}

export function round(v, digits = 2) {
  const k = Math.pow(10, digits);
  return Math.round(v * k) / k;
}

export function pickFile(accept, multiple = false) {
  return new Promise((resolve) => {
    const input = el('input', { type: 'file', accept, multiple });
    input.addEventListener('change', () => resolve(multiple ? Array.from(input.files) : input.files[0] || null));
    input.click();
  });
}

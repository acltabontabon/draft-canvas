/**
 * The connectors that run down the page, from the pencil sketch to the first picture and from each
 * picture to the next.
 *
 * They are drawn the way the editor draws one: out of a point on one shape, square to the page with
 * rounded bends, into an arrowhead on the next, with a caption beside the line. Where each goes is
 * measured from the page as it is laid out, so the line meets its pictures at any width, and is
 * measured again when the layout changes. Stacked, a connector is the short drop between two plates.
 *
 * Each draws itself once, when it is reached (styles.css does the drawing; this only says when), and
 * rests finished for a visitor who asked for less motion. With no script there are no connectors:
 * they are a flourish, and the page reads the same without them.
 */
const SVG = 'http://www.w3.org/2000/svg';
const BEND = 14; // the radius of a corner
const CLEAR = 10; // between the line and the picture it leaves or meets
const HEAD = 9; // the arrowhead's length

function svg(name, attributes = {}) {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

export function setUpWires() {
  const main = document.getElementById('main');
  const anchors = [...document.querySelectorAll('[data-wire-anchor]')];
  if (!main || anchors.length < 2) return;

  const sheet = svg('svg', { class: 'wires', 'aria-hidden': 'true', focusable: 'false' });
  const wires = anchors.slice(1).map((to, index) => {
    const group = svg('g', { class: 'wire' });
    const line = svg('path', { class: 'wire-line', pathLength: '1' });
    const from = svg('circle', { class: 'wire-from', r: '2.4' });
    const head = svg('path', { class: 'wire-head' });
    group.append(line, from, head);
    sheet.append(group);
    const caption = document.createElement('span');
    caption.className = 'wire-caption';
    caption.setAttribute('aria-hidden', 'true');
    caption.textContent = to.closest('[data-wire]')?.dataset.wire ?? '';
    main.append(caption);
    return { from: anchors[index], to, group, line, dot: from, head, caption };
  });
  main.append(sheet);

  /** A plate, or the first screen: the block a connector leaves or enters. */
  const blockOf = (anchor) => anchor.closest('.plate, .features-room') ?? anchor;

  const lay = () => {
    const origin = main.getBoundingClientRect();
    const box = (node) => {
      const rect = node.getBoundingClientRect();
      return { left: rect.left - origin.left, right: rect.right - origin.left, top: rect.top - origin.top, bottom: rect.bottom - origin.top };
    };
    for (const wire of wires) {
      const a = box(wire.from);
      const b = box(wire.to);
      const leaving = box(blockOf(wire.from));
      const entering = box(blockOf(wire.to));
      const x1 = Math.round((a.left + a.right) / 2);
      const x2 = Math.round((b.left + b.right) / 2);
      const straight = Math.abs(x2 - x1) < 2 * BEND;
      // Words under a picture are in the way of a line dropped from it, unless the plate keeps a
      // channel clear for one, which only the widest does, and only where it is laid out in columns.
      const wordsBelow = leaving.bottom - a.bottom > 24;
      const channel = !straight && wire.from.closest('.plate--wide');
      const y1 = Math.round(wordsBelow && !channel ? leaving.bottom + CLEAR : a.bottom + CLEAR);
      const y2 = Math.round(b.top - CLEAR);
      const turn = Math.round((leaving.bottom + entering.top) / 2);
      const way = Math.sign(x2 - x1);
      const tip = y2 - 1;
      wire.line.setAttribute('d', straight
        ? `M${x2} ${y1}V${tip - HEAD + 2}`
        : `M${x1} ${y1}V${turn - BEND}Q${x1} ${turn} ${x1 + way * BEND} ${turn}H${x2 - way * BEND}Q${x2} ${turn} ${x2} ${turn + BEND}V${tip - HEAD + 2}`);
      wire.dot.setAttribute('cx', String(straight ? x2 : x1));
      wire.dot.setAttribute('cy', String(y1));
      wire.head.setAttribute('d', `M${x2} ${tip}l-4.2 -${HEAD}q4.2 2.2 8.4 0Z`);
      // The caption sits on the level run, as the editor's does; beside the line when there is no run.
      if (straight) wire.caption.dataset.beside = ''; else delete wire.caption.dataset.beside;
      wire.caption.style.left = `${straight ? x2 : Math.round((x1 + x2) / 2)}px`;
      wire.caption.style.top = `${straight ? Math.round((y1 + y2) / 2) : turn}px`;
    }
  };

  lay();
  if ('ResizeObserver' in window) new ResizeObserver(lay).observe(main);
  else window.addEventListener('resize', lay);

  const draw = (wire) => { wire.group.classList.add('is-drawn'); wire.caption.classList.add('is-drawn'); };
  if (!('IntersectionObserver' in window)) return wires.forEach(draw);
  const seen = new IntersectionObserver((entries, observer) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      draw(wires.find((wire) => wire.caption === entry.target));
      observer.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -18% 0px' });
  for (const wire of wires) seen.observe(wire.caption);
}

/** A plate arrives once, when it is first seen (styles.css hides it only once this has run). */
export function setUpPlates() {
  const plates = [...document.querySelectorAll('.plate')];
  if (!plates.length || !('IntersectionObserver' in window)) return;
  document.documentElement.dataset.reveals = '';
  const seen = new IntersectionObserver((entries, observer) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('is-seen');
      observer.unobserve(entry.target);
    }
  }, { rootMargin: '0px 0px -12% 0px' });
  for (const plate of plates) seen.observe(plate);
}

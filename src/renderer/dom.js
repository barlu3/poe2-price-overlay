// Small helpers for building page elements.

/**
 * Creates an element. Strings become text, never HTML, because item names come from a web API.
 * h('b', { class: 'x', onclick: fn }, 'text', otherElement)
 */
export function h(tag, props = {}, ...children) {
  return fill(document.createElement(tag), props, children);
}

export function svg(tag, props = {}, ...children) {
  return fill(document.createElementNS('http://www.w3.org/2000/svg', tag), props, children);
}

function fill(node, props, children) {
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value != null && value !== false) node.setAttribute(name, value === true ? '' : value);
  }
  node.append(...children.filter((child) => child != null && child !== false));
  return node;
}

/**
 * Gives an element other content, but leaves everything alone that stays the same. A new picture
 * would be missing for a moment, even if the same one was there before.
 */
export function update(parent, ...children) {
  const wanted = children.filter((child) => child != null && child !== false);
  wanted.forEach((child, i) => {
    const old = parent.childNodes[i];
    if (!old) parent.append(child);
    else if (typeof child === 'string' || !isAlike(old, child)) old.replaceWith(child);
    else if (!old.isEqualNode(child)) update(old, ...child.childNodes);
  });
  while (parent.childNodes.length > wanted.length) parent.lastChild.remove();
}

/** Whether two elements are the same apart from what is in them. */
const isAlike = (a, b) => a.nodeType === Node.ELEMENT_NODE && a.cloneNode(false).isEqualNode(b.cloneNode(false));

/** An image that turns into its own first letter if it can't be loaded. */
export function icon(url, name, className = 'icon') {
  const fallback = () => h('span', { class: `${className} letter`, 'aria-hidden': 'true' }, name[0]);
  if (!url) return fallback();
  // There are hundreds of items, but only a few currencies. Those come with the text beside them.
  const loading = className === 'orb' ? null : 'lazy';
  const image = h('img', { class: className, src: url, alt: '', loading, draggable: 'false' });
  image.addEventListener('error', () => image.replaceWith(fallback()), { once: true });
  return image;
}

const tip = document.getElementById('tip');

/** Shows a tooltip above (or, near the top edge, below) a point. */
export function showTip(text, x, y, gap = 8) {
  tip.textContent = text;
  tip.hidden = false;
  const { width, height } = tip.getBoundingClientRect();
  const left = Math.min(Math.max(x - width / 2, 4), innerWidth - width - 4);
  const above = y - height - gap;
  tip.style.left = `${left}px`;
  tip.style.top = `${above > 4 ? above : y + gap * 2}px`;
}

export function hideTip() {
  tip.hidden = true;
}

// Any element with data-tip explains itself on hover. The browser's own title tooltips take a
// second to appear and can end up behind an always-on-top window.
document.addEventListener('pointerover', ({ target }) => {
  const owner = target.closest?.('[data-tip]');
  if (!owner) return hideTip();
  const box = owner.getBoundingClientRect();
  showTip(owner.dataset.tip, box.x + box.width / 2, box.y);
});

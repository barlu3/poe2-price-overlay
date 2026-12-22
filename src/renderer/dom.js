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

/** An image that turns into its own first letter if it can't be loaded. */
export function icon(url, name, className = 'icon') {
  const fallback = () => h('span', { class: `${className} letter`, 'aria-hidden': 'true' }, name[0]);
  if (!url) return fallback();
  const image = h('img', { class: className, src: url, alt: '', loading: 'lazy', draggable: 'false' });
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

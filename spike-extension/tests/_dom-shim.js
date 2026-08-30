// tests/_dom-shim.js
//
// Tiny DOM shim for tests that need to feed WA-Web-shaped HTML into
// the lib's readHeaderName(). Only supports the small subset of DOM
// the lib actually uses:
//   - querySelector('#main')
//   - querySelector('header')
//   - querySelectorAll('[data-testid="..."]')
//   - querySelectorAll('header [dir="..."][title]')  (descendant combo)
//   - .getAttribute('title') / .textContent
//
// NOT a real DOM. Just enough to express the tests' fixture HTML and
// let the lib's selector logic do its thing.
//
// API:
//   makeDoc(html)               -> root Document-like object
//   buildWaDom({...})           -> WA-Web-shaped Document (sidebar + #main)
//
// Hand-rolled because installing linkedom (or jsdom) for one tiny test
// file pulls ~600 KB of dependencies into a repo that's otherwise
// pure Node. The shim is <100 LOC and 100% covered by the tests in
// header-read.test.js.

/**
 * Parse a tiny subset of HTML into a DOM-like tree. Supports:
 *   <tag id="..." class="..." data-testid="..." title="..." dir="..." attr="...">children</tag>
 *   <tag .../> self-closing (only void elements: br, hr, img, input, meta, link)
 *   text nodes
 *
 * Attributes: everything inside the tag's <…> becomes a key on the
 * element, accessible via getAttribute(name). Values are stored as-is
 * (no entity decoding needed for our fixture HTML).
 */
function parseHtml(html) {
  let pos = 0;

  function skipWs() { while (pos < html.length && /\s/.test(html[pos])) pos++; }

  function parseElement() {
    if (html[pos] !== '<') return null;
    if (html.startsWith('<!--', pos)) {
      const end = html.indexOf('-->', pos + 4);
      pos = end + 3;
      return parseElement();
    }
    // closing tag without an opener: skip
    if (html[pos + 1] === '/') {
      const end = html.indexOf('>', pos);
      pos = end + 1;
      return null;
    }
    const openEnd = html.indexOf('>', pos);
    const tagBody = html.slice(pos + 1, openEnd);
    pos = openEnd + 1;

    // Tag name + attrs
    const tagMatch = tagBody.match(/^([a-zA-Z][a-zA-Z0-9-]*)/);
    if (!tagMatch) return null;
    const tagName = tagMatch[1].toLowerCase();
    const attrs = parseAttrs(tagBody.slice(tagMatch[0].length));

    const selfClosing = tagBody.endsWith('/') ||
      ['br', 'hr', 'img', 'input', 'meta', 'link'].includes(tagName);
    if (selfClosing) return mkEl(tagName, attrs, []);

    const children = [];
    while (pos < html.length) {
      skipWs();
      if (pos >= html.length) break;
      if (html.startsWith(`</${tagName}`, pos)) {
        const end = html.indexOf('>', pos);
        pos = end + 1;
        break;
      }
      if (html[pos] === '<') {
        const child = parseElement();
        if (child) children.push(child);
      } else {
        // text node
        const next = html.indexOf('<', pos);
        const text = html.slice(pos, next === -1 ? html.length : next);
        pos = next === -1 ? html.length : next;
        children.push(mkText(text));
      }
    }
    return mkEl(tagName, attrs, children);
  }

  function parseAttrs(s) {
    const out = {};
    // attr="..." or attr='...'
    const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m;
    while ((m = re.exec(s))) {
      out[m[1]] = m[2] !== undefined ? m[2] : m[3];
    }
    return out;
  }

  function mkEl(tagName, attrs, children) {
    return {
      tagName,
      attrs,
      children,
      // DOM-ish API
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(attrs, name) ? attrs[name] : null;
      },
      get textContent() {
        return children.map((c) => c.textContent || '').join('');
      },
      // querySelector / querySelectorAll with our tiny selector grammar
      querySelector(sel) {
        const all = querySelectorAll(this, sel);
        return all[0] || null;
      },
      querySelectorAll(sel) {
        return querySelectorAll(this, sel);
      },
    };
  }

  function mkText(text) {
    return {
      tagName: '#text',
      children: [],
      get textContent() { return text; },
      // Text nodes match `[attr]` if they have no attrs (never), but
      // expose the same API in case any selector touches them.
      getAttribute() { return null; },
      querySelector() { return null; },
      querySelectorAll() { return []; },
    };
  }

  // ---- selector engine -----------------------------------------------------

  function querySelectorAll(root, sel) {
    const matcher = compileSelector(sel);
    const out = [];
    walk(root);
    return out;
    function walk(node) {
      if (matcher(node)) out.push(node);
      if (node.children) for (const c of node.children) walk(c);
    }
  }

  function compileSelector(sel) {
    // Simple grammar:
    //   "#id"                           id
    //   "tag"                           tag name (any case-insensitive)
    //   "[attr]"                        has attribute
    //   "[attr=value]"                  attribute equals
    //   "ancestor descendant"           (any whitespace = descendant)
    //   "A, B"                          selector list (any match wins)
    //
    // Top level only supports the comma-or form — nested commas inside
    // bracketed attribute values are fine because we split on ', ' at
    // depth 0 only. That covers the OLD chain's
    // `[data-testid="conversation-header"], [data-tab="8"]` fallback.
    const alts = splitTopLevelComma(sel).map(compileOneCompound);
    return function matches(node) {
      for (const m of alts) if (m(node)) return true;
      return false;
    };
  }

  function splitTopLevelComma(s) {
    // Split on ", " at depth 0 (ignore commas inside [ ] blocks).
    const out = [];
    let depth = 0, start = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '[') depth++;
      else if (c === ']') depth--;
      else if (c === ',' && depth === 0) {
        out.push(s.slice(start, i).trim());
        start = i + 1;
      }
    }
    out.push(s.slice(start).trim());
    return out.filter(Boolean);
  }

  function compileOneCompound(sel) {
    const parts = sel.split(/\s+/).filter(Boolean);
    const compiled = parts.map(compileOne);
    return function matches(node) {
      // Walk up the ancestor chain; the rightmost selector matches the
      // candidate, ancestors must match the remaining selectors in order.
      let n = node;
      for (let i = compiled.length - 1; i >= 0; i--) {
        if (!n || !compiled[i](n)) return false;
        n = parentOf(n);
      }
      return true;
    };
  }

  function compileOne(part) {
    if (part.startsWith('#')) {
      const id = part.slice(1);
      return (n) => n.tagName && n.getAttribute('id') === id;
    }
    if (part.startsWith('[')) {
      // The shim supports a single compound selector like `[a][b]` —
      // multiple attribute selectors chained on one element. Parse each
      // bracketed chunk and AND them together.
      const chunks = [];
      let i = 0;
      while (i < part.length) {
        if (part[i] !== '[') {
          throw new Error('unsupported selector: ' + part);
        }
        const end = part.indexOf(']', i);
        if (end < 0) throw new Error('unsupported selector: ' + part);
        const inner = part.slice(i + 1, end);
        const m = inner.match(/^([a-zA-Z_:][\w.:-]*)(?:=(?:"([^"]*)"|'([^']*)'))?$/);
        if (!m) throw new Error('unsupported selector: ' + part);
        chunks.push({ name: m[1], value: m[2] !== undefined ? m[2] : m[3] });
        i = end + 1;
      }
      return (n) => {
        if (!n.tagName) return false;
        for (const c of chunks) {
          const got = n.getAttribute(c.name);
          if (c.value === undefined) {
            if (got === null) return false;
          } else {
            if (got !== c.value) return false;
          }
        }
        return true;
      };
    }
    // bare tag
    const tag = part.toLowerCase();
    return (n) => n.tagName === tag;
  }

  function parentOf(n) {
    // We don't track parents in the tree to keep it small; instead, we
    // re-walk the root looking for a node whose children include n.
    // This is O(depth * nodes) per query — fine for our fixtures (≤50 nodes).
    return findParent(root, n);
  }

  // Walk into the tree, building the root element
  const root = parseElement();
  return root;
}

function findParent(root, target) {
  let found = null;
  (function walk(node) {
    if (found) return;
    if (node.children) {
      for (const c of node.children) {
        if (c === target) { found = node; return; }
        walk(c);
        if (found) return;
      }
    }
  })(root);
  return found;
}

/**
 * Wrap a parsed tree in a Document-like shim so callers can do
 * `doc.querySelector('#main')` at the document level. Our lib only
 * calls `root.querySelector('#main')` (never `document.getElementById`),
 * so the wrapper just forwards querySelector/querySelectorAll to the root.
 */
export function makeDoc(html) {
  const root = parseHtml(html);
  return {
    root,
    querySelector(sel) { return root ? root.querySelector(sel) : null; },
    querySelectorAll(sel) { return root ? root.querySelectorAll(sel) : []; },
    // For callers that use `root` directly via `deps.root`:
    get children() { return root ? [root] : []; },
  };
}

/**
 * Build a WA-Web-shaped Document with a sidebar and an active chat
 * header inside #main. Defaults match the user's bug screenshot.
 */
export function buildWaDom({
  currentTitleAttr = 'RYS 11A-11-01 30-31 AUG 2026',
  currentTitleAttr2 = null,
  sidebarTitles = [
    'KSL B22-06 29-30 AUG 2026',
    'R9xH Royal 10A-21-03A Cleaning',
    'Ayaka Koh Ling Hua R9 B RYS',
    'RYS 10A-21-03A 30 AUG-01 SEP 2026',
  ],
} = {}) {
  const sidebar = sidebarTitles
    .map((t) => `    <div title="${t}">${t}</div>`)
    .join('\n');
  const inner2 = currentTitleAttr2
    ? `\n        <span title="${currentTitleAttr2}">${currentTitleAttr2}</span>`
    : '';
  const html = `<body>
  <div id="pane-side">
${sidebar}
  </div>
  <div id="main">
    <header>
      <div data-testid="conversation-info-header-chat-title" title="${currentTitleAttr}">${currentTitleAttr}</div>${inner2}
    </header>
  </div>
</body>`;
  return makeDoc(html);
}

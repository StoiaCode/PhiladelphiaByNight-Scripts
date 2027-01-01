// ==UserScript==
// @name         PbN Toolkit
// @namespace    stoia.red
// @version      1.41.1
// @description  All the PbN userscripts in one, each switchable, with a settings panel (in-game Settings tab → Open PbN Toolkit).
// @match        https://philadelphiabynight.net/*
// @match        https://map.stoia.red/*
// @run-at       document-start
// @grant        none
// @downloadURL  https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-toolkit.user.js
// @updateURL    https://github.com/stoiacode/philadelphiabynight-scripts/raw/main/scripts/pbn-toolkit.user.js
// ==/UserScript==

(function () {
  'use strict';

  if (location.hostname === 'map.stoia.red') {
    document.documentElement.dataset.pbnScripts = '1';
    return;
  }

  const TK_VERSION = '1.41.1';
  const SETTINGS_KEY = 'pbn-toolkit';
  const LOG = (...a) => console.warn('[PbN Toolkit]', ...a);

  // ==========================================================================
  // CORE
  // ==========================================================================

  // ---- Settings: { enabled: { [moduleId]: bool }, opts: { [moduleId]: {...} } }

  function loadSettings() {
    try {
      const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {};
      return { enabled: s.enabled || {}, opts: s.opts || {} };
    } catch (e) { return { enabled: {}, opts: {} }; }
  }

  function saveSettings(s) { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); }

  const settings = loadSettings();

  // A module is on unless switched off; defaultOff ones start off until switched on.
  function isEnabled(id) { return settings.enabled[id] ?? !MODULES.find(m => m.id === id)?.defaultOff; }

  function opt(id, key, fallback) {
    const v = settings.opts[id]?.[key];
    return v === undefined ? fallback : v;
  }

  // ---- DOM helpers

  function addStyle(css, { disabled = false } = {}) {
    const s = document.createElement('style');
    s.textContent = css;
    s.disabled = disabled;
    (document.head || document.documentElement).appendChild(s);
    return s;
  }

  function el(tag, props, ...kids) {
    const n = Object.assign(document.createElement(tag), props || {});
    n.append(...kids.filter(k => k != null));
    return n;
  }

  // Vue's scoped CSS only matches elements carrying the component's data-v-*
  // attribute; copying it lets injected elements inherit the site's styling.
  function copyScopeAttrs(from, to) {
    if (!from) return;
    for (const a of from.attributes) if (a.name.startsWith('data-v-')) to.setAttribute(a.name, '');
  }

  function onDomReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn, { once: true });
    else fn();
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function waitFor(fn, timeoutMs, stepMs = 50) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(stepMs);
    }
    return null;
  }

  // ---- Routes. The site's Vue Router changes the URL via pushState without
  // reloading the page, so modules register (isActive, enter, exit) here.
  // pushState/replaceState are wrapped at document-start so a route change is
  // seen in the same tick; popstate and a 500ms poll are backstops.

  const routeWatchers = [];

  function checkRoutes() {
    for (const w of routeWatchers) {
      let on = false;
      try { on = !!w.isActive(); } catch (e) { /* treat as inactive */ }
      if (on === w.active) continue;
      w.active = on;
      try { (on ? w.enter : w.exit)(); } catch (e) { LOG(e); }
    }
  }

  function onRoute(isActive, enter, exit) {
    routeWatchers.push({ isActive, enter, exit, active: null });
    checkRoutes();
  }

  for (const fn of ['pushState', 'replaceState']) {
    const orig = history[fn];
    history[fn] = function (...args) {
      const r = orig.apply(this, args);
      try { checkRoutes(); } catch (e) { LOG(e); }
      return r;
    };
  }
  window.addEventListener('popstate', checkRoutes);
  setInterval(checkRoutes, 500);

  const isPlay = () => location.pathname === '/play';

  // ---- Command box

  function setNativeValue(input, value) {
    const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function pressEnter(input) {
    const o = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true };
    input.dispatchEvent(new KeyboardEvent('keydown', o));
    input.dispatchEvent(new KeyboardEvent('keypress', o));
    input.dispatchEvent(new KeyboardEvent('keyup', o));
  }

  function isVisible(n) {
    if (!n) return false;
    const r = n.getBoundingClientRect();
    const s = getComputedStyle(n);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  }

  // The play page's command box; falls back to the lowest visible text field
  // outside dialogs if the site's markup ever changes.
  function findCommandInput() {
    const direct = document.querySelector('.command-bar textarea, .command-bar input[type="text"]');
    if (direct) return direct;
    const pool = Array.from(document.querySelectorAll('textarea, input[type="text"], input:not([type])'))
      .filter(n => isVisible(n) && !n.closest('.q-dialog') && !n.closest('[id^="pbn-"]'));
    pool.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
    return pool[0] || null;
  }

  // Sends a command; whatever was half-typed in the box is put back after.
  // Sends are queued: each one owns the shared box from writing its command
  // until its draft is back, so two buttons pressed together can never
  // submit each other's text (or the unsent draft). Only ever runs on /play,
  // so a delayed send can't land in some other page's text field.
  let sendQueue = Promise.resolve();
  function sendCommand(cmd, opts) {
    const run = sendQueue.then(() => sendNow(cmd, opts));
    sendQueue = run.catch(e => { LOG(e); return false; });
    return sendQueue;
  }

  async function sendNow(cmd, { restoreDraft = true } = {}) {
    if (!isPlay()) return false;
    const input = findCommandInput();
    if (!input) return false;
    const draft = input.value;
    setNativeValue(input, cmd);
    input.focus();
    await sleep(0);
    // Something else replaced the box's text meanwhile (the player typing,
    // the page re-rendering): don't submit text this call didn't put there.
    if (!input.isConnected || input.value !== cmd) return false;
    pressEnter(input);
    if (restoreDraft && draft) {
      // Put the draft back once the game has cleared the box after sending
      // (or after a second if it never does), caret at the end. If the
      // player has started typing something new by then, leave that alone.
      await waitFor(() => input.value !== cmd, 1000, 20);
      if (input.isConnected && (input.value === '' || input.value === cmd)) {
        setNativeValue(input, draft);
        try { input.setSelectionRange(draft.length, draft.length); } catch (e) { /* ignore */ }
      }
    }
    return true;
  }

  // ---- Vue state. Walks the live component tree from #q-app (its _vnode is
  // set by Vue's renderer in production builds) to the play page component,
  // the one owning both chat message arrays. Cached until it unmounts.

  let playInstCache = null;

  function findPlayInstance() {
    if (playInstCache && !playInstCache.isUnmounted) return playInstCache;
    playInstCache = null;
    const stack = [document.querySelector('#q-app')?._vnode];
    let guard = 0;
    while (stack.length && guard++ < 20000) {
      const v = stack.pop();
      if (!v || typeof v !== 'object') continue;
      if (Array.isArray(v)) { stack.push(...v); continue; }
      const c = v.component;
      if (c) {
        const p = c.proxy;
        if (p && !c.isUnmounted && Array.isArray(p.messages) && Array.isArray(p.activityMessages)) {
          playInstCache = c;
          return c;
        }
        stack.push(c.subTree);
      }
      if (v.suspense) stack.push(v.suspense.activeBranch);
      if (Array.isArray(v.children)) stack.push(v.children);
    }
    return null;
  }

  // The play page's socket.io connection, found among its own properties.
  const isSocket = v => v && typeof v === 'object' && typeof v.on === 'function' && typeof v.off === 'function' && typeof v.emit === 'function' && 'connected' in v;
  function findSocket(inst = findPlayInstance()) {
    if (!inst) return null;
    const unref = v => (v && v.__v_isRef ? v.value : v);
    const pool = [inst.proxy?.socket, inst.proxy?.$socket, ...Object.values(inst.setupState || {}).map(unref),
      ...Object.values(inst.appContext?.config?.globalProperties || {})];
    return pool.find(isSocket) || null;
  }

  // Active character: the play page's own state first, then the journal
  // sidebar title ("Jane Doe's Journal"). null when neither is available.
  function getCharName() {
    try {
      const name = findPlayInstance()?.proxy?.character?.name;
      if (name) return String(name);
    } catch (e) { /* fall through */ }
    const m = document.querySelector('.journal-title')?.textContent.trim().match(/^(.+?)['’]s Journal$/);
    return m ? m[1] : null;
  }

  // ---- Who's in the room, from the game's own room store. It's what /look
  // lists under "You see:": people hidden or obscured aren't in it at all.
  // The game replaces the list with every room update.
  //
  // Each occupant entry also has a `character_id` and `blushActive`. The
  // toolkit consciously pretends those fields don't exist: they are never
  // read, compared, stored, logged or used as a fallback for anything, ever,
  // not even to recognise yourself. The ID stays the same behind a Mask of a
  // Thousand Faces, an /alias or fleshcrafting, and blushActive tells who has
  // the Blush of Health on; using either would show you what your character
  // can't know. Only `name` (what you know them as; a stranger's is their
  // short desc) and `short_desc` are copied out here, so nothing else ever
  // leaves this function.
  // The room list sends names and descs as written: [colour] codes and
  // *italics* ("A *tall* figure"), which the chat shows as plain text.
  // Both are stripped the way the game does, so they match the screen.
  const stripCodes = s => String(s || '').replace(/\[([a-z]+)\]([\s\S]*?)\[\/\1\]/gi, '$2')
    .replace(/\*\*([\s\S]+?)\*\*/g, '$1').replace(/\*([\s\S]+?)\*/g, '$1').replace(/\s+/g, ' ').trim();
  function roomPeople() {
    let room, list;
    try {
      room = findPlayInstance()?.proxy?.roomStore;
      list = room?.occupants;
    } catch (e) { return null; }
    if (!Array.isArray(list)) return null;
    const people = [];
    for (const o of list) {
      const name = stripCodes(typeof o === 'string' ? o : o?.name);
      if (name) people.push({ name, desc: typeof o === 'string' ? '' : stripCodes(o?.short_desc) });
    }
    return { room: String(room.currentRoom?.key ?? ''), people };
  }

  // ---- Popovers (dropdown menus). One open at a time.

  let currentPop = null;

  function openPopover(trigger, menu, { above = false, closeOnScroll = false } = {}) {
    if (currentPop) currentPop.close();
    document.body.appendChild(menu);

    function place() {
      const r = trigger.getBoundingClientRect();
      menu.style.maxHeight = ''; // measure the full height first
      const mw = menu.offsetWidth, mh = menu.offsetHeight;
      menu.style.left = `${Math.min(Math.max(8, r.right - mw), window.innerWidth - mw - 8)}px`;
      // Room on each side of the trigger, keeping 8px off the window edge.
      const roomUp = r.top - 4 - 8, roomDown = window.innerHeight - r.bottom - 4 - 8;
      // The preferred side if it fits, else the other if that fits, else
      // whichever is bigger, capped to it and scrolling (long preset lists).
      const up = above
        ? (mh <= roomUp || (mh > roomDown && roomUp >= roomDown))
        : !(mh <= roomDown || (mh > roomUp && roomDown >= roomUp));
      const room = up ? roomUp : roomDown;
      if (mh > room) { menu.style.maxHeight = `${Math.max(80, room)}px`; menu.style.overflowY = 'auto'; }
      menu.style.top = `${up ? r.top - 4 - Math.min(mh, Math.max(80, room)) : r.bottom + 4}px`;
    }

    function onDown(e) { if (!menu.contains(e.target) && !trigger.contains(e.target)) api.close(); }
    function onKey(e) { if (e.key === 'Escape') { api.close(); trigger.focus(); } }
    function onScroll(e) { if (!menu.contains(e.target)) api.close(); }

    const api = {
      menu, trigger, place,
      close() {
        document.removeEventListener('mousedown', onDown, true);
        document.removeEventListener('keydown', onKey, true);
        window.removeEventListener('resize', api.close);
        window.removeEventListener('scroll', onScroll, true);
        menu.remove();
        trigger.setAttribute('aria-expanded', 'false');
        if (currentPop === api) currentPop = null;
      },
    };
    place();
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', api.close);
    if (closeOnScroll) window.addEventListener('scroll', onScroll, true);
    currentPop = api;
    return api;
  }

  // Toggle behaviour for a trigger button: open, or close if it's already
  // the one that's open.
  function togglePopover(trigger, build, options) {
    if (currentPop && currentPop.trigger === trigger) { currentPop.close(); return null; }
    const menu = build();
    return menu ? openPopover(trigger, menu, options) : null;
  }

  const core = {
    addStyle, el, copyScopeAttrs, onRoute, isPlay, sleep, waitFor,
    setNativeValue, pressEnter, findCommandInput, sendCommand,
    findPlayInstance, findSocket, getCharName, roomPeople, openPopover, togglePopover,
  };

  // ==========================================================================
  // MODULE REGISTRY
  //   { id, name, description,
  //     defaultOff?: true — starts switched off until the player turns it on
  //     early?(core)  — runs at document-start (styles that must beat first paint)
  //     start(core)   — runs once the page DOM is ready
  //     settings?: [{ key, label, type: 'toggle'|'number'|'select', default, options?, min?, max?, help? }]
  //     actions?:  [{ label, run() }]   — buttons shown in the panel
  //     note?:     string               — extra line in the panel }
  //
  // Coexistence with the standalone scripts: the toolkit lists the modules it
  // runs on <html data-pbn-toolkit="id id …"> before any other script runs.
  // Updated standalone scripts check that, step aside if their feature is
  // listed, and mark themselves data-pbn-legacy-<id>="deferred" (or
  // "running" if they go ahead). A module whose standalone script is already
  // running is left to it.
  // ==========================================================================

  const MODULES = [];
  const status = {}; // id -> 'on' | 'off' | 'legacy' | 'error'
  const errors = {};

  function defineModule(m) { MODULES.push(m); }

  // ==========================================================================
  // MODULE: Layout Lock
  // ==========================================================================

  defineModule({
    id: 'layout-lock',
    name: 'Layout Lock',
    description: 'Fits the play page to the window. No page scrollbar; the chat scrolls on its own.',
    start(c) {
      // Quasar sets min-height inline from content size; !important in a
      // stylesheet beats inline styles without it.
      const style = c.addStyle(`
        body { overflow: hidden !important; }
        #q-app, .q-layout { height: 100vh !important; min-height: 0 !important; overflow: hidden !important; }
        .q-page-container { height: 100% !important; overflow: hidden !important; box-sizing: border-box !important; }
        main.q-page { height: 100% !important; min-height: 0 !important; overflow: hidden !important; align-items: stretch !important; }
        main.q-page > .col-md-8 {
          display: flex !important; flex-direction: column !important;
          height: 100% !important; min-height: 0 !important; overflow: hidden !important;
        }
        .chat-tab-bar, .room-presence-bar { flex: 0 0 auto !important; }
        .chat-container { flex: 1 1 0 !important; min-height: 0 !important; overflow-y: auto !important; }
        main.q-page > .col-md-8 > .q-mt-md { flex: 0 0 auto !important; }
        /* Right column may shrink; only its tab panels scroll. */
        main.q-page > .col-md-4 { min-height: 0 !important; min-width: 0 !important; }
        .opt-container { overflow-y: auto !important; flex: 1 1 0 !important; min-height: 0 !important; }
      `, { disabled: true });
      c.onRoute(c.isPlay, () => { style.disabled = false; }, () => { style.disabled = true; });
    },
  });

  // ==========================================================================
  // MODULE: Typing Indicator De-Shift
  // ==========================================================================

  defineModule({
    id: 'typing-indicator',
    name: 'Typing Indicator De-Shift',
    description: 'Stops the "X is typing…" line from shoving the command box around.',
    settings: [
      { key: 'mode', label: 'Indicator', type: 'select', default: 'float',
        options: [['float', 'Float it above the command box'], ['hide', 'Hide it completely']] },
      { key: 'gap', label: 'Gap above the box (px)', type: 'number', default: 4, min: 0, max: 40 },
    ],
    start(c) {
      const SEL = '.typing-indicator';
      if (opt('typing-indicator', 'mode', 'float') === 'hide') {
        const s = c.addStyle(`${SEL} { display: none !important; }`, { disabled: true });
        c.onRoute(c.isPlay, () => { s.disabled = false; }, () => { s.disabled = true; });
        return;
      }
      const GAP = Number(opt('typing-indicator', 'gap', 4)) || 0;

      // Inline styles on the element and every descendant, because Vue's
      // scoped CSS targets the inner spans directly.
      function applyStyles(tip) {
        const shared = {
          fontFamily: 'system-ui, ui-sans-serif, sans-serif', fontStyle: 'normal', fontSize: '13px',
          fontWeight: '600', lineHeight: '1.4', letterSpacing: '0.01em',
        };
        Object.assign(tip.style, shared, {
          position: 'fixed',
          // Floats over the chat/command area only; Quasar's header (2000),
          // drawers (3000), dialogs/menus (6000+) and tooltips stay above it.
          zIndex: '10',
          pointerEvents: 'none', whiteSpace: 'nowrap', color: '#ffffff',
          textShadow: '0 1px 3px rgba(0,0,0,0.9)', background: 'rgba(0,0,0,0.55)',
          padding: '2px 8px', borderRadius: '4px', opacity: '1',
        });
        tip.querySelectorAll('*').forEach(n => Object.assign(n.style, shared));
      }

      function reposition() {
        const tip = document.querySelector(SEL);
        const input = c.findCommandInput();
        if (!tip || !input) return;
        applyStyles(tip);
        const r = (input.closest('.q-field__control') || input).getBoundingClientRect();
        // The Retainer Line (or its tab on the box's edge) sits just above the
        // box: float above whichever of them is showing.
        let top = r.top;
        for (const n of document.querySelectorAll('.pbn-ret__line:not([hidden]), .pbn-ret__tab:not([hidden])')) {
          const t = n.getBoundingClientRect().top;
          if (n.offsetParent && t < top) top = t;
        }
        tip.style.left = 'auto';
        tip.style.top = 'auto';
        tip.style.right = `${Math.round(window.innerWidth - r.right)}px`;
        tip.style.bottom = `${Math.round(window.innerHeight - top + GAP)}px`;
      }

      const observer = new MutationObserver(reposition);
      let interval = null;
      c.onRoute(c.isPlay, () => {
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        window.addEventListener('scroll', reposition, true);
        window.addEventListener('resize', reposition);
        interval = setInterval(reposition, 250);
        reposition();
      }, () => {
        observer.disconnect();
        window.removeEventListener('scroll', reposition, true);
        window.removeEventListener('resize', reposition);
        clearInterval(interval);
      });
    },
  });

  // ==========================================================================
  // MODULE: Chat Timestamps
  // ==========================================================================

  defineModule({
    id: 'chat-timestamps',
    name: 'Chat Timestamps',
    description: 'Shows an HH:MM time in front of every chat message.',
    start(c) {
      const TS_ATTR = 'data-pbn-ts';
      // A ::before on the message's <p>: inherits the chat font, and isn't
      // part of the text, so it never ends up inside a saved log.
      const style = c.addStyle(`
        .chat-container [role="article"] > p[${TS_ATTR}]::before {
          content: "[" attr(${TS_ATTR}) "] "; opacity: 0.55;
        }
      `, { disabled: true });

      const pad = n => String(n).padStart(2, '0');
      function stamp(row, ts) {
        const p = row.querySelector(':scope > p');
        if (!p || p.hasAttribute(TS_ATTR)) return;
        const d = ts || new Date();
        p.setAttribute(TS_ATTR, `${pad(d.getHours())}:${pad(d.getMinutes())}`);
      }

      let observer = null, container = null, tick = null;
      function sync() {
        const cont = document.querySelector('.chat-container');
        if (!cont || cont === container) return;
        if (observer) observer.disconnect();
        container = cont;
        // Rows already on screen get "now": their real arrival is unknown.
        const now = new Date();
        cont.querySelectorAll('[role="article"]').forEach(r => stamp(r, now));
        observer = new MutationObserver(ms => {
          for (const m of ms) for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            if (n.matches('[role="article"]')) stamp(n);
            else n.querySelectorAll('[role="article"]').forEach(r => stamp(r));
          }
        });
        observer.observe(cont, { childList: true, subtree: true });
      }
      c.onRoute(c.isPlay, () => {
        style.disabled = false;
        sync();
        tick = setInterval(sync, 1000); // re-attach if the chat element is replaced
      }, () => {
        style.disabled = true;
        clearInterval(tick);
        if (observer) observer.disconnect();
        observer = null; container = null;
      });
    },
  });

  // ==========================================================================
  // MODULE: 24h & Celsius
  // ==========================================================================

  defineModule({
    id: 'units',
    name: '24-Hour Clock & Celsius',
    description: "The game's clock in 24-hour time and temperatures in °C, in the room panel and in the replies to /time and /weather.",
    defaultOff: true,
    settings: [
      { key: 'time', label: '24-hour clock (8:10 PM → 20:10)', type: 'toggle', default: true },
      { key: 'temp', label: 'Celsius (54°F → 12°C)', type: 'toggle', default: true },
    ],
    start(c) {
      const TIME = opt('units', 'time', true), TEMP = opt('units', 'temp', true);
      if (!TIME && !TEMP) return;
      // The room panel, and the game's own world lines in the chat (/time,
      // /weather). Never what players write.
      const SCOPE = '.weather-time-block, .weather-block, .users-here, .chat-container p.world-msg';
      const pad = n => String(n).padStart(2, '0');
      const toC = f => Math.round((Number(f) - 32) * 5 / 9);
      // Converted text never matches again ("20:10", "12°C"), so re-running is harmless.
      function convert(t) {
        if (TIME) t = t.replace(/\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*([AaPp])\.?\s?[Mm]\b\.?/g,
          (m, h, min, ap) => pad(Number(h) % 12 + (/p/i.test(ap) ? 12 : 0)) + ':' + (min || '00'));
        if (TEMP) t = t
          .replace(/(-?\d+(?:\.\d+)?)\s*°\s*F\b/g, (m, f) => toC(f) + '°C')
          .replace(/(-?\d+(?:\.\d+)?)\s+degrees\s+Fahrenheit\b/gi, (m, f) => toC(f) + ' degrees Celsius');
        return t;
      }
      // Text nodes are changed in place: Vue keeps its own reference to them
      // and simply overwrites the value on its next update, which we convert again.
      function apply() {
        document.querySelectorAll(SCOPE).forEach(el => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const v = convert(n.nodeValue);
            if (v !== n.nodeValue) n.nodeValue = v;
          }
        });
      }
      const observer = new MutationObserver(apply);
      c.onRoute(c.isPlay, () => {
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        apply();
      }, () => observer.disconnect());
    },
  });

  // ==========================================================================
  // MODULE: Command Buttons
  // ==========================================================================

  const CMD = {
    BAR_ID: 'pbn-cmd-bar',
    EDITOR_ID: 'pbn-cmd-editor',
    SHARED_KEY: 'pbn-commands',          // general list, every character (copied over from the standalone script)
    BY_CHAR_KEY: 'pbn-commands-by-char', // old: { [character]: list that replaced the general one }; read once to migrate
    EXTRA_KEY: 'pbn-commands-extra',     // { [character]: buttons shown after the general ones }
    DEFAULTS: [
      { label: 'LOOC', cmd: '/looc' }, { label: 'Say', cmd: '/say' }, { label: 'Emote', cmd: '/emote' },
      { label: 'Craft', cmd: '/craft', submit: true }, { label: 'Look', cmd: '/look', expand: true },
      { label: 'SetDesc', cmd: '/setdesc', submit: true }, { label: 'Char', cmd: '/char', submit: true },
      { label: 'Roll', cmd: '/roll', submit: true }, { label: 'Journal', cmd: '/journal', submit: true },
      { label: 'Drift', cmd: '/drift', submit: true }, { label: 'Scavenge', cmd: '/scavenge', submit: true },
      { label: 'Harvest', cmd: '/harvest', submit: true },
    ],
    openEditor: null,
  };

  defineModule({
    id: 'command-buttons',
    name: 'Command Buttons',
    description: 'Buttons for your usual commands above the command box. Some for every character, some for just one.',
    settings: [
      { key: 'swap', label: 'Another button swaps the command you started (/say hi → /emote hi)', type: 'toggle', default: true },
    ],
    actions: [{ label: 'Edit buttons…', run: () => CMD.openEditor && CMD.openEditor() }],
    start(c) {
      const SWAP = opt('command-buttons', 'swap', true);

      function validate(arr) {
        if (!Array.isArray(arr)) return false;
        return arr.every(x => x && typeof x === 'object' &&
          typeof x.label === 'string' && x.label.trim() !== '' &&
          typeof x.cmd === 'string' && x.cmd.trim() !== '' &&
          (x.submit === undefined || typeof x.submit === 'boolean') &&
          (x.expand === undefined || typeof x.expand === 'boolean') &&
          (x.then === undefined || (typeof x.then === 'string' && x.then.trim() !== '' && (x.submit === true || x.expand === true))));
      }
      const defaultsCopy = () => CMD.DEFAULTS.map(x => Object.assign({}, x));
      function loadShared() {
        try { const v = JSON.parse(localStorage.getItem(CMD.SHARED_KEY) || 'null'); if (validate(v)) return v; } catch (e) { /* defaults */ }
        return defaultsCopy();
      }
      const saveShared = arr => localStorage.setItem(CMD.SHARED_KEY, JSON.stringify(arr));
      const readMap = key => { try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { return {}; } };
      // Same button if it runs the same command the same way; the label doesn't matter.
      const sameKey = x => JSON.stringify([x.cmd.trim(), !!x.submit, !!x.expand, x.then?.trim() || '']);

      // Old per-character lists replaced the general list. Now they add to
      // it: on first use, each one keeps only the buttons the general list
      // doesn't already have. Waits until there's an old list to read (the
      // standalone script may copy it over after the toolkit starts).
      function loadExtras() {
        if (localStorage.getItem(CMD.EXTRA_KEY) !== null) return readMap(CMD.EXTRA_KEY);
        const old = readMap(CMD.BY_CHAR_KEY);
        if (!Object.keys(old).length) return {};
        const general = new Set(loadShared().map(sameKey));
        const extras = {};
        for (const [name, list] of Object.entries(old)) {
          if (!validate(list)) continue;
          const rest = list.filter(x => !general.has(sameKey(x)));
          if (rest.length) extras[name] = rest;
        }
        saveExtras(extras);
        return extras;
      }
      const saveExtras = map => localStorage.setItem(CMD.EXTRA_KEY, JSON.stringify(map));
      function extrasFor(name) { const own = name ? loadExtras()[name] : null; return validate(own) ? own : []; }

      let commands = loadShared();
      let knownCmds = commands.map(x => x.cmd);

      c.addStyle(`
        #${CMD.BAR_ID} { display: flex; flex-wrap: wrap; gap: 5px; padding: 6px 4px; align-items: center; }
        .pbn-cmd-btn {
          flex: 0 0 auto; cursor: pointer; padding: 4px 10px;
          background: #120a0a; border: 1px solid #9e2b2b80; border-radius: 5px;
          font-family: Georgia, 'Times New Roman', serif; font-size: .95rem; line-height: 1.3;
          color: #c4b49a; transition: background .12s, color .12s;
        }
        .pbn-cmd-btn:hover { color: #e8dcc0; background: #5a121233; }
        .pbn-cmd-btn:focus-visible { outline: 2px solid #e0b84a; outline-offset: -2px; }
        .pbn-cmd-btn:active, .pbn-cmd-btn--open { color: #f3e6cf; background: #9e2b2b; }
        .pbn-cmd-btn--primary { color: #f3e6cf; background: #9e2b2b; border-color: #9e2b2b; }
        .pbn-cmd-btn--primary:hover { color: #fff; background: #b33434; }
        .pbn-cmd-btn--pending { color: #f3e6cf; border-color: #e0b84a; }
        .pbn-cmd-sep { flex: 0 0 auto; align-self: stretch; width: 1px; margin: 3px 4px; background: #9e2b2b80; }
        .pbn-cmd-expand { display: inline-flex; align-items: center; gap: 4px; flex: 0 0 auto; }
        .pbn-cmd-field {
          width: 200px; padding: 4px 8px; background: #0d0707; border: 1px solid #9e2b2b80; border-radius: 5px;
          font-family: Georgia, 'Times New Roman', serif; font-size: .95rem; line-height: 1.3; color: #e8dcc0;
        }
        .pbn-cmd-field:focus { outline: none; border-color: #e0b84a; }
        #${CMD.EDITOR_ID} {
          position: fixed; inset: 0; z-index: 2147483600; display: flex; align-items: center; justify-content: center;
          background: rgba(0,0,0,0.65); font: 15px/1.5 Georgia, 'Times New Roman', serif;
        }
        .pbn-cmd-editor__panel {
          width: min(600px, 92vw); max-height: 85vh; overflow: auto; box-sizing: border-box; padding: 20px 22px;
          background: #120a0a; color: #e8ddd0; border: 1px solid #5a1212; border-radius: 6px; box-shadow: 0 8px 40px rgba(0,0,0,0.6);
        }
        .pbn-cmd-editor__heading { font-family: TMUnicorn, serif; font-size: 1.3rem; letter-spacing: .5px; color: #e8ddd0; margin-bottom: 10px; }
        .pbn-cmd-editor__scope { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin-bottom: 6px; font-size: 1rem; }
        .pbn-cmd-editor__scope label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; color: #c4b49a; }
        .pbn-cmd-editor__scope label:has(input:checked) { color: #f3e6cf; }
        .pbn-cmd-editor__scope input { accent-color: #9e2b2b; width: 16px; height: 16px; margin: 0; }
        .pbn-cmd-editor__note { color: #9a8a7a; font-style: italic; font-size: .95rem; margin-bottom: 12px; }
        .pbn-cmd-editor__help { color: #c4b49a; margin-bottom: 12px; }
        .pbn-cmd-editor__help code { color: #e0b84a; }
        .pbn-cmd-editor__json {
          width: 100%; box-sizing: border-box; height: 300px; resize: vertical; padding: 10px; white-space: pre;
          font: 14px/1.45 'Courier New', monospace; color: #e8dcc0; background: #0d0707; border: 1px solid #5a1212; border-radius: 4px;
        }
        .pbn-cmd-editor__json:focus { outline: none; border-color: #9e2b2b; }
        .pbn-cmd-editor__msg { min-height: 20px; margin: 8px 0; white-space: pre-wrap; }
        .pbn-cmd-editor__row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
        .pbn-cmd-editor__panel.pbn-cmd-ed { width: min(760px, 94vw); max-height: 90vh; display: flex; flex-direction: column; padding: 18px 20px; font-size: 1rem; }
        .pbn-cmd-ed__tabs { display: flex; gap: 4px; margin-bottom: 8px; border-bottom: 1px solid #5a1212; }
        .pbn-cmd-ed__tab {
          padding: 7px 16px; margin-bottom: -1px; cursor: pointer; background: none; border: 1px solid transparent; border-radius: 5px 5px 0 0;
          color: #9a8a7a; font: inherit; font-size: 1.05rem;
        }
        .pbn-cmd-ed__tab:hover { color: #e8ddd0; }
        .pbn-cmd-ed__tab[aria-selected="true"] { color: #f3e6cf; background: #1c0f0f; border-color: #5a1212; border-bottom-color: #1c0f0f; }
        .pbn-cmd-ed__label-sm { color: #9a8a7a; font-size: .8rem; letter-spacing: .8px; text-transform: uppercase; margin: 4px 0 6px; }
        .pbn-cmd-ed__preview {
          display: flex; flex-wrap: wrap; gap: 5px; align-items: center; min-height: 34px; padding: 8px; margin-bottom: 12px;
          background: #0d0707; border: 1px solid #5a121266; border-radius: 5px;
        }
        .pbn-cmd-ed__preview .pbn-cmd-btn { cursor: pointer; }
        .pbn-cmd-ed__preview .pbn-cmd-ed__dim { opacity: .45; cursor: default; }
        .pbn-cmd-ed__preview-empty { color: #9a8a7a; font-style: italic; padding: 0 4px; }
        .pbn-cmd-ed > * { flex-shrink: 0; }
        .pbn-cmd-ed__list { flex: 1 1 auto; flex-shrink: 1; min-height: 80px; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; padding: 2px 2px 6px; }
        .pbn-cmd-ed__item {
          display: grid; grid-template-columns: auto minmax(7em, 10em) minmax(8em, 1fr) auto auto; gap: 6px 8px; align-items: center;
          padding: 8px 10px; background: #1c0f0f; border: 1px solid #5a121299; border-radius: 6px;
        }
        .pbn-cmd-ed__item.pbn-cmd-ed--over { border-color: #e0b84a; }
        .pbn-cmd-ed__item.pbn-cmd-ed--dragging { opacity: .4; }
        .pbn-cmd-ed__grip { cursor: grab; color: #9a8a7a; font-size: 1.2rem; padding: 0 2px; user-select: none; }
        .pbn-cmd-ed__item input, .pbn-cmd-ed__item select {
          min-width: 0; box-sizing: border-box; padding: 6px 9px; background: #0d0707; color: #e8ddd0;
          border: 1px solid #5a1212; border-radius: 4px; font: inherit; font-size: 1rem;
        }
        .pbn-cmd-ed__item input:focus, .pbn-cmd-ed__item select:focus { outline: none; border-color: #e0b84a; }
        .pbn-cmd-ed__item .pbn-cmd-ed__cmd { font-family: 'Courier New', monospace; }
        .pbn-cmd-ed__item input.pbn-cmd-ed--bad { border-color: #f0906a; }
        .pbn-cmd-ed__then-row { grid-column: 2 / -1; display: flex; align-items: center; gap: 8px; color: #9a8a7a; font-size: .95rem; }
        .pbn-cmd-ed__then-row[hidden] { display: none; }
        .pbn-cmd-ed__then-row input { flex: 1 1 auto; font-family: 'Courier New', monospace; }
        .pbn-cmd-ed__tools { display: flex; gap: 2px; }
        .pbn-cmd-ed__icon {
          padding: 4px 8px; cursor: pointer; background: none; border: 0; border-radius: 4px; color: #9a8a7a; font: inherit; font-size: 1rem;
        }
        .pbn-cmd-ed__icon:hover:not(:disabled) { color: #e8ddd0; background: #5a121233; }
        .pbn-cmd-ed__icon:disabled { opacity: .3; cursor: default; }
        .pbn-cmd-ed__icon.pbn-cmd-ed__del:hover { color: #f0906a; }
        .pbn-cmd-ed__add {
          align-self: flex-start; margin: 6px 0 2px; padding: 7px 16px; cursor: pointer; background: none;
          border: 1px dashed #9e2b2b; border-radius: 6px; color: #c4b49a; font: inherit; font-size: 1rem;
        }
        .pbn-cmd-ed__add:hover { color: #f3e6cf; background: #5a121233; }
        .pbn-cmd-ed .pbn-cmd-editor__json { flex: 1 1 auto; flex-shrink: 1; height: 320px; }
        .pbn-cmd-ed .pbn-cmd-editor__msg { margin: 8px 0 4px; }
        @media (max-width: 640px) {
          .pbn-cmd-ed__item { grid-template-columns: auto 1fr auto; }
          .pbn-cmd-ed__item .pbn-cmd-ed__cmd, .pbn-cmd-ed__item select { grid-column: 2 / 3; }
          .pbn-cmd-ed__then-row { grid-column: 2 / -1; }
        }
        .pbn-cmd-btn.pbn-cmd-edit { padding: 4px 8px; color: #9a8a7a; border-style: dashed; }
      `);

      // Buttons that send (submit, expand) fire their own command and leave
      // whatever you were typing in the box. Plain buttons paste: they wrap
      // the typed text (Say, Emote...) and don't send.
      function applyCommand(input, cmd, submit, arg) {
        if (submit) { c.sendCommand(arg?.trim() ? `${cmd} ${arg.trim()}` : cmd); return; }
        let text = input.value;
        if (SWAP) {
          for (const k of knownCmds) {
            if (text === k || text.startsWith(k + ' ')) { text = text.slice(k.length).replace(/^\s+/, ''); break; }
          }
        }
        const next = text ? `${cmd} ${text}` : `${cmd} `;
        c.setNativeValue(input, next);
        input.focus();
        try { input.setSelectionRange(next.length, next.length); } catch (e) { /* ignore */ }
      }

      function makeButton(label, cmd, then) {
        const title = then ? `${cmd}, then ${then} ${THEN_DELAY / 1000}s later (click again to cancel)` : cmd;
        const b = c.el('button', { type: 'button', className: 'pbn-cmd-btn', textContent: label, title });
        b.addEventListener('mousedown', e => e.preventDefault());
        return b;
      }

      // Optional "then": one follow-up command, sent THEN_DELAY after the
      // button's own. A single string on purpose, so a button never chains
      // more than two. The button counts down meanwhile; clicking it again
      // cancels the follow-up.
      const THEN_DELAY = 3000;
      let pending = null;
      function cancelPending() {
        if (!pending) return;
        clearTimeout(pending.timer); clearInterval(pending.tick);
        pending.btn.classList.remove('pbn-cmd-btn--pending');
        pending.btn.textContent = pending.label;
        pending = null;
      }
      function queueThen(btn, label, then) {
        cancelPending();
        let left = THEN_DELAY / 1000;
        const show = () => { btn.textContent = `${label} · ${left}`; };
        btn.classList.add('pbn-cmd-btn--pending');
        show();
        // Bound to the character it was queued for: dropped if the player
        // has switched character or left /play by the time it is due.
        const who = c.getCharName();
        pending = {
          btn, label,
          tick: setInterval(() => { left--; show(); }, 1000),
          timer: setTimeout(() => {
            cancelPending();
            if (c.isPlay() && c.getCharName() === who && btn.isConnected) c.sendCommand(then);
          }, THEN_DELAY),
        };
      }

      // One delegated outside-click handler collapses any open expand field.
      let openExpand = null;
      document.addEventListener('mousedown', e => {
        if (openExpand && !openExpand.wrap.contains(e.target)) openExpand.collapse();
      });

      function makeExpandButton(input, label, cmd, then) {
        const wrap = c.el('span', { className: 'pbn-cmd-expand' });
        const btn = makeButton(label, cmd, then);
        const field = c.el('input', { type: 'text', className: 'pbn-cmd-field', placeholder: `${cmd} …` });
        field.style.display = 'none';
        const self = {
          wrap,
          collapse() { btn.classList.remove('pbn-cmd-btn--open'); field.style.display = 'none'; field.value = ''; if (openExpand === self) openExpand = null; },
          expand() { if (openExpand) openExpand.collapse(); btn.classList.add('pbn-cmd-btn--open'); field.style.display = ''; field.focus(); openExpand = self; },
        };
        const send = () => { applyCommand(input, cmd, true, field.value); self.collapse(); if (then) queueThen(btn, label, then); };
        btn.addEventListener('click', () => {
          if (pending?.btn === btn) cancelPending();
          else if (openExpand === self) send();
          else self.expand();
        });
        field.addEventListener('keydown', e => {
          if (e.key === 'Enter') { e.preventDefault(); send(); }
          else if (e.key === 'Escape') { e.preventDefault(); self.collapse(); input.focus(); }
        });
        wrap.append(btn, field);
        return wrap;
      }

      // Rebuilt when the character changes or the stored lists do — the
      // standalone script copies its lists over at document-idle, which can
      // land after the bar's first build on the first load after migrating.
      let barSig;
      function mount() {
        const input = c.findCommandInput();
        if (!input) return;
        const name = c.getCharName();
        const sig = [name, CMD.SHARED_KEY, CMD.BY_CHAR_KEY, CMD.EXTRA_KEY].map(k => k === name ? k : localStorage.getItem(k) || '').join('|');
        const existing = document.getElementById(CMD.BAR_ID);
        if (existing && existing.isConnected && sig === barSig) return;
        existing?.remove();
        barSig = sig;
        const general = loadShared();
        const generalKeys = new Set(general.map(sameKey));
        const own = extrasFor(name).filter(x => !generalKeys.has(sameKey(x)));
        commands = [...general, ...own];
        knownCmds = commands.map(x => x.cmd);
        const bar = c.el('div', { id: CMD.BAR_ID });
        cancelPending(); // its button is about to go; a queued follow-up is dropped with it
        commands.forEach(({ label, cmd, submit, expand, then }, i) => {
          if (i === general.length && i > 0) bar.append(c.el('span', { className: 'pbn-cmd-sep', title: `${name}'s own buttons` }));
          if (expand) bar.append(makeExpandButton(input, label, cmd, then));
          else {
            const b = makeButton(label, cmd, then);
            b.addEventListener('click', () => {
              if (pending?.btn === b) { cancelPending(); return; }
              applyCommand(input, cmd, submit);
              if (then) queueThen(b, label, then);
            });
            bar.append(b);
          }
        });
        const edit = c.el('button', { type: 'button', className: 'pbn-cmd-btn pbn-cmd-edit', textContent: '✎', title: 'Edit these buttons' });
        edit.setAttribute('aria-label', 'Edit command buttons');
        edit.addEventListener('mousedown', e => e.preventDefault());
        edit.addEventListener('click', () => CMD.openEditor());
        bar.append(edit);
        const anchor = input.closest('.q-field') || input.parentElement || input;
        anchor.parentElement.insertBefore(bar, anchor);
      }
      const rerender = () => { document.getElementById(CMD.BAR_ID)?.remove(); mount(); };

      // Editor: the general list or the current character's own buttons, one
      // row per button (or the raw JSON behind a toggle).
      const MODES = [['paste', 'Paste into the box'], ['send', 'Send right away'], ['ask', 'Ask for text, then send']];
      const toRows = list => list.map(x => ({ label: x.label, cmd: x.cmd, mode: x.submit ? 'send' : x.expand ? 'ask' : 'paste', then: x.then || '' }));
      const fromRows = rows => rows.filter(r => r.label.trim() || r.cmd.trim()).map(r => {
        const o = { label: r.label.trim(), cmd: r.cmd.trim() };
        if (r.mode === 'send') o.submit = true;
        if (r.mode === 'ask') o.expand = true;
        if (r.mode !== 'paste' && r.then.trim()) o.then = r.then.trim();
        return o;
      });
      const describe = r => ({ paste: 'Pastes ', send: 'Sends ', ask: 'Asks for text, then sends ' }[r.mode]) + (r.cmd.trim() || '…')
        + (r.mode !== 'paste' && r.then.trim() ? ', then ' + r.then.trim() + ' 3 s later' : '');
      CMD.openEditor = function openEditor() {
        if (document.getElementById(CMD.EDITOR_ID)) return;
        const name = c.getCharName();
        let scope = 'shared', json = false, dragFrom = null;
        const drafts = { shared: toRows(loadShared()), own: toRows(extrasFor(name)) };
        const saved = { shared: JSON.stringify(fromRows(drafts.shared)), own: JSON.stringify(fromRows(drafts.own)) };
        const el = c.el;

        const overlay = el('div', { id: CMD.EDITOR_ID });
        const panel = el('div', { className: 'pbn-cmd-editor__panel pbn-cmd-ed' });
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-label', 'Edit command buttons');
        const heading = el('div', { className: 'pbn-cmd-editor__heading', textContent: 'Command buttons' });
        const tabs = el('div', { className: 'pbn-cmd-ed__tabs' });
        tabs.setAttribute('role', 'tablist');
        const note = el('div', { className: 'pbn-cmd-editor__note' });
        const preview = el('div', { className: 'pbn-cmd-ed__preview' });
        const list = el('div', { className: 'pbn-cmd-ed__list' });
        const add = el('button', { type: 'button', className: 'pbn-cmd-ed__add', textContent: '+ Add a button' });
        const ta = el('textarea', { className: 'pbn-cmd-editor__json', spellcheck: false, hidden: true });
        const msg = el('div', { className: 'pbn-cmd-editor__msg' });
        const say = (t, ok) => { msg.style.color = ok ? '#6bdb7e' : '#f0906a'; msg.textContent = t; };
        const btn = (t, primary) => el('button', { type: 'button', className: primary ? 'pbn-cmd-btn pbn-cmd-btn--primary' : 'pbn-cmd-btn', textContent: t });
        const resetBtn = btn('Reset to defaults'), jsonBtn = btn('Edit as JSON'), cancelBtn = btn('Cancel'), saveBtn = btn('Save', true);
        const footer = el('div', { className: 'pbn-cmd-editor__row' }, resetBtn, jsonBtn, el('div', { style: 'flex:1 1 auto' }), cancelBtn, saveBtn);
        const tabBtns = {};
        if (name) {
          for (const [value, text] of [['shared', 'General buttons'], ['own', name + '’s own']]) {
            const t = el('button', { type: 'button', className: 'pbn-cmd-ed__tab', textContent: text });
            t.setAttribute('role', 'tab');
            t.addEventListener('click', () => switchScope(value));
            tabBtns[value] = t;
            tabs.append(t);
          }
        }
        panel.append(heading, name ? tabs : '', note, el('div', { className: 'pbn-cmd-ed__label-sm', textContent: 'Preview' }), preview, list, add, ta, msg, footer);
        overlay.append(panel);

        function renderNote() {
          if (!name) note.textContent = 'No character detected, so this edits the general buttons every character sees. Open it from the play page to give a character buttons of its own.';
          else if (scope === 'shared') note.textContent = 'Every character sees these.';
          else note.textContent = 'Only ' + name + ' sees these, after the general ones (shown faded in the preview).';
          resetBtn.textContent = scope === 'own' ? 'Clear all' : 'Reset to defaults';
          for (const [v, t] of Object.entries(tabBtns)) t.setAttribute('aria-selected', String(v === scope));
        }
        function renderPreview() {
          preview.textContent = '';
          const show = (rows, dim) => rows.forEach((r, i) => {
            if (!r.label.trim()) return;
            const b = el('span', { className: 'pbn-cmd-btn' + (dim ? ' pbn-cmd-ed__dim' : ''), textContent: r.label.trim(), title: describe(r) });
            if (!dim) b.addEventListener('click', () => list.children[i]?.querySelector('input')?.focus());
            preview.append(b);
          });
          if (scope === 'own') { show(drafts.shared, true); if (drafts.own.some(r => r.label.trim())) preview.append(el('span', { className: 'pbn-cmd-sep' })); }
          show(drafts[scope], false);
          if (!preview.children.length) preview.append(el('span', { className: 'pbn-cmd-ed__preview-empty', textContent: 'No buttons yet' }));
        }
        function move(from, to) {
          const rows = drafts[scope];
          if (to < 0 || to >= rows.length || from === to) return;
          rows.splice(to, 0, rows.splice(from, 1)[0]);
          renderList();
          list.children[to]?.querySelector('.pbn-cmd-ed__grip')?.scrollIntoView({ block: 'nearest' });
        }
        function renderList() {
          list.textContent = '';
          const rows = drafts[scope];
          rows.forEach((r, i) => {
            const grip = el('span', { className: 'pbn-cmd-ed__grip', textContent: '⠿', title: 'Drag to move' });
            const label = el('input', { type: 'text', value: r.label, placeholder: 'Label', maxLength: 30, spellcheck: false });
            label.setAttribute('aria-label', 'Button label');
            const cmd = el('input', { type: 'text', className: 'pbn-cmd-ed__cmd', value: r.cmd, placeholder: '/command', spellcheck: false });
            cmd.setAttribute('aria-label', 'Command');
            const mode = el('select', {}, ...MODES.map(([v, t]) => el('option', { value: v, textContent: t, selected: v === r.mode })));
            mode.setAttribute('aria-label', 'What the button does');
            const icon = (t, title, fn, cls = '') => {
              const b = el('button', { type: 'button', className: 'pbn-cmd-ed__icon ' + cls, textContent: t, title });
              b.setAttribute('aria-label', title);
              b.addEventListener('click', fn);
              return b;
            };
            const up = icon('▲', 'Move up', () => move(i, i - 1)), down = icon('▼', 'Move down', () => move(i, i + 1));
            up.disabled = i === 0;
            down.disabled = i === rows.length - 1;
            const del = icon('✕', 'Delete this button', () => { rows.splice(i, 1); renderList(); renderPreview(); }, 'pbn-cmd-ed__del');
            const then = el('input', { type: 'text', value: r.then, placeholder: '/another command (optional)', spellcheck: false });
            then.setAttribute('aria-label', 'Follow-up command');
            const thenRow = el('label', { className: 'pbn-cmd-ed__then-row', hidden: r.mode === 'paste' }, 'then, 3 s later:', then);
            const item = el('div', { className: 'pbn-cmd-ed__item' }, grip, label, cmd, mode, el('div', { className: 'pbn-cmd-ed__tools' }, up, down, del), thenRow);
            const check = () => {
              label.classList.toggle('pbn-cmd-ed--bad', !r.label.trim() && !!r.cmd.trim());
              cmd.classList.toggle('pbn-cmd-ed--bad', !!r.label.trim() && !r.cmd.trim());
            };
            label.addEventListener('input', () => { r.label = label.value; check(); renderPreview(); });
            cmd.addEventListener('input', () => { r.cmd = cmd.value; check(); renderPreview(); });
            then.addEventListener('input', () => { r.then = then.value; renderPreview(); });
            mode.addEventListener('change', () => { r.mode = mode.value; thenRow.hidden = r.mode === 'paste'; renderPreview(); });
            // Dragging starts from the grip only, so text in the fields stays selectable.
            grip.addEventListener('mousedown', () => { item.draggable = true; });
            item.addEventListener('dragstart', e => { dragFrom = i; item.classList.add('pbn-cmd-ed--dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(i)); });
            item.addEventListener('dragend', () => { item.draggable = false; item.classList.remove('pbn-cmd-ed--dragging'); list.querySelectorAll('.pbn-cmd-ed--over').forEach(n => n.classList.remove('pbn-cmd-ed--over')); dragFrom = null; });
            item.addEventListener('dragover', e => { if (dragFrom === null) return; e.preventDefault(); item.classList.add('pbn-cmd-ed--over'); });
            item.addEventListener('dragleave', () => item.classList.remove('pbn-cmd-ed--over'));
            item.addEventListener('drop', e => { e.preventDefault(); if (dragFrom !== null) move(dragFrom, i); });
            check();
            list.append(item);
          });
        }
        function renderAll() { renderNote(); renderPreview(); renderList(); }

        // JSON view: the same list as text; leaving it (or saving) parses it back.
        function readJson() {
          let parsed;
          try { parsed = JSON.parse(ta.value); } catch (e) { say('Invalid JSON: ' + e.message); return false; }
          if (!validate(parsed)) { say('Each entry needs a non-empty "label" and "cmd". "submit"/"expand" must be true or false if present. "then" must be one command (text), on a button with "submit" or "expand".'); return false; }
          drafts[scope] = toRows(parsed);
          return true;
        }
        function setJson(on) {
          if (!on && !readJson()) return false;
          json = on;
          if (on) ta.value = JSON.stringify(fromRows(drafts[scope]), null, 2);
          ta.hidden = !on;
          list.hidden = add.hidden = on;
          jsonBtn.textContent = on ? 'Back to the list' : 'Edit as JSON';
          msg.textContent = '';
          renderAll();
          return true;
        }
        function switchScope(v) {
          if (v === scope) return;
          if (json && !readJson()) return;
          scope = v;
          if (json) ta.value = JSON.stringify(fromRows(drafts[scope]), null, 2);
          msg.textContent = '';
          renderAll();
        }
        const changed = () => ['shared', 'own'].some(k => JSON.stringify(fromRows(drafts[k])) !== saved[k]);
        function close(ask) {
          if (ask && json) readJson();
          if (ask && changed() && !confirm('Discard your changes to the buttons?')) return;
          document.removeEventListener('keydown', onKey, true);
          overlay.remove();
        }
        function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(true); } }

        add.addEventListener('click', () => {
          drafts[scope].push({ label: '', cmd: '', mode: 'paste', then: '' });
          renderList();
          list.lastElementChild?.querySelector('input')?.focus();
          list.lastElementChild?.scrollIntoView({ block: 'nearest' });
        });
        resetBtn.addEventListener('click', () => {
          drafts[scope] = scope === 'own' ? [] : toRows(defaultsCopy());
          if (json) ta.value = JSON.stringify(fromRows(drafts[scope]), null, 2);
          renderAll();
          say((scope === 'own' ? 'Cleared' : 'Defaults loaded') + ' — click Save to apply.', true);
        });
        jsonBtn.addEventListener('click', () => setJson(!json));
        cancelBtn.addEventListener('click', () => close(true));
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(true); });
        saveBtn.addEventListener('click', () => {
          if (json && !readJson()) return;
          for (const k of ['shared', 'own']) {
            const bad = drafts[k].findIndex(r => !r.label.trim() !== !r.cmd.trim());
            if (bad < 0) continue;
            if (k !== scope) switchScope(k);
            say('Button ' + (bad + 1) + (k === 'own' ? ' of ' + name + '’s own' : '') + ' needs both a label and a command (or clear both to drop it).');
            list.children[bad]?.querySelector('.pbn-cmd-ed--bad')?.focus();
            return;
          }
          saveShared(fromRows(drafts.shared));
          if (name) {
            const map = loadExtras();
            const own = fromRows(drafts.own);
            if (own.length) map[name] = own; else delete map[name];
            saveExtras(map);
          }
          rerender();
          close(false);
        });
        document.addEventListener('keydown', onKey, true);
        document.body.append(overlay);
        renderAll();
        list.querySelector('input')?.focus();
      };

      let observer = null;
      c.onRoute(c.isPlay, () => {
        if (observer) return;
        observer = new MutationObserver(mount);
        observer.observe(document.body, { childList: true, subtree: true });
        mount();
      }, () => {
        if (observer) { observer.disconnect(); observer = null; }
        cancelPending();
        openExpand?.collapse();
        document.getElementById(CMD.BAR_ID)?.remove();
      });
    },
  });

  // ==========================================================================
  // MODULE: Chat Log (recording, Save Log, Search, Hide)
  // ==========================================================================

  let censorApi = null;
  defineModule({
    id: 'chat-log',
    name: 'Chat Log',
    description: 'Save Log, Search and Hide in the chat tab bar. Save Log keeps the chat through reloads; older sessions are under ▾.',
    settings: [
      { key: 'search', label: 'Search button', type: 'toggle', default: true },
      { key: 'hide', label: 'Hide button', type: 'toggle', default: true },
      { key: 'jump', label: 'A “Newest messages” button when you’ve scrolled up', type: 'toggle', default: true },
      { key: 'censor', label: 'Words to show as a****b, separated by commas (end one with * to catch any ending):', type: 'text', default: '',
        placeholder: 'e.g. word, other*' },
    ],
    start(c) {
      const WITH_SEARCH = opt('chat-log', 'search', true);
      const WITH_HIDE = opt('chat-log', 'hide', true);
      const WITH_JUMP = opt('chat-log', 'jump', true);
      const CENSOR = String(opt('chat-log', 'censor', '') || '');
      const CHAT = '.chat-container';
      const ROW = '[role="article"]';
      const BTN_ID = 'pbn-log-btn', SEARCH_ID = 'pbn-log-search', HIDE_ID = 'pbn-log-hide';
      const FALLBACK_AFTER_MS = 5000;

      // ---- Recording: primarily from the play component's RP `messages`
      // array (activityMessages is ignored), with a DOM-observer fallback.
      let sessionStart = new Date();
      const entries = [];
      const loggedMsgs = new WeakSet();
      const seenKeys = new Set();
      const seenEls = new WeakSet();

      const pad = n => String(n).padStart(2, '0');
      const fmtDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      const fmtTime = d => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
      const fmtTs = d => `${fmtDate(d)} ${fmtTime(d)}`;

      // The site separates name/"says," etc. with CSS margins, not spaces.
      // Personal Names spans go back to the game's text; withNames puts your
      // names in instead.
      function htmlToText(html, withNames = false) {
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        const root = tpl.content;
        censorApi?.unwrap(root); // the word filter is display only (DOM fallback copies carry it)
        root.querySelectorAll('.pbn-shot-me').forEach(sp => sp.replaceWith(sp.dataset.pbnShotMe)); // screenshot mode, too
        root.querySelectorAll('.pbn-shot-loc').forEach(w => w.replaceWith(...w.lastChild.childNodes));
        namesApi?.prepareLogCopy(root, withNames);
        root.querySelectorAll('[class*="q-ml-"], [class*="q-mx-"], [class*="q-px-"], [class*="q-pl-"]').forEach(n => n.before(' '));
        root.querySelectorAll('[class*="q-mr-"], [class*="q-mx-"], [class*="q-px-"], [class*="q-pr-"]').forEach(n => n.after(' '));
        root.querySelectorAll('br, p, div, li, tr').forEach(n => { n.before(' '); n.after(' '); });
        return root.textContent.replace(/\s+/g, ' ').trim();
      }

      // ---- Kept across reloads in IndexedDB, one record per line. A reload
      // within SESSION_GAP of the last line carries on the same session;
      // sessions are kept KEEP_DAYS for the "earlier sessions" menu.
      const DB_NAME = 'pbn-chat-log', SESSION_GAP = 3 * 3600e3, KEEP_DAYS = 14;
      let db = null, sessionId = null, restored = false;
      const restoredTexts = new Set();
      const idb = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      const store = (name, mode = 'readonly') => db.transaction(name, mode).objectStore(name);
      function openDb() {
        const r = indexedDB.open(DB_NAME, 1);
        r.onupgradeneeded = () => {
          r.result.createObjectStore('sessions', { keyPath: 'id' });
          r.result.createObjectStore('lines', { autoIncrement: true }).createIndex('session', 's');
        };
        return idb(r);
      }
      const sessionLines = id => idb(store('lines').index('session').getAll(id));
      async function deleteSession(id) {
        const tx = db.transaction(['sessions', 'lines'], 'readwrite');
        tx.objectStore('sessions').delete(id);
        const keys = await idb(tx.objectStore('lines').index('session').getAllKeys(id));
        keys.forEach(k => tx.objectStore('lines').delete(k));
      }
      async function restore() {
        try {
          db = await openDb();
          const sessions = await idb(store('sessions').getAll());
          for (const x of sessions) if (Date.now() - x.last > KEEP_DAYS * 864e5) await deleteSession(x.id);
          const latest = sessions.filter(x => Date.now() - x.last <= SESSION_GAP).sort((a, b) => b.last - a.last)[0];
          if (latest) {
            sessionId = latest.id;
            sessionStart = new Date(latest.start);
            for (const l of await sessionLines(latest.id)) {
              entries.push({ ts: new Date(l.ts), text: l.text, html: l.html });
              if (l.k) seenKeys.add(l.k);
              restoredTexts.add(l.text);
            }
          } else sessionId = Date.now();
        } catch (e) { LOG('chat log: could not open the saved log, this session is kept in memory only', e); db = null; }
        restored = true;
      }
      function persist(e, k) {
        if (!db) return;
        try {
          const tx = db.transaction(['sessions', 'lines'], 'readwrite');
          tx.objectStore('sessions').put({ id: sessionId, start: sessionStart.getTime(), last: Date.now(), n: entries.length });
          tx.objectStore('lines').add({ s: sessionId, ts: e.ts.getTime(), text: e.text, html: e.html, k });
        } catch (err) { LOG('chat log: could not save a line', err); }
      }
      const record = (text, ts, html, k) => {
        if (!text) return;
        const e = { ts, text, html };
        entries.push(e);
        persist(e, k);
      };

      function msgTimestamp(m) {
        const t = m.timestamp;
        if (t == null) return null;
        const d = new Date(typeof t === 'string' && /^\d+$/.test(t) ? Number(t) : t);
        return isNaN(d) ? null : d;
      }

      function logMessage(m) {
        const raw = m.__v_raw || m;
        if (loggedMsgs.has(raw)) return;
        loggedMsgs.add(raw);
        if (m.isHistory && /^--.*--$/.test((m.text || '').trim())) return; // replay markers
        const html = m.html || m.text || '';
        const text = htmlToText(html);
        const serverTs = msgTimestamp(m);
        let key = null;
        if (serverTs) {
          key = `${serverTs.getTime()}|${text}`; // skip history replays already logged
          if (seenKeys.has(key)) return;
          seenKeys.add(key);
        } else if (m.isHistory && restoredTexts.has(text)) return; // replayed after a reload
        record(text, serverTs || new Date(), html, key);
      }

      function drain(list) {
        let i = list.length;
        while (i > 0 && !loggedMsgs.has(list[i - 1].__v_raw || list[i - 1])) i--;
        for (; i < list.length; i++) logMessage(list[i]);
      }

      let hooked = null;
      function hookInstance(inst, { backfill }) {
        const p = inst.proxy;
        if (backfill) drain(p.messages);
        else p.messages.forEach(m => loggedMsgs.add(m.__v_raw || m));
        const stop = p.$watch(() => { const a = p.messages; return a.length ? a[a.length - 1] : null; }, () => drain(p.messages), { flush: 'sync' });
        hooked = { inst, stop };
      }
      function unhook() { if (hooked) { hooked.stop(); hooked = null; } }

      let chatObserver = null, observedContainer = null;
      function captureEl(row, ts) {
        if (seenEls.has(row)) return;
        seenEls.add(row);
        const html = row.innerHTML, text = htmlToText(html);
        if (ts && restoredTexts.has(text)) return; // already on the page before a reload
        record(text, ts || new Date(), html);
      }
      function startDomFallback() {
        const cont = document.querySelector(CHAT);
        if (!cont || cont === observedContainer) return;
        stopDomFallback();
        observedContainer = cont;
        cont.querySelectorAll(ROW).forEach(r => captureEl(r, sessionStart));
        chatObserver = new MutationObserver(ms => {
          for (const m of ms) for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            if (n.matches(ROW)) captureEl(n); else n.querySelectorAll(ROW).forEach(r => captureEl(r));
          }
        });
        chatObserver.observe(cont, { childList: true, subtree: true });
      }
      function stopDomFallback() { if (chatObserver) { chatObserver.disconnect(); chatObserver = null; } observedContainer = null; }

      function saveLog() { download(entries, sessionStart); }
      function download(entries, sessionStart) {
        if (!entries.length) return;
        // Lines are kept as recorded (game text); with Personal Names set to
        // "my names" they're rebuilt from their HTML with the current names.
        const mine = !!namesApi?.writesMine();
        const header = [
          'Philadelphia by Night — Chat Log',
          `Session started : ${fmtTs(sessionStart)}`,
          `Saved           : ${fmtTs(new Date())}`,
          `Messages        : ${entries.length}`,
          mine ? 'Names           : your own (Personal Names)' : null,
          '─'.repeat(64), '',
        ].filter(l => l != null).join('\n');
        const body = entries.map(e => `[${fmtTs(e.ts)}] ${mine && e.html ? htmlToText(e.html, true) : e.text}`).join('\n');
        const url = URL.createObjectURL(new Blob([header + body], { type: 'text/plain' }));
        const a = c.el('a', { href: url, download: `pbn-log-${fmtDate(sessionStart)}-${fmtTime(sessionStart).replace(/:/g, '')}.txt` });
        a.click();
        URL.revokeObjectURL(url);
      }

      c.addStyle(`
        #${BTN_ID} {
          margin-left: auto; flex: 0 0 auto; cursor: pointer; padding: 6px 16px; background: none; border: none;
          border-left: 1px solid #5a1212; font-family: TMUnicorn, serif; font-size: .85rem; letter-spacing: .5px;
          color: #c4b49a; transition: color .15s, background .15s;
        }
        #${BTN_ID}:hover, #${BTN_ID}-more:hover { color: #e8ddd0; background: #5a121233; }
        #${BTN_ID}-more {
          flex: 0 0 auto; cursor: pointer; padding: 4px 12px; background: none; border: none; border-left: 1px solid #5a121266;
          font-size: 1.15rem; line-height: 1; color: #c4b49a;
        }
        .pbn-log-menu { max-width: min(420px, 94vw); }
        .pbn-log-menu__row { display: flex; align-items: stretch; }
        .pbn-log-menu__row .pbn-tk-menu__item { flex: 1; justify-content: space-between; }
        .pbn-log-menu__n { color: #9a8a7a; font-size: .9rem; white-space: nowrap; }
        .pbn-log-menu__x { flex: 0 0 auto; padding: 0 14px; border: 0; background: none; cursor: pointer; color: #9a8a7a; font: inherit; }
        .pbn-log-menu__x:hover { color: #e07062; background: #5a121233; }
        #${BTN_ID}:focus-visible { outline: 2px solid #e8ddd0; outline-offset: -2px; }
        #${HIDE_ID}, #${SEARCH_ID} {
          margin-left: auto; flex: 0 1 auto; min-width: 0; display: flex; align-items: stretch; border-left: 1px solid #5a1212;
        }
        #${HIDE_ID} + #${SEARCH_ID}, #${SEARCH_ID} + #${BTN_ID}, #${HIDE_ID} + #${BTN_ID} { margin-left: 0; }
        .pbn-lh-btn--active { color: #e0b84a !important; }
        body:not(.pbn-hide-picking) .chat-container [role="article"].pbn-hidden,
        body.pbn-hide-cat-whisper:not(.pbn-hide-picking) .chat-container [role="article"]:is(.pbn-cat-whisper, :has(.whisper-line, .auspex-whisper-line)),
        body.pbn-hide-cat-system:not(.pbn-hide-picking) .chat-container [role="article"]:has(> p > span.text-orange-9:first-child),
        body.pbn-hide-cat-ooc:not(.pbn-hide-picking) .chat-container [role="article"]:has(> p > span.text-blue:first-child) { display: none !important; }
        body:not(.pbn-hide-picking) .chat-container [role="article"].pbn-hidden-rule { display: none !important; }
        body.pbn-hide-picking .chat-container [role="article"].pbn-hidden-rule { opacity: .3; }
        body.pbn-hide-rulepick .chat-container [role="article"] { cursor: pointer; }
        body.pbn-hide-rulepick .chat-container [role="article"]:hover { outline: 1px dashed #e0b84a99; outline-offset: -1px; }
        #pbn-hr-dialog { position: fixed; inset: 0; z-index: 9600; display: flex; align-items: center; justify-content: center; background: #000a; }
        .pbn-hr__panel {
          width: min(620px, 94vw); box-sizing: border-box; padding: 18px 20px; background: #120a0a; color: #e8ddd0;
          border: 1px solid #5a1212; border-radius: 6px; box-shadow: 0 8px 40px #000c; font-family: Georgia, 'Times New Roman', serif; font-size: 1rem;
        }
        .pbn-hr__head { font-family: TMUnicorn, serif; font-size: 1.3rem; letter-spacing: .5px; margin-bottom: 8px; }
        .pbn-hr__hint { color: #9a8a7a; font-style: italic; margin-bottom: 10px; line-height: 1.4; }
        .pbn-hr__text {
          width: 100%; box-sizing: border-box; resize: vertical; padding: 8px 10px; background: #0d0707; color: #e8dcc0;
          border: 1px solid #5a1212; border-radius: 4px; font: 1rem/1.45 Georgia, 'Times New Roman', serif;
        }
        .pbn-hr__text:focus { outline: none; border-color: #e0b84a; }
        .pbn-hr__count { margin-top: 6px; color: #c4b49a; min-height: 1.4em; }
        .pbn-hr__err { color: #f0906a; min-height: 1.2em; }
        .pbn-hr__row { display: flex; gap: 8px; align-items: center; margin-top: 8px; flex-wrap: wrap; }
        .pbn-hr__btn { padding: 6px 14px; cursor: pointer; background: #120a0a; color: #c4b49a; border: 1px solid #9e2b2b80; border-radius: 5px; font: inherit; }
        .pbn-hr__btn:hover { color: #e8dcc0; background: #5a121233; }
        .pbn-hr__btn--primary { color: #f3e6cf; background: #9e2b2b; border-color: #9e2b2b; }
        .pbn-hr__btn--primary:hover { background: #b33434; }
        .pbn-hr__btn--del:hover { color: #f0906a; }
        .pbn-hr-menu { max-width: min(460px, 94vw); }
        .pbn-hr-menu .pbn-tk-menu__item { justify-content: space-between; }
        .pbn-hr-menu__rule { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
        .pbn-hr-menu__n { color: #9a8a7a; font-size: .9rem; }
        body.pbn-hide-picking .chat-container [role="article"] { cursor: pointer; }
        body.pbn-hide-picking .chat-container [role="article"]:hover { outline: 1px dashed #e0b84a99; outline-offset: -1px; }
        body.pbn-hide-picking .chat-container [role="article"].pbn-hidden,
        body.pbn-hide-picking.pbn-hide-cat-whisper .chat-container [role="article"]:is(.pbn-cat-whisper, :has(.whisper-line, .auspex-whisper-line)),
        body.pbn-hide-picking.pbn-hide-cat-system .chat-container [role="article"]:has(> p > span.text-orange-9:first-child),
        body.pbn-hide-picking.pbn-hide-cat-ooc .chat-container [role="article"]:has(> p > span.text-blue:first-child) { opacity: .3; text-decoration: line-through; }
        .pbn-ls-btn {
          flex: 0 0 auto; cursor: pointer; padding: 6px 12px; background: none; border: none;
          font-family: TMUnicorn, serif; font-size: .85rem; letter-spacing: .5px; color: #c4b49a; transition: color .15s, background .15s;
        }
        .pbn-ls-btn:hover:not(:disabled) { color: #e8ddd0; background: #5a121233; }
        .pbn-ls-btn:disabled { opacity: .35; cursor: default; }
        .pbn-ls-btn:focus-visible { outline: 2px solid #e8ddd0; outline-offset: -2px; }
        .pbn-ls-toggle { padding: 6px 16px; }
        .pbn-ls-box { display: none; align-items: center; min-width: 0; }
        #${SEARCH_ID}.pbn-ls--open .pbn-ls-box { display: flex; }
        #${SEARCH_ID}.pbn-ls--open .pbn-ls-toggle { display: none; }
        .pbn-ls-input {
          width: 190px; min-width: 80px; margin: 3px 4px 3px 8px; padding: 3px 8px;
          background: #0d0707; color: #e8ddd0; border: 1px solid #5a1212; border-radius: 4px;
          font-family: Georgia, 'Times New Roman', serif; font-size: .95rem;
        }
        .pbn-ls-input:focus { outline: none; border-color: #9a2020; }
        .pbn-ls-count { min-width: 4.5em; padding: 0 4px; text-align: center; white-space: nowrap; font-family: Georgia, 'Times New Roman', serif; font-size: .9rem; color: #9a8a7a; }
        ::highlight(pbn-log-search) { background-color: #e0b84a40; }
        ::highlight(pbn-log-search-current) { background-color: #e0b84a; color: #120a0a; }
        #pbn-jump {
          position: fixed; z-index: 1500; transform: translateX(-50%); cursor: pointer;
          padding: 7px 18px; background: #120a0aee; color: #e8ddd0; border: 1px solid #9a2020; border-radius: 999px;
          box-shadow: 0 4px 16px #000a; font-family: Georgia, 'Times New Roman', serif; font-size: 1.05rem; white-space: nowrap;
        }
        #pbn-jump[hidden] { display: none; }
        #pbn-jump:hover { background: #3a0e0eee; }
        #pbn-jump:focus-visible { outline: 2px solid #e8ddd0; outline-offset: 2px; }
        #pbn-jump.pbn-jump--new { border-color: #e0b84a; color: #f0d890; }
        .chat-container .pbn-log-hit { outline: 1px solid #e0b84a99; outline-offset: -1px; background: #e0b84a14; border-radius: 3px; }
      `);

      const fmtShort = d => d.toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      async function buildEarlierMenu() {
        const menu = c.el('div', { className: 'pbn-tk-menu pbn-log-menu' }, c.el('div', { className: 'pbn-tk-menu__head', textContent: 'Earlier sessions' }));
        menu.setAttribute('role', 'menu');
        const sessions = db ? (await idb(store('sessions').getAll())).filter(x => x.id !== sessionId).sort((a, b) => b.last - a.last) : [];
        if (!sessions.length) menu.append(c.el('div', { className: 'pbn-tk-menu__note', textContent: 'None saved. Sessions are kept for ' + KEEP_DAYS + ' days.' }));
        for (const x of sessions) {
          const get = c.el('button', { type: 'button', className: 'pbn-tk-menu__item', title: 'Download this session' },
            c.el('span', { textContent: fmtShort(new Date(x.start)) + ' – ' + new Date(x.last).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }),
            c.el('span', { className: 'pbn-log-menu__n', textContent: (x.n || 0) + ' lines' }));
          get.setAttribute('role', 'menuitem');
          get.addEventListener('click', async () => {
            const lines = await sessionLines(x.id);
            download(lines.map(l => ({ ts: new Date(l.ts), text: l.text, html: l.html })), new Date(x.start));
            currentPop?.close();
          });
          const del = c.el('button', { type: 'button', className: 'pbn-log-menu__x', textContent: '✕', title: 'Delete this saved session' });
          del.setAttribute('aria-label', 'Delete the session of ' + fmtShort(new Date(x.start)));
          del.addEventListener('click', async () => {
            if (!confirm('Delete the saved log of ' + fmtShort(new Date(x.start)) + '? This can\'t be undone.')) return;
            await deleteSession(x.id);
            row.remove();
          });
          const row = c.el('div', { className: 'pbn-log-menu__row' }, get, del);
          menu.append(row);
        }
        menu.append(c.el('div', { className: 'pbn-tk-menu__note', textContent: 'Saved in this browser. Reloading within ' + (SESSION_GAP / 3600e3) + ' hours carries on the current session.' }));
        return menu;
      }
      function ensureButton() {
        if (document.getElementById(BTN_ID)) return;
        const tabBar = document.querySelector('.chat-tab-bar');
        if (!tabBar) return;
        const b = c.el('button', { type: 'button', id: BTN_ID, textContent: 'Save Log', title: "Download this session's chat as a text file" });
        b.addEventListener('mousedown', e => e.preventDefault());
        b.addEventListener('click', saveLog);
        const more = c.el('button', { type: 'button', id: BTN_ID + '-more', textContent: '▾', title: 'Earlier sessions' });
        more.setAttribute('aria-label', 'Earlier sessions');
        more.setAttribute('aria-haspopup', 'menu');
        more.addEventListener('mousedown', e => e.preventDefault());
        more.addEventListener('click', async () => {
          if (currentPop?.trigger === more) { currentPop.close(); return; }
          c.openPopover(more, await buildEarlierMenu());
        });
        tabBar.append(b, more);
      }

      // ---- Search (messages currently on the page; whitespace-insensitive;
      // highlights via the CSS Custom Highlight API, no DOM changes).
      const canHighlight = typeof Highlight === 'function' && !!(window.CSS && CSS.highlights);
      let searchState = null;
      const chatRows = () => {
        const cont = document.querySelector(CHAT);
        return cont ? Array.from(cont.querySelectorAll(ROW)).filter(r => r.getClientRects().length) : [];
      };
      function matchRanges(row, needle) {
        const chars = [];
        let hay = '';
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          const t = n.nodeValue;
          for (let i = 0; i < t.length; i++) { if (/\s/.test(t[i])) continue; chars.push([n, i]); hay += t[i]; }
        }
        hay = hay.toLowerCase();
        const ranges = [];
        for (let at = hay.indexOf(needle); at !== -1; at = hay.indexOf(needle, at + needle.length)) {
          const [sn, so] = chars[at], [en, eo] = chars[at + needle.length - 1];
          const r = document.createRange();
          r.setStart(sn, so); r.setEnd(en, eo + 1);
          ranges.push(r);
        }
        // Personal Names: a name shown as yours also matches the game's text.
        row.querySelectorAll('.pbn-nm[data-pbn-nm-orig]').forEach(s => {
          const orig = s.dataset.pbnNmOrig.replace(/\s+/g, '').toLowerCase();
          if (!orig.includes(needle) || s.textContent.replace(/\s+/g, '').toLowerCase().includes(needle)) return;
          const r = document.createRange();
          r.selectNodeContents(s);
          ranges.push(r);
        });
        return ranges;
      }
      function clearHits() {
        if (canHighlight) { CSS.highlights.delete('pbn-log-search'); CSS.highlights.delete('pbn-log-search-current'); }
        document.querySelectorAll('.pbn-log-hit').forEach(r => r.classList.remove('pbn-log-hit'));
      }
      function scrollRowIntoView(row) {
        const cont = document.querySelector(CHAT);
        if (!cont) return;
        const offset = () => { const cr = cont.getBoundingClientRect(), rr = row.getBoundingClientRect(); return rr.top - cr.top - (cr.height - rr.height) / 2; };
        cont.scrollBy({ top: offset(), behavior: 'smooth' });
        setTimeout(() => { if (row.isConnected && Math.abs(offset()) > cont.clientHeight / 2) cont.scrollTop += offset(); }, 700);
      }
      const setNav = (box, any, older = false, newer = false) => { box.older.disabled = !any || !older; box.newer.disabled = !any || !newer; };
      function runSearch(box, dir) {
        const needle = box.input.value.replace(/\s+/g, '').toLowerCase();
        clearHits();
        if (!needle) { searchState = null; box.count.textContent = ''; setNav(box, false); return; }
        const hits = [];
        chatRows().forEach(row => { const ranges = matchRanges(row, needle); if (ranges.length) hits.push({ row, ranges }); });
        if (!hits.length) {
          searchState = null;
          box.count.textContent = 'none';
          box.count.title = 'No matches among the messages on screen. The site only keeps the last 500; older lines are in Save Log.';
          setNav(box, false);
          return;
        }
        let idx = hits.length - 1;
        const prevIdx = searchState?.current ? hits.findIndex(h => h.row === searchState.current) : -1;
        if (dir && prevIdx !== -1) idx = Math.min(hits.length - 1, Math.max(0, prevIdx + dir));
        const cur = hits[idx];
        searchState = { current: cur.row };
        if (canHighlight) {
          CSS.highlights.set('pbn-log-search', new Highlight(...hits.flatMap(h => h.ranges)));
          CSS.highlights.set('pbn-log-search-current', new Highlight(...cur.ranges));
        }
        cur.row.classList.add('pbn-log-hit');
        scrollRowIntoView(cur.row);
        box.count.textContent = `${hits.length - idx} / ${hits.length}`;
        box.count.title = 'Enter: older match · Shift+Enter: newer match · Esc: close';
        setNav(box, true, idx > 0, idx < hits.length - 1);
      }
      function ensureSearch() {
        if (!WITH_SEARCH || document.getElementById(SEARCH_ID)) return;
        const logBtn = document.getElementById(BTN_ID);
        if (!logBtn) return;
        const wrap = c.el('div', { id: SEARCH_ID });
        const toggle = c.el('button', { type: 'button', className: 'pbn-ls-btn pbn-ls-toggle', textContent: 'Search', title: 'Search the chat' });
        const input = c.el('input', { type: 'text', className: 'pbn-ls-input', placeholder: 'Search chat…', spellcheck: false });
        input.setAttribute('aria-label', 'Search the chat');
        const count = c.el('span', { className: 'pbn-ls-count' });
        count.setAttribute('aria-live', 'polite');
        const older = c.el('button', { type: 'button', className: 'pbn-ls-btn', textContent: '▲', title: 'Older match (Enter)' });
        const newer = c.el('button', { type: 'button', className: 'pbn-ls-btn', textContent: '▼', title: 'Newer match (Shift+Enter)' });
        const close = c.el('button', { type: 'button', className: 'pbn-ls-btn', textContent: '✕', title: 'Close search (Esc)' });
        older.setAttribute('aria-label', 'Older match'); newer.setAttribute('aria-label', 'Newer match'); close.setAttribute('aria-label', 'Close search');
        wrap.append(toggle, c.el('span', { className: 'pbn-ls-box' }, input, count, older, newer, close));
        const box = { input, count, older, newer };
        setNav(box, false);
        const open = () => { wrap.classList.add('pbn-ls--open'); input.focus(); input.select(); };
        const shut = () => { wrap.classList.remove('pbn-ls--open'); clearHits(); searchState = null; count.textContent = ''; toggle.focus(); };
        let debounce = null;
        toggle.addEventListener('click', open);
        input.addEventListener('input', () => { clearTimeout(debounce); searchState = null; debounce = setTimeout(() => runSearch(box, 0), 150); });
        input.addEventListener('keydown', e => {
          if (e.key === 'Enter') { e.preventDefault(); clearTimeout(debounce); runSearch(box, searchState ? (e.shiftKey ? 1 : -1) : 0); }
          else if (e.key === 'Escape') { e.preventDefault(); shut(); }
        });
        older.addEventListener('click', () => runSearch(box, -1));
        newer.addEventListener('click', () => runSearch(box, 1));
        close.addEventListener('click', shut);
        [toggle, older, newer, close].forEach(b => b.addEventListener('mousedown', e => e.preventDefault()));
        logBtn.before(wrap);
      }

      // ---- Hide (display only, temporary).
      const HIDE_CATS = [['whisper', 'Whispers'], ['system', 'System messages'], ['ooc', 'OOC & LOOC']];
      const WHISPER_RE = /\bwhispers to\b|A whisper brushes the edge of your awareness|catch the words meant only for another/i;
      const tagged = new WeakSet();
      let tagObserver = null, tagContainer = null;
      function tagWhispers() {
        const cont = document.querySelector(CHAT);
        if (!cont) return;
        cont.querySelectorAll(ROW).forEach(row => {
          if (tagged.has(row)) return;
          tagged.add(row);
          if (WHISPER_RE.test(row.textContent)) row.classList.add('pbn-cat-whisper');
          matchRules(row);
        });
        if (cont !== tagContainer) {
          if (tagObserver) tagObserver.disconnect();
          tagContainer = cont;
          tagObserver = new MutationObserver(tagWhispers);
          tagObserver.observe(cont, { childList: true });
        }
      }
      // ---- Always hide: rules kept across reloads. A rule is a message's
      // whole text as the game wrote it (your names and the word filter don't
      // count); * stands for any text, \* for a real asterisk.
      const RULES_KEY = 'pbn-hide-rules';
      function loadRules() {
        try { const v = JSON.parse(localStorage.getItem(RULES_KEY) || '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string' && x.trim()) : []; } catch (e) { return []; }
      }
      const normText = t => t.replace(/\s+/g, ' ').trim();
      const escapeStars = t => t.replace(/\\/g, '\\\\').replace(/\*/g, '\\*');
      function ruleRe(rule) {
        const r = normText(rule);
        let out = '';
        for (let i = 0; i < r.length; i++) {
          if (r[i] === '\\' && (r[i + 1] === '*' || r[i + 1] === '\\')) out += '\\' + r[++i];
          else if (r[i] === '*') out += '.*';
          else out += r[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        }
        return new RegExp('^' + out + '$');
      }
      let rules = loadRules(), ruleRes = rules.map(ruleRe);
      const rowTexts = new WeakMap();
      const rowText = row => rowTexts.get(row) ?? (rowTexts.set(row, normText(htmlToText(row.innerHTML))), rowTexts.get(row));
      function matchRules(row) {
        const hit = ruleRes.length > 0 && ruleRes.some(re => re.test(rowText(row)));
        if (hit !== row.classList.contains('pbn-hidden-rule')) row.classList.toggle('pbn-hidden-rule', hit);
      }
      function saveRules(next) {
        rules = [...new Set(next.map(normText).filter(Boolean))];
        ruleRes = rules.map(ruleRe);
        localStorage.setItem(RULES_KEY, JSON.stringify(rules));
        document.querySelectorAll(`${CHAT} ${ROW}`).forEach(matchRules);
        refreshHideButton();
      }
      // Writing or changing a rule, with a live count of what it hides.
      function ruleDialog(initial, index = -1) {
        document.getElementById('pbn-hr-dialog')?.remove();
        const ta = c.el('textarea', { className: 'pbn-hr__text', value: initial, spellcheck: false, rows: 4 });
        ta.setAttribute('aria-label', 'Messages to always hide');
        const count = c.el('div', { className: 'pbn-hr__count' });
        const err = c.el('div', { className: 'pbn-hr__err' });
        const btn = (t, cls = '') => c.el('button', { type: 'button', className: 'pbn-hr__btn ' + cls, textContent: t });
        const del = index >= 0 ? btn('Delete rule', 'pbn-hr__btn--del') : null;
        const cancel = btn('Cancel'), save = btn(index >= 0 ? 'Save' : 'Always hide', 'pbn-hr__btn--primary');
        const box = c.el('div', { className: 'pbn-hr__panel' },
          c.el('div', { className: 'pbn-hr__head', textContent: index >= 0 ? 'Edit hide rule' : 'Always hide messages like this' }),
          c.el('div', { className: 'pbn-hr__hint', textContent: 'The whole message has to match. Replace a part that changes (a name, a place) with * , which stands for any text. A real asterisk is written \\*.' }),
          ta, count, err,
          c.el('div', { className: 'pbn-hr__row' }, del, c.el('div', { style: 'flex:1 1 auto' }), cancel, save));
        const overlay = c.el('div', { id: 'pbn-hr-dialog' }, box);
        overlay.setAttribute('role', 'dialog');
        const close = () => { document.removeEventListener('keydown', onKey, true); overlay.remove(); };
        const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
        const update = () => {
          err.textContent = '';
          if (!normText(ta.value)) { count.textContent = ''; return; }
          const re = ruleRe(ta.value);
          const n = [...document.querySelectorAll(`${CHAT} ${ROW}`)].filter(r => re.test(rowText(r))).length;
          count.textContent = n === 1 ? 'Matches 1 message in the chat now.' : `Matches ${n} messages in the chat now.`;
        };
        ta.addEventListener('input', update);
        cancel.addEventListener('click', close);
        overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
        del?.addEventListener('click', () => { saveRules(rules.filter((_, i) => i !== index)); close(); });
        save.addEventListener('click', () => {
          const v = normText(ta.value);
          if (!v || /^[*\s]*$/.test(v)) { err.textContent = 'That would hide every message. Keep some of the text.'; return; }
          const next = [...rules];
          if (index >= 0) next[index] = v; else next.push(v);
          saveRules(next);
          close();
        });
        document.addEventListener('keydown', onKey, true);
        document.body.append(overlay);
        update();
        ta.focus();
      }
      // Picking the message a rule starts from: one click.
      function onRulePick(e) {
        const row = e.target.closest(`${CHAT} ${ROW}`);
        if (!row) return;
        e.preventDefault(); e.stopPropagation();
        stopRulePick();
        ruleDialog(escapeStars(rowText(row)));
      }
      function onRulePickKey(e) { if (e.key === 'Escape') stopRulePick(); }
      function startRulePick() {
        document.body.classList.add('pbn-hide-rulepick');
        document.addEventListener('click', onRulePick, true);
        document.addEventListener('keydown', onRulePickKey, true);
      }
      function stopRulePick() {
        document.body.classList.remove('pbn-hide-rulepick');
        document.removeEventListener('click', onRulePick, true);
        document.removeEventListener('keydown', onRulePickKey, true);
      }
      function buildRulesMenu() {
        const menu = c.el('div', { className: 'pbn-tk-menu pbn-hr-menu' }, c.el('div', { className: 'pbn-tk-menu__head', textContent: 'Always hidden' }));
        menu.setAttribute('role', 'menu');
        if (!rules.length) menu.append(c.el('div', { className: 'pbn-tk-menu__note', textContent: 'No rules yet.' }));
        rules.forEach((r, i) => {
          const n = [...document.querySelectorAll(`${CHAT} .pbn-hidden-rule`)].filter(row => ruleRes[i].test(rowText(row))).length;
          const b = c.el('button', { type: 'button', className: 'pbn-tk-menu__item', title: 'Edit or delete this rule' },
            c.el('span', { className: 'pbn-hr-menu__rule', textContent: r }), c.el('span', { className: 'pbn-hr-menu__n', textContent: n ? String(n) : '' }));
          b.addEventListener('click', () => { currentPop?.close(); ruleDialog(r, i); });
          menu.append(b);
        });
        const add = c.el('button', { type: 'button', className: 'pbn-tk-menu__item', textContent: '+ Write a rule…' });
        add.addEventListener('click', () => { currentPop?.close(); ruleDialog(''); });
        menu.append(c.el('div', { className: 'pbn-tk-menu__sep' }), add);
        return menu;
      }
      const picking = () => document.body.classList.contains('pbn-hide-picking');
      const hiddenCount = () => document.querySelectorAll(`${CHAT} .pbn-hidden`).length;
      const catOn = k => document.body.classList.contains(`pbn-hide-cat-${k}`);
      function refreshHideButton() {
        const b = document.querySelector(`#${HIDE_ID} .pbn-lh-toggle`);
        if (!b) return;
        const n = hiddenCount();
        const text = picking() ? 'Done' : n ? `Hide · ${n}` : 'Hide';
        if (b.textContent !== text) b.textContent = text;
        b.classList.toggle('pbn-lh-btn--active', picking() || n > 0 || HIDE_CATS.some(([k]) => catOn(k)));
        b.title = picking() ? 'Click messages to hide or bring them back; click Done (or Esc) to finish' : 'Temporarily hide chat messages';
      }
      function onPickClick(e) {
        const row = e.target.closest(`${CHAT} ${ROW}`);
        if (!row) return;
        e.preventDefault(); e.stopPropagation();
        row.classList.toggle('pbn-hidden');
        refreshHideButton();
      }
      function onPickKey(e) { if (e.key === 'Escape') stopPicking(); }
      function startPicking() {
        document.body.classList.add('pbn-hide-picking');
        document.addEventListener('click', onPickClick, true);
        document.addEventListener('keydown', onPickKey, true);
        refreshHideButton();
      }
      function stopPicking() {
        document.body.classList.remove('pbn-hide-picking');
        document.removeEventListener('click', onPickClick, true);
        document.removeEventListener('keydown', onPickKey, true);
        refreshHideButton();
      }
      function buildHideMenu() {
        const menu = c.el('div', { className: 'pbn-tk-menu' }, c.el('div', { className: 'pbn-tk-menu__head', textContent: 'Hide messages' }));
        menu.setAttribute('role', 'menu');
        HIDE_CATS.forEach(([key, label]) => {
          const box = c.el('input', { type: 'checkbox', checked: catOn(key) });
          box.addEventListener('change', () => { document.body.classList.toggle(`pbn-hide-cat-${key}`, box.checked); refreshHideButton(); });
          menu.append(c.el('label', { className: 'pbn-tk-menu__check' }, box, label));
        });
        menu.append(c.el('div', { className: 'pbn-tk-menu__sep' }));
        const pick = c.el('button', { type: 'button', className: 'pbn-tk-menu__item', textContent: 'Pick messages to hide…' });
        pick.addEventListener('click', () => { currentPop?.close(); startPicking(); });
        const n = hiddenCount();
        const anyCat = HIDE_CATS.some(([k]) => catOn(k));
        const showAll = c.el('button', {
          type: 'button', className: 'pbn-tk-menu__item', title: 'Also turns the filters above off',
          textContent: n || !anyCat ? `Show all hidden (${n})` : 'Show everything', disabled: !n && !anyCat,
        });
        showAll.addEventListener('click', () => {
          document.querySelectorAll(`${CHAT} .pbn-hidden`).forEach(r => r.classList.remove('pbn-hidden'));
          HIDE_CATS.forEach(([k]) => document.body.classList.remove(`pbn-hide-cat-${k}`));
          currentPop?.close();
          refreshHideButton();
        });
        const always = c.el('button', { type: 'button', className: 'pbn-tk-menu__item', textContent: 'Always hide messages like…', title: 'Click a message, then hide every message with the same text from now on' });
        always.addEventListener('click', () => { currentPop?.close(); startRulePick(); });
        const list = c.el('button', { type: 'button', className: 'pbn-tk-menu__item', textContent: `Always hidden (${rules.length}) ▸` });
        list.addEventListener('click', () => { const at = document.querySelector(`#${HIDE_ID} .pbn-lh-toggle`); currentPop?.close(); c.openPopover(at, buildRulesMenu()); });
        menu.append(pick, showAll, c.el('div', { className: 'pbn-tk-menu__sep' }), always, list);
        return menu;
      }
      function ensureHide() {
        if (!WITH_HIDE || document.getElementById(HIDE_ID)) return;
        const after = document.getElementById(SEARCH_ID) || document.getElementById(BTN_ID);
        if (!after) return;
        const toggle = c.el('button', { type: 'button', className: 'pbn-ls-btn pbn-ls-toggle pbn-lh-toggle', textContent: 'Hide' });
        toggle.setAttribute('aria-haspopup', 'menu');
        toggle.addEventListener('mousedown', e => e.preventDefault());
        toggle.addEventListener('click', () => { if (picking()) { stopPicking(); return; } c.togglePopover(toggle, buildHideMenu); });
        after.before(c.el('div', { id: HIDE_ID }, toggle));
        refreshHideButton();
      }
      function resetHide() {
        if (tagObserver) { tagObserver.disconnect(); tagObserver = null; tagContainer = null; }
        stopPicking();
        stopRulePick();
        HIDE_CATS.forEach(([k]) => document.body.classList.remove(`pbn-hide-cat-${k}`));
      }

      // ---- "Newest messages": shown over the bottom of the chat while it's
      // scrolled up, with a count of messages that arrived since.
      let jumpBtn = null, jumpCont = null, jumpObs = null, unseen = 0;
      const AT_BOTTOM = 60; // px from the bottom that still counts as "at the bottom"
      const scrolledUp = cont => cont.scrollHeight - cont.scrollTop - cont.clientHeight > AT_BOTTOM;
      function placeJump() {
        if (!jumpBtn || !jumpCont) return;
        const up = jumpCont.isConnected && scrolledUp(jumpCont);
        if (!up) unseen = 0;
        jumpBtn.hidden = !up;
        if (!up) return;
        const r = jumpCont.getBoundingClientRect();
        jumpBtn.style.left = (r.left + r.width / 2) + 'px';
        jumpBtn.style.top = (r.bottom - jumpBtn.offsetHeight - 14) + 'px';
        const text = unseen ? `↓ ${unseen} new message${unseen === 1 ? '' : 's'}` : '↓ Newest messages';
        if (jumpBtn.textContent !== text) jumpBtn.textContent = text;
        jumpBtn.classList.toggle('pbn-jump--new', unseen > 0);
      }
      function ensureJump() {
        if (!WITH_JUMP) return;
        if (!jumpBtn) {
          jumpBtn = c.el('button', { type: 'button', id: 'pbn-jump', hidden: true, title: 'Scroll down to the newest messages' });
          jumpBtn.addEventListener('mousedown', e => e.preventDefault());
          jumpBtn.addEventListener('click', () => {
            if (!jumpCont) return;
            const far = jumpCont.scrollHeight - jumpCont.scrollTop - jumpCont.clientHeight > jumpCont.clientHeight * 3;
            jumpCont.scrollTo({ top: jumpCont.scrollHeight, behavior: far ? 'auto' : 'smooth' });
          });
          document.body.append(jumpBtn);
        }
        const cont = document.querySelector(CHAT);
        if (cont && cont !== jumpCont) {
          jumpCont?.removeEventListener('scroll', placeJump);
          jumpObs?.disconnect();
          jumpCont = cont;
          unseen = 0;
          cont.addEventListener('scroll', placeJump, { passive: true });
          jumpObs = new MutationObserver(ms => {
            if (scrolledUp(cont)) for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.matches(ROW)) unseen++;
            placeJump();
          });
          jumpObs.observe(cont, { childList: true });
        }
        placeJump();
      }
      function resetJump() {
        jumpCont?.removeEventListener('scroll', placeJump);
        jumpObs?.disconnect();
        jumpCont = jumpObs = null;
        jumpBtn?.remove();
        jumpBtn = null;
      }
      if (WITH_JUMP) window.addEventListener('resize', placeJump);

      // ---- Word filter: listed words show as a****b in the chat and in
      // dossier looks. Display only: the real word is kept on the span (and
      // put back for saved looks); Save Log writes the game's text.
      const CENSOR_RE = (() => {
        // "word*" also matches any ending (words, wordy…)
        const words = CENSOR.split(/[,\n]/).map(w => w.trim()).filter(w => w.replace(/\*+$/, ''))
          .map(w => w.replace(/\*+$/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + (/\*$/.test(w) ? '[\\p{L}\\p{N}]*' : ''));
        return words.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|')})(?![\\p{L}\\p{N}])`, 'giu') : null;
      })();
      const mask = w => { const ch = Array.from(w); return ch.length < 3 ? ch[0] + '*'.repeat(ch.length - 1) : ch[0] + '*'.repeat(ch.length - 2) + ch[ch.length - 1]; };
      function censorIn(root) {
        if (!CENSOR_RE || !root) return;
        CENSOR_RE.lastIndex = 0;
        if (!CENSOR_RE.test(root.textContent)) return;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (n.parentElement?.closest('.pbn-cf, textarea, input, script, style')) continue;
          CENSOR_RE.lastIndex = 0;
          if (CENSOR_RE.test(n.nodeValue)) nodes.push(n);
        }
        for (const n of nodes) {
          const t = n.nodeValue, frag = document.createDocumentFragment();
          let last = 0;
          CENSOR_RE.lastIndex = 0; // matchAll starts where the last test() stopped
          for (const m of t.matchAll(CENSOR_RE)) {
            const sp = c.el('span', { className: 'pbn-cf', textContent: mask(m[0]) });
            sp.dataset.pbnCf = m[0];
            frag.append(t.slice(last, m.index), sp);
            last = m.index + m[0].length;
          }
          frag.append(t.slice(last));
          n.replaceWith(frag);
        }
      }
      const uncensor = root => root?.querySelectorAll('.pbn-cf').forEach(sp => sp.replaceWith(sp.dataset.pbnCf));
      censorApi = { apply: censorIn, unwrap: uncensor };
      let cfObs = null, cfCont = null, cfQueued = new Set(), cfFrame = 0;
      function ensureCensor() {
        if (!CENSOR_RE) return;
        const cont = document.querySelector(CHAT);
        if (!cont || cont === cfCont) return;
        cfObs?.disconnect();
        cfCont = cont;
        censorIn(cont);
        // A moment later, so Personal Names has wrapped the row's names first
        // (a timer, not a frame: frames don't run in background tabs).
        cfObs = new MutationObserver(ms => {
          for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) cfQueued.add(n.closest?.(ROW) || n);
          if (!cfFrame) cfFrame = setTimeout(() => { cfFrame = 0; cfQueued.forEach(r => r.isConnected && censorIn(r)); cfQueued.clear(); }, 30);
        });
        cfObs.observe(cont, { childList: true, subtree: true });
      }
      function resetCensor() { cfObs?.disconnect(); cfObs = cfCont = null; cfQueued.clear(); }

      // ---- Lifecycle: a 1s tick keeps the hook, buttons and tags current.
      let tick = null, enteredAt = 0;
      function sync() {
        ensureButton();
        ensureSearch();
        ensureHide();
        ensureJump();
        ensureCensor();
        if (WITH_HIDE) { tagWhispers(); refreshHideButton(); }
        if (hooked && hooked.inst.isUnmounted) unhook();
        if (!restored) return;
        if (!hooked) {
          const inst = c.findPlayInstance();
          if (inst) { const wasFallback = !!observedContainer; stopDomFallback(); hookInstance(inst, { backfill: !wasFallback }); }
        }
        if (!hooked && Date.now() - enteredAt > FALLBACK_AFTER_MS) startDomFallback();
        const b = document.getElementById(BTN_ID);
        if (b) {
          const how = hooked ? "recording from the game's RP message list" : observedContainer ? 'FALLBACK: recording from the chat on screen' : 'starting…';
          const title = `Download this session's chat as a text file (${entries.length} messages, ${how})`;
          if (b.title !== title) b.title = title;
        }
      }
      const restoring = restore();
      c.onRoute(c.isPlay, () => { enteredAt = Date.now(); sync(); restoring.then(sync); tick = setInterval(sync, 1000); }, () => {
        clearInterval(tick); tick = null;
        unhook(); stopDomFallback(); clearHits(); searchState = null; resetHide(); resetJump(); resetCensor();
      });
    },
  });

  // ==========================================================================
  // MODULE: Compass Tools
  // ==========================================================================

  defineModule({
    id: 'compass-tools',
    name: 'Compass Tools',
    description: 'Room names when you hover the compass, a Walk / Look / Search switch, a /look in the middle, and Up / Down always on screen.',
    start(c) {
      const DIR = { N: 'north', NE: 'northeast', E: 'east', SE: 'southeast', S: 'south', SW: 'southwest', W: 'west', NW: 'northwest' };
      const MODES = ['walk', 'look', 'search'];
      let mode = 'walk';

      c.addStyle(`
        .pbn-compass-toggle {
          display: flex; margin-bottom: 6px; overflow: hidden; width: 100%; max-width: 230px; box-sizing: border-box;
          border: 1px solid #9e2b2b80; border-radius: 6px;
        }
        .pbn-compass-toggle__btn {
          flex: 1; cursor: pointer; padding: 5px 8px; background: none; border: none;
          font-family: 'Courier New', monospace; font-size: .9rem; letter-spacing: .04em; color: #b0a489; transition: background .12s, color .12s;
        }
        .pbn-compass-toggle__btn + .pbn-compass-toggle__btn { border-left: 1px solid #9e2b2b59; }
        .pbn-compass-toggle__btn:hover { color: #e8dcc0; }
        .pbn-compass-toggle__btn:focus-visible { outline: 2px solid #e0b84a; outline-offset: -2px; }
        .pbn-compass-toggle__btn--active, .pbn-compass-toggle__btn--active:hover { color: #f3e6cf; background: #9e2b2b; }
        .vertical-exits { display: none !important; }
        .compass .compass__cell.compass__cell--center { cursor: pointer; transition: color .12s; }
        .compass .compass__cell.compass__cell--center:hover { color: #e0b84a; }
        .pbn-compass-vertical { margin: 6px 0 0; }
        .pbn-compass-toggle__btn:disabled, .pbn-compass-toggle__btn:disabled:hover { color: #b0a489; opacity: .35; cursor: not-allowed; }
        .pbn-compass-vertical .pbn-vx--locked { color: #d4a34b; }
        .pbn-compass-vertical .pbn-vx--broken { color: #e07062; }
        .pbn-compass-vertical .pbn-vx--aerial-open { color: #aaaa5a; }
        /* A flight exit you can't use looks like no exit: same thing to you. */
      `);

      function applyTooltips(compass) {
        compass.querySelectorAll('.compass__cell').forEach(btn => {
          const m = btn.matches('.compass__cell--open') && (btn.getAttribute('aria-label') || '').match(/^Go \w+ to (.+)$/i);
          if (m) { btn.title = btn.dataset.pbnTip = m[1]; return; }
          // The exit is gone: so is the name we put there (the game doesn't know about it).
          if (btn.dataset.pbnTip) {
            if (btn.title === btn.dataset.pbnTip) btn.removeAttribute('title');
            delete btn.dataset.pbnTip;
          }
        });
        const center = compass.querySelector('.compass__cell--center');
        if (center) center.title = 'Look around';
      }

      const setPressed = (b, on) => { b.classList.toggle('pbn-compass-toggle__btn--active', on); b.setAttribute('aria-pressed', String(on)); };

      function makeToggle(compass) {
        if (compass.previousElementSibling?.id === 'pbn-compass-toggle') return;
        const bar = c.el('div', { id: 'pbn-compass-toggle', className: 'pbn-compass-toggle' });
        bar.setAttribute('role', 'group');
        bar.setAttribute('aria-label', 'Compass click mode');
        MODES.forEach(m => {
          const b = c.el('button', { type: 'button', className: 'pbn-compass-toggle__btn', textContent: m[0].toUpperCase() + m.slice(1) });
          b.dataset.mode = m;
          setPressed(b, m === mode);
          b.addEventListener('mousedown', e => e.preventDefault());
          b.addEventListener('click', () => {
            mode = m;
            bar.querySelectorAll('button').forEach(x => setPressed(x, x.dataset.mode === mode));
            refreshVertical();
          });
          bar.append(b);
        });
        compass.parentElement.insertBefore(bar, compass);
      }

      const VERTICAL = [{ dir: 'up', label: '↑ Up' }, { dir: 'down', label: '↓ Down' }];
      const VX_STATES = ['locked', 'broken', 'aerial-open', 'aerial-locked'];
      function nativeVertical(dir) {
        const re = new RegExp(`\\b${dir}\\b`, 'i');
        return Array.from(document.querySelectorAll('.vertical-exit-btn'))
          .find(b => re.test(`${b.getAttribute('aria-label') || ''} ${b.textContent}`)) || null;
      }
      function makeVertical(compass) {
        if (compass.nextElementSibling?.classList.contains('pbn-compass-vertical')) return;
        const bar = c.el('div', { className: 'pbn-compass-toggle pbn-compass-vertical' });
        bar.setAttribute('role', 'group');
        bar.setAttribute('aria-label', 'Vertical exits');
        VERTICAL.forEach(({ dir, label }) => {
          const b = c.el('button', { type: 'button', className: 'pbn-compass-toggle__btn', textContent: label });
          b.dataset.dir = dir;
          b.dataset.label = label;
          b.addEventListener('mousedown', e => e.preventDefault());
          b.addEventListener('click', () => {
            if (mode !== 'walk') { c.sendCommand(`/${mode} ${dir}`); return; }
            const native = nativeVertical(dir);
            if (native && !native.disabled) native.click();
          });
          bar.append(b);
        });
        compass.after(bar);
        refreshVertical();
      }
      function refreshVertical() {
        document.querySelectorAll('.pbn-compass-vertical button').forEach(b => {
          const native = nativeVertical(b.dataset.dir);
          b.disabled = mode === 'walk' && (!native || native.disabled);
          // Always the plain label; state markers show as colours instead.
          // Only write on change (a text write would re-trigger the observer).
          if (b.textContent !== b.dataset.label) b.textContent = b.dataset.label;
          VX_STATES.forEach(s => b.classList.toggle(`pbn-vx--${s}`, !!native?.classList.contains(`vertical-exit-btn--${s}`)));
          const m = (native?.getAttribute('aria-label') || '').match(/^Go \w+ to (.+)$/i);
          b.title = m ? m[1] : (native?.title || '');
        });
      }

      // A cell's direction regardless of state markers (locked "=", flight,
      // broken door…): aria-label words first, then the N/NE/… letters.
      const DIR_WORD_RE = /\b(?:north|south)(?:east|west)?\b|\b(?:east|west)\b/i;
      const DIR_ABBR_RE = /(?:^|[^A-Z])(NW|NE|SW|SE|N|E|S|W)(?=[^A-Z]|$)/;
      function cellDirection(cell) {
        const w = (cell.getAttribute('aria-label') || '').match(DIR_WORD_RE);
        if (w) return w[0].toLowerCase();
        const a = cell.textContent.toUpperCase().match(DIR_ABBR_RE);
        return a ? DIR[a[1]] : null;
      }

      function attachIntercept(compass) {
        if (compass.dataset.pbnIntercepted) return;
        compass.dataset.pbnIntercepted = '1';
        // pointerdown fires even on disabled cells; capture runs before Vue.
        // Keyboard activation (Enter/Space on a focused cell) only produces a
        // click, so a click with no pointerdown just before it sends too.
        // Either way one activation sends one command.
        let viaPointer = null;
        // The dot in the middle (nothing in the game itself): a plain /look, in every mode.
        compass.addEventListener('mousedown', e => { if (e.target.closest('.compass__cell--center')) e.preventDefault(); });
        compass.addEventListener('pointerdown', e => {
          if (mode === 'walk') return;
          const cell = e.target.closest('.compass__cell');
          const dir = cell && cellDirection(cell);
          if (!dir) return;
          viaPointer = { cell, at: Date.now() };
          c.sendCommand(`/${mode} ${dir}`);
        }, true);
        compass.addEventListener('click', e => {
          if (e.target.closest('.compass__cell--center')) { e.preventDefault(); e.stopPropagation(); c.sendCommand('/look'); return; }
          if (mode === 'walk') return;
          const cell = e.target.closest('.compass__cell');
          if (!cell) return;
          e.preventDefault(); e.stopPropagation();
          const sentAlready = viaPointer && viaPointer.cell === cell && Date.now() - viaPointer.at < 1500;
          viaPointer = null;
          const dir = cellDirection(cell);
          if (!sentAlready && dir) c.sendCommand(`/${mode} ${dir}`);
        }, true);
      }

      const wired = new WeakSet();
      function mountAll() {
        document.querySelectorAll('.compass').forEach(compass => {
          if (wired.has(compass)) return;
          wired.add(compass);
          applyTooltips(compass);
          makeToggle(compass);
          makeVertical(compass);
          attachIntercept(compass);
        });
      }

      let observer = null;
      c.onRoute(c.isPlay, () => {
        if (observer) return;
        observer = new MutationObserver(ms => {
          refreshVertical();
          const toUpdate = new Set();
          for (const m of ms) {
            if (m.type === 'attributes') { const cp = m.target.closest?.('.compass'); if (cp) toUpdate.add(cp); continue; }
            for (const n of m.addedNodes) {
              if (n.nodeType !== 1) continue;
              if (n.classList?.contains('compass') || n.querySelector?.('.compass')) { mountAll(); return; }
              if (n.classList?.contains('compass__cell')) { const cp = n.closest('.compass'); if (cp) toUpdate.add(cp); }
            }
          }
          toUpdate.forEach(applyTooltips);
        });
        observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-label'] });
        mountAll();
      }, () => { if (observer) { observer.disconnect(); observer = null; } });
    },
  });

  // ==========================================================================
  // MODULE: Compact Side Panel
  // ==========================================================================

  defineModule({
    id: 'side-panel',
    name: 'Compact Side Panel',
    description: 'Area map and compass become one, with the room picture next to it, and Info / Actions / Settings move up into the space that frees.',
    note: 'Click the room picture to see it in full. The button in its corner swaps between this and the normal layout, no reload needed.',
    defaultOff: true,
    settings: [
      { key: 'names', label: 'Room names in the compass, where the column is wide enough', type: 'toggle', default: false },
    ],
    start(c) {
      const NAMES = opt('side-panel', 'names', false);
      const COL = 'main.q-page > .play-sidebar-column';
      const LOCKED = isEnabled('layout-lock') || legacyState('layout-lock') === 'running'; // the page doesn't scroll, the open tab does
      // Both grids have the same nine places. The compass stays and takes over
      // what only the map knew: a room with no way to it from here. The map
      // itself is hidden, except for its text when it's too dark to see.
      // Nothing is moved in the page; the column is laid out as a grid instead:
      //   picture | compass
      //   up/down (the game's own, without Compass Tools)
      //   tabs, line, then the open tab with everything that's left
      // The compass gets what it needs (more with names in it), a little bigger in a
      // wide column. The picture gets the rest of the width and always ends where the
      // compass does, cropped to that. --pbn-nav-h is the height of both.
      const NAV = NAMES ? 'clamp(210px, 45%, 300px)' : 'clamp(120px, 19%, 200px)';
      const style = c.addStyle(`
        ${COL} {
          display: grid !important; position: relative; align-content: start; column-gap: 8px;
          grid-template-columns: minmax(0, 1fr) ${NAV};
          grid-template-rows: auto auto auto auto minmax(0, 1fr);
        }
        ${COL} > * { grid-column: 1 / -1; grid-row: 5; min-width: 0; }
        /* A long tab must not stretch the column past the window: it gets what's left and scrolls. */
        ${LOCKED ? `@media (min-width: 1024px) { ${COL} > :is(.opt-container, #pbn-dossier) { contain: size; } }` : ''}
        ${COL} > .pbn-shot-cover { grid-area: auto; }
        ${COL} > .vertical-exits { grid-row: 2; }
        ${COL} > .q-tabs { grid-row: 3; }
        ${COL} > .q-separator { grid-row: 4; }
        ${COL} > .room-image-wrap { grid-column: 1; grid-row: 1; align-self: start; height: var(--pbn-nav-h, 170px); margin: 0 0 6px !important; box-sizing: border-box; cursor: zoom-in; }
        /* The game gives the picture's box the picture's own shape, which would hang it from the top and cut only
           the bottom off. Filling the frame instead lets its centred crop work. */
        ${COL} > .room-image-wrap .room-image { position: absolute; inset: 0; height: 100% !important; aspect-ratio: auto !important; }
        ${COL} > .map-zone { grid-column: 2; grid-row: 1; align-self: start; padding: 0 0 6px; border: 0; background: none; }
        ${COL} > .map-zone .map-zone__label { display: none; }
        ${COL} > .map-zone .map-zone__pane:not(:has(.compass)) { display: none; }
        ${COL} > .map-zone .map-zone__pane:has(.mini-map--darkness) {
          display: flex; position: absolute; z-index: 2; left: 0; top: 0; width: calc(100% - 8px - ${NAV}); height: var(--pbn-nav-h, 170px);
          justify-content: flex-end; pointer-events: none;
        }
        ${COL} .mini-map--darkness { border: 0; background: none; }
        ${COL} .sewer-darkness { min-height: 0; padding: 22px 12px 10px; border-radius: 0 0 8px 8px; background: linear-gradient(#0000, #000c 45%); }
        ${COL} .darkness-text { color: #c4b49a; font-size: .9rem; }
        /* Square, unless names have to fit. */
        ${COL} .compass { ${NAMES ? 'width: 100%; grid-template: repeat(3, 38px) / repeat(3, minmax(0, 1fr)); container: pbn-compass / inline-size;' : 'flex: none; width: 100%; aspect-ratio: 1; grid-template: repeat(3, minmax(0, 1fr)) / repeat(3, minmax(0, 1fr));'} }
        ${COL} .compass .compass__cell { width: 100%; height: 100%; font-size: 13px; overflow: hidden; }
        ${COL} .compass .compass__cell--center { font-size: 15px; }
        ${COL} .pbn-compass-toggle { max-width: none; }
        ${NAMES ? '' : `/* Walk, Look and Search under each other: that's as wide as the compass. */
        ${COL} .pbn-compass-toggle:not(.pbn-compass-vertical) { flex-direction: column; }
        ${COL} .pbn-compass-vertical .pbn-compass-toggle__btn { padding: 5px 0; letter-spacing: 0; }
        ${COL} .pbn-compass-toggle:not(.pbn-compass-vertical) .pbn-compass-toggle__btn + .pbn-compass-toggle__btn { border-left: 0; border-top: 1px solid #9e2b2b59; }`}
        /* A room that the map shows, but no way to it: never named. */
        ${COL} .compass .compass__cell--closed[data-pbn-shut] { background-color: #1d1712; border: 1px dashed #5a4a38; color: #8a7a68; }
        ${NAMES ? `@container pbn-compass (min-width: 225px) {
          ${COL} .compass .compass__cell[data-pbn-room] { font-size: 0; }
          ${COL} .compass .compass__cell[data-pbn-room]::after {
            content: attr(data-pbn-room); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden;
            padding: 0 3px; font: 600 12.5px/1.2 system-ui, 'Segoe UI', sans-serif; letter-spacing: 0; text-align: center; overflow-wrap: anywhere;
          }
        }` : ''}
        #pbn-room-pic { position: fixed; inset: 0; z-index: 7000; display: flex; align-items: center; justify-content: center; background: #000d; cursor: zoom-out; }
        #pbn-room-pic img { max-width: 94vw; max-height: 94vh; border: 1px solid #5a1212; border-radius: 6px; }
      `, { disabled: true });

      // The button that swaps the two layouts. It's in the column's top left
      // corner in both, so it stays under the mouse. Going back to the normal
      // layout only switches the styles above off.
      let compact = opt('side-panel', 'compact', true);
      c.addStyle(`
        ${COL} { position: relative; }
        ${COL} > #pbn-side-swap {
          position: absolute; z-index: 3; left: 6px; top: 6px; grid-area: auto; width: 32px; height: 28px; padding: 0;
          display: flex; align-items: center; justify-content: center; cursor: pointer;
          background: #0d0707cc; color: #c4b49a; border: 1px solid #5a1212; border-radius: 4px; opacity: .7;
        }
        ${COL} > #pbn-side-swap:hover, ${COL} > #pbn-side-swap:focus-visible { opacity: 1; color: #e0b84a; border-color: #e0b84a; outline: none; }
      `);
      const swap = c.el('button', { id: 'pbn-side-swap', type: 'button' });
      swap.addEventListener('mousedown', e => e.preventDefault()); // the command box keeps the cursor
      swap.addEventListener('click', () => {
        compact = !compact;
        const s = loadSettings();
        (s.opts['side-panel'] || (s.opts['side-panel'] = {})).compact = compact;
        try { saveSettings(s); } catch (e) { /* lasts until the reload */ }
        apply();
        window.dispatchEvent(new Event('resize')); // snow lying on the panel moves along
      });
      // Shows the layout you'd get.
      function apply() {
        style.disabled = !compact;
        const text = compact ? 'Normal layout' : 'Compact layout';
        swap.title = text;
        swap.setAttribute('aria-label', text);
        swap.innerHTML = '<svg viewBox="0 0 18 16" width="20" height="18" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">'
          + (compact ? '<path d="M1.5 1.5h15v6h-15zM1.5 10h6v4.5h-6zM10.5 10h6v4.5h-6z"/>' : '<path d="M1.5 1.5h8v6h-8zM12 1.5h4.5v6H12zM1.5 11h15M1.5 14.5h15"/>')
          + '</svg>';
        if (col) measure(col);
      }

      // "Go north to Some Street (locked)" on the compass, "North: Some Street" on the map.
      const nameIn = cell => {
        if (!cell.matches('.compass__cell--open, .compass__cell--aerial-open')) return ''; // only where you can go
        const t = cell.getAttribute('aria-label') || '';
        const go = t.match(/^Go \w+ to (.+)$/);
        return go ? go[1].replace(/ \((?:aerial|aerial, needs Flight)\)/, '').replace(/ \((?:locked|door smashed open)\)$/, '').trim() : '';
      };
      const mark = (cell, key, text) => { if ((cell.dataset[key] || '') !== text) { if (text) cell.dataset[key] = text; else delete cell.dataset[key]; } };
      function label(col) {
        const onMap = new Set();
        col.querySelectorAll('.mini-map__cell--room').forEach(cell => {
          const m = (cell.getAttribute('aria-label') || '').match(/^(\w+): (.+)$/);
          if (m) onMap.add(m[1].toLowerCase());
        });
        const cells = [...col.querySelectorAll('.compass .compass__cell:not(.compass__cell--center)')];
        cells.forEach(cell => {
          const name = nameIn(cell);
          const dir = (cell.getAttribute('aria-label') || '').match(/^(\w+): no exit$/)?.[1].toLowerCase();
          const sign = name ? cell.textContent.trim().replace(/^[NESW]+/, '') : ''; // * † = × as the game adds them
          mark(cell, 'pbnRoom', name ? name + (sign ? ' ' + sign : '') : '');
          mark(cell, 'pbnShut', dir && onMap.has(dir) ? '1' : '');
        });
      }
      function measure(col) {
        const pane = col.querySelector('.compass')?.closest('.map-zone__pane');
        const h = pane?.offsetHeight;
        if (h && col.style.getPropertyValue('--pbn-nav-h') !== h + 'px') col.style.setProperty('--pbn-nav-h', h + 'px');
      }

      let big = null;
      function closeBig() { big?.remove(); big = null; document.removeEventListener('keydown', onKey, true); }
      function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeBig(); } }
      function onClick(e) {
        const wrap = e.target.closest?.(COL + ' > .room-image-wrap');
        if (!compact || !wrap || e.target.closest('button') || document.querySelector('.pbn-broom')) return;
        const src = wrap.querySelector('.room-image img')?.currentSrc;
        if (!src || big) return;
        big = c.el('div', { id: 'pbn-room-pic', title: 'Click to close' }, c.el('img', { src, alt: 'Room picture' }));
        big.addEventListener('click', closeBig);
        document.addEventListener('keydown', onKey, true);
        document.body.append(big);
      }

      let col = null, seen = null, timer = null;
      const sizes = new ResizeObserver(() => { if (col) measure(col); });
      function drop() {
        seen?.disconnect(); sizes.disconnect();
        swap.remove();
        col?.style.removeProperty('--pbn-nav-h');
        col = null;
      }
      function sync() {
        const now = document.querySelector(COL);
        const zone = now?.querySelector(':scope > .map-zone');
        if (now === col && (!col || zone === col._pbnZone)) { if (col && swap.parentElement !== col) col.append(swap); return; }
        drop();
        if (!now || !zone) return;
        col = now;
        col._pbnZone = zone;
        seen = new MutationObserver(() => { label(col); measure(col); });
        seen.observe(zone, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'aria-label'] });
        const pane = zone.querySelector('.compass')?.closest('.map-zone__pane');
        if (pane) sizes.observe(pane);
        col.append(swap);
        label(col);
        measure(col);
      }
      c.onRoute(c.isPlay, () => {
        sync();
        apply();
        timer = setInterval(sync, 1000);
        document.addEventListener('click', onClick);
      }, () => {
        style.disabled = true;
        clearInterval(timer);
        document.removeEventListener('click', onClick);
        closeBig();
        drop();
      });
    },
  });

  // ==========================================================================
  // MODULE: Character Cards
  // ==========================================================================

  const CC = {
    KEY: 'pbn-character-cards', DEFAULT_COLS: 3, MIN_COLS: 1, MAX_COLS: 6, COLS_VAR: '--pbn-cc-cols', READY: 'data-pbn-cc-ready',
    load() {
      try {
        const raw = JSON.parse(localStorage.getItem(CC.KEY) || '{}');
        return {
          order: Array.isArray(raw.order) ? raw.order : [],
          cols: Math.min(CC.MAX_COLS, Math.max(CC.MIN_COLS, parseInt(raw.cols, 10) || CC.DEFAULT_COLS)),
        };
      } catch (e) { return { order: [], cols: CC.DEFAULT_COLS }; }
    },
    save(state) { localStorage.setItem(CC.KEY, JSON.stringify(state)); },
    // Writes one field over what is stored now, and keeps the grid's single
    // shared state object in step, so no control ever writes back a stale
    // snapshot of the other field.
    update(state, patch) { Object.assign(state, CC.load(), patch); CC.save({ order: state.order, cols: state.cols }); },
    setCols(n) { document.documentElement.style.setProperty(CC.COLS_VAR, String(n)); },
  };

  defineModule({
    id: 'character-cards',
    name: 'Character Cards',
    description: 'On My Characters: put the cards in your own order, pick how many fit a row, and find recast, leave and delete in one Options menu. The roster rules move to the bottom of the page.',
    // Before first paint: column count, and the grid stays invisible until
    // arranged (a CSS-only timer reveals it after 1.5s regardless).
    early(c) {
      c.addStyle(`
        .mc-grid { grid-template-columns: repeat(var(${CC.COLS_VAR}, ${CC.DEFAULT_COLS}), 1fr) !important; }
        .mc-grid:not([${CC.READY}]) { visibility: hidden; animation: pbn-cc-failsafe 0s 1.5s forwards; }
        @keyframes pbn-cc-failsafe { to { visibility: visible; } }
      `);
      CC.setCols(CC.load().cols);
    },
    start(c) {
      const getCardKey = a => a.getAttribute('aria-label') || a.querySelector('.mc-card__name')?.textContent.trim() || '';
      function currentOrderedCards(grid) {
        return Array.from(grid.querySelectorAll(':scope > .mc-card'))
          .map((x, i) => ({ x, o: x.style.order !== '' ? parseInt(x.style.order, 10) : i }))
          .sort((a, b) => a.o - b.o).map(z => z.x);
      }
      function applyOrderAndPrune(grid, state) {
        const keyed = Array.from(grid.querySelectorAll(':scope > .mc-card')).map(x => ({ x, key: getCardKey(x) }));
        if (!keyed.length) return; // never prune against a grid whose cards haven't loaded
        const present = new Set(keyed.map(k => k.key));
        const known = state.order.filter(k => present.has(k));
        const knownSet = new Set(known);
        const finalOrder = known.concat(keyed.filter(k => !knownSet.has(k.key)).map(k => k.key));
        finalOrder.forEach((key, i) => { const e = keyed.find(k => k.key === key); if (e) e.x.style.order = String(i); });
        if (finalOrder.join('') !== state.order.join('')) CC.update(state, { order: finalOrder });
      }
      function refreshButtons(grid) {
        const cards = currentOrderedCards(grid);
        cards.forEach((x, i) => {
          const up = x.querySelector('.pbn-cc-up'), down = x.querySelector('.pbn-cc-down');
          if (up) up.disabled = i === 0;
          if (down) down.disabled = i === cards.length - 1;
        });
      }
      function moveCard(grid, state, key, dir) {
        const cards = currentOrderedCards(grid);
        const idx = cards.findIndex(x => getCardKey(x) === key), swap = idx + dir;
        if (idx < 0 || swap < 0 || swap >= cards.length) return;
        [cards[idx], cards[swap]] = [cards[swap], cards[idx]];
        cards.forEach((x, i) => { x.style.order = String(i); });
        CC.update(state, { order: cards.map(getCardKey) });
        refreshButtons(grid);
      }
      function reveal(grid) {
        if (grid.hasAttribute(CC.READY) || !grid.querySelector(':scope > .mc-card')) return;
        const cards = currentOrderedCards(grid);
        cards.forEach((x, i) => { x.style.animationDelay = `${i * 80}ms`; x.style.animationName = 'none'; });
        void grid.offsetWidth;
        cards.forEach(x => { x.style.animationName = ''; });
        grid.setAttribute(CC.READY, '');
      }
      // Shrinks a name that doesn't fit its card on one line, down to 55% of
      // the game's size; anything still too long ends in "…" with the full
      // name as its tooltip.
      function fitNames(grid) {
        grid.querySelectorAll(':scope > .mc-card .mc-card__name').forEach(n => {
          n.style.fontSize = n.style.letterSpacing = n.style.lineHeight = '';
          n.removeAttribute('title');
          if (n.scrollWidth <= n.clientWidth || !n.clientWidth) return;
          const cs = getComputedStyle(n);
          const fs0 = parseFloat(cs.fontSize), ls0 = parseFloat(cs.letterSpacing) || 0;
          // The line keeps its full height, so the rest of the card lines up with its neighbours.
          n.style.lineHeight = cs.lineHeight;
          let k = 1;
          for (let i = 0; i < 3 && n.scrollWidth > n.clientWidth && k > 0.55; i++) {
            k = Math.max(0.55, k * n.clientWidth / n.scrollWidth * 0.98);
            n.style.fontSize = (fs0 * k).toFixed(2) + 'px';
            n.style.letterSpacing = (ls0 * k).toFixed(2) + 'px';
          }
          if (n.scrollWidth > n.clientWidth) n.title = n.textContent.trim();
        });
      }

      function makeBtn(label, className) {
        const b = c.el('button', { type: 'button', textContent: label, className });
        b.addEventListener('mousedown', e => e.preventDefault());
        return b;
      }

      const uiStyle = c.addStyle(`
        .mc-card__respec button, .mc-card__leave button, .mc-grid .mc-card__action--delete { display: none !important; }
        .mc-card__respec:not(:has(> :not(button))), .mc-card__leave:not(:has(> :not(button))) { display: none !important; }
        .pbn-cc-menu {
          position: fixed; z-index: 9000; display: flex; flex-direction: column; min-width: 200px; padding: 4px 0;
          background: linear-gradient(175deg, #161a28 0%, #111520 60%, #0f1118 100%);
          border: 1px solid #ffffff1a; border-radius: 6px; box-shadow: 0 4px 12px #0006, 0 12px 40px #00000040;
        }
        .pbn-cc-menu__item {
          display: block; width: 100%; text-align: left; white-space: nowrap; padding: .7rem 1.1rem; border: 0; background: none; cursor: pointer;
          font-family: Georgia, 'Times New Roman', serif; font-size: .95rem; text-transform: uppercase; letter-spacing: .8px; color: #9a8e7e;
          transition: color .2s, background .2s;
        }
        .pbn-cc-menu__item:hover:not(:disabled) { background: #ffffff0a; color: #e8ddd0; }
        .pbn-cc-menu__item:focus-visible { outline: 2px solid #e31c2580; outline-offset: -2px; }
        .pbn-cc-menu__item:disabled { cursor: default; opacity: .45; }
        .pbn-cc-menu__item--recast { color: #e0c48a; }
        .pbn-cc-menu__item--recast:hover:not(:disabled) { color: #f3e2b8; }
        .pbn-cc-menu__item--leave { color: #c8d6f5; }
        .pbn-cc-menu__item--return { color: #e6c27a; }
        .pbn-cc-menu__item--delete { border-top: 1px solid #ffffff14; }
        .pbn-cc-menu__item--delete:hover:not(:disabled) { color: #c44040; }
        .mc-card__actions .pbn-cc-move { flex: 0 0 auto !important; padding: .75rem .85rem !important; }
        .mc-card__actions .pbn-cc-move:disabled { opacity: .3; }
        .mc-card__actions .pbn-cc-move:disabled:hover { color: #9a8e7e; background: none; }
        /* Right-aligned over the grid's right edge, not stuck to the page's left side. */
        #pbn-cc-stepper {
          display: flex; gap: 8px; align-items: center; justify-content: flex-end; max-width: 1400px; margin: 0 auto 12px;
          font-family: Georgia, 'Times New Roman', serif;
        }
        /* "Applications for Sabbat, Autarkis and independent clan characters"
           shortened; the full text is the link's tooltip. */
        .mc-petition-link .q-btn__content > .block { display: none !important; } /* Quasar's .block is !important */
        .mc-petition-link .q-btn__content::after { content: 'Applications'; }
        /* The roster rules box goes below everything else, unless the game
           marks it urgent. */
        .mc-page:has(> .mc-content) { display: flex; flex-direction: column; }
        .mc-page > .mc-policy-banner:not(.mc-policy-banner--urgent) { order: 1; }
        /* One line per name; long ones are shrunk to fit (fitNames), so one
           long name doesn't make its whole row of cards taller. */
        .mc-grid .mc-card__name { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .pbn-cc-stepper__label { color: #9a8e7e; font-size: .95rem; text-transform: uppercase; letter-spacing: .8px; margin-right: 4px; }
        .pbn-cc-stepper__btn {
          width: 2rem; height: 2rem; padding: 0; cursor: pointer; font-family: inherit; font-size: 1.1rem; line-height: 1; color: #9a8e7e;
          background: linear-gradient(175deg, #161a28 0%, #111520 60%, #0f1118 100%); border: 1px solid #ffffff1a; border-radius: 4px;
          transition: color .2s, border-color .2s;
        }
        .pbn-cc-stepper__btn:hover { color: #e8ddd0; border-color: #e31c2566; }
        .pbn-cc-stepper__btn:focus-visible { outline: 2px solid #e31c2580; outline-offset: 2px; }
        .pbn-cc-stepper__count { min-width: 1.6em; text-align: center; color: #e8ddd0; font-size: 1.05rem; }
      `, { disabled: true });

      function wireCard(grid, state, article) {
        const actions = article.querySelector('.mc-card__actions');
        if (!actions || actions.querySelector('.pbn-cc-up')) return;
        const up = makeBtn('▲', 'mc-card__action pbn-cc-move pbn-cc-up');
        const down = makeBtn('▼', 'mc-card__action pbn-cc-move pbn-cc-down');
        up.setAttribute('aria-label', 'Move card earlier');
        down.setAttribute('aria-label', 'Move card later');
        const sib = actions.querySelector('.mc-card__action');
        c.copyScopeAttrs(sib, up);
        c.copyScopeAttrs(sib, down);
        up.addEventListener('click', () => moveCard(grid, state, getCardKey(article), -1));
        down.addEventListener('click', () => moveCard(grid, state, getCardKey(article), 1));
        actions.append(up, down);
      }

      // Options menu: recast / leave / delete. Originals stay (hidden) and
      // are clicked, so the site's own handlers and confirm dialogs run.
      function itemKind(orig) {
        if (orig.matches('.mc-card__action--delete')) return 'delete';
        if (orig.matches('.mc-card__leave-btn--return')) return 'return';
        if (orig.closest('.mc-card__respec')) return 'recast';
        return 'leave';
      }
      function menuEntries(article) {
        const out = [];
        article.querySelectorAll('.mc-card__respec button, .mc-card__leave button').forEach(b => out.push({ orig: b, label: b.textContent.trim() }));
        const del = article.querySelector('.mc-card__action--delete');
        if (del) out.push({ orig: del, label: del.textContent.trim() || 'Delete' });
        return out;
      }
      function buildMenu(article) {
        const entries = menuEntries(article);
        if (!entries.length) return null;
        const menu = c.el('div', { className: 'pbn-cc-menu' });
        menu.setAttribute('role', 'menu');
        entries.forEach(({ orig, label }) => {
          const item = c.el('button', { type: 'button', className: `pbn-cc-menu__item pbn-cc-menu__item--${itemKind(orig)}`, textContent: label, disabled: orig.disabled });
          item.setAttribute('role', 'menuitem');
          if (orig.title) item.title = orig.title;
          item.addEventListener('click', () => { currentPop?.close(); orig.click(); });
          menu.append(item);
        });
        return menu;
      }
      function wireOptions(article) {
        const actions = article.querySelector('.mc-card__actions');
        if (!actions || actions.querySelector('.pbn-cc-options') || !menuEntries(article).length) return;
        const optsBtn = c.el('button', { type: 'button', className: 'mc-card__action mc-card__action--options pbn-cc-options', textContent: 'Options ▾' });
        optsBtn.setAttribute('aria-haspopup', 'menu');
        optsBtn.setAttribute('aria-expanded', 'false');
        optsBtn.setAttribute('aria-label', 'More options');
        c.copyScopeAttrs(actions.querySelector('.mc-card__action'), optsBtn);
        optsBtn.addEventListener('click', () => {
          const pop = c.togglePopover(optsBtn, () => buildMenu(article), { closeOnScroll: true });
          pop?.menu.querySelector('button:not(:disabled)')?.focus();
        });
        const del = actions.querySelector('.mc-card__action--delete');
        if (del) del.after(optsBtn); else actions.append(optsBtn);
      }

      function buildStepperBar(grid, state) {
        if (grid.previousElementSibling?.id === 'pbn-cc-stepper') return;
        const countEl = c.el('span', { className: 'pbn-cc-stepper__count', textContent: String(state.cols) });
        const minus = makeBtn('–', 'pbn-cc-stepper__btn'), plus = makeBtn('+', 'pbn-cc-stepper__btn');
        minus.setAttribute('aria-label', 'Fewer cards per row');
        plus.setAttribute('aria-label', 'More cards per row');
        const step = d => {
          CC.update(state, { cols: Math.min(CC.MAX_COLS, Math.max(CC.MIN_COLS, CC.load().cols + d)) });
          CC.setCols(state.cols); countEl.textContent = String(state.cols);
          fitNames(grid);
        };
        minus.addEventListener('click', () => step(-1));
        plus.addEventListener('click', () => step(1));
        grid.parentElement.insertBefore(
          c.el('div', { id: 'pbn-cc-stepper' }, c.el('span', { className: 'pbn-cc-stepper__label', textContent: 'Cards per row' }), minus, countEl, plus),
          grid);
      }

      const wired = new WeakSet();
      let gridObserver = null, mountedGrid = null, docObserver = null, resizeObs = null;
      function mount() {
        const grid = document.querySelector('.mc-grid');
        if (!grid) return;
        if (gridObserver) gridObserver.disconnect();
        mountedGrid = grid;
        const state = CC.load();
        CC.setCols(state.cols);
        uiStyle.disabled = false;
        buildStepperBar(grid, state);
        const pet = document.querySelector('.mc-petition-link');
        if (pet && !pet.title) pet.title = pet.textContent.replace(/history_edu/, '').trim();
        // Observer callbacks run before paint, so the unarranged state is never drawn.
        function arrange(s) {
          applyOrderAndPrune(grid, s);
          grid.querySelectorAll(':scope > .mc-card').forEach(x => { if (!wired.has(x)) { wired.add(x); wireCard(grid, s, x); } wireOptions(x); });
          refreshButtons(grid);
          fitNames(grid);
          reveal(grid);
        }
        arrange(state);
        // Cards added or replaced later are wired against this same object
        // (refreshed in place), never a second copy.
        gridObserver = new MutationObserver(() => { Object.assign(state, CC.load()); arrange(state); });
        gridObserver.observe(grid, { childList: true });
        // Re-fit when the cards change width (window size, cards per row).
        let lastW = 0;
        resizeObs?.disconnect();
        resizeObs = new ResizeObserver(() => { const w = grid.clientWidth; if (w !== lastW) { lastW = w; fitNames(grid); } });
        resizeObs.observe(grid);
        document.fonts?.ready.then(() => { if (mountedGrid === grid) fitNames(grid); });
      }
      function syncGrid() { const g = document.querySelector('.mc-grid'); if (g && g !== mountedGrid) mount(); }

      c.onRoute(() => /\/my_characters\/?$/.test(location.pathname) || !!document.querySelector('.mc-grid'), () => {
        syncGrid();
        docObserver = new MutationObserver(syncGrid);
        docObserver.observe(document.documentElement, { childList: true, subtree: true });
      }, () => {
        if (docObserver) { docObserver.disconnect(); docObserver = null; }
        if (gridObserver) { gridObserver.disconnect(); gridObserver = null; }
        resizeObs?.disconnect(); resizeObs = null;
        mountedGrid = null;
        uiStyle.disabled = true;
        document.getElementById('pbn-cc-stepper')?.remove();
      });
    },
  });

  // ==========================================================================
  // MODULE: Description Presets
  // ==========================================================================

  defineModule({
    id: 'desc-presets',
    name: 'Description Presets',
    description: 'Save your /setdesc looks per character and switch between them with the masks icon by the command box. Pieces let many looks share text you change in one place.',
    note: 'You save presets and pieces from the Presets and Pieces rows in the /setdesc window.',
    start(c) {
      const KEY = 'pbn-desc-presets';
      const FIELDS = [
        { key: 'short', label: 'Short description', sel: 'input[aria-label^="Short description"]' },
        { key: 'full', label: 'Full description', sel: 'textarea[aria-label^="Full description"]' },
        { key: 'arrive', label: 'Arrive message', sel: 'input[aria-label^="Arrival message"]' },
        { key: 'depart', label: 'Depart message', sel: 'input[aria-label^="Departure message"]' },
      ];
      const loadAll = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } };
      const saveAll = all => localStorage.setItem(KEY, JSON.stringify(all));
      function charData(all, name) {
        const d = all[name] || (all[name] = { presets: [], last: null });
        if (!Array.isArray(d.presets)) d.presets = [];
        if (!Array.isArray(d.pieces)) d.pieces = [];
        d.pieces = d.pieces.filter(x => x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.text === 'string');
        return d;
      }
      const charName = () => c.getCharName() || 'default';

      const fieldEl = (card, f) => card.querySelector(f.sel);
      function readCard(card) { const o = {}; FIELDS.forEach(f => { const n = fieldEl(card, f); if (n) o[f.key] = n.value; }); return o; }
      function applyToCard(card, preset) {
        FIELDS.forEach(f => {
          if (typeof preset[f.key] !== 'string') return;
          const n = fieldEl(card, f);
          if (n && n.value !== preset[f.key]) c.setNativeValue(n, preset[f.key]);
        });
      }
      function presetMatches(card, p) {
        const cur = readCard(card);
        const keys = FIELDS.map(f => f.key).filter(k => typeof p[k] === 'string');
        return keys.length > 0 && keys.every(k => cur[k] === p[k]);
      }
      const presetParts = p => FIELDS.filter(f => typeof p[f.key] === 'string').map(f => f.label).join(', ');

      // Pieces: named stretches of text that several presets share ("Look",
      // "Outfit: coat"). A preset still keeps its finished text in short/full/
      // arrive/depart, so applying it, the quick menu and the old standalone
      // script read it unchanged. links records which parts of a field are
      // pieces: links.full = ['own text', { p: pieceId }, 'more own text'].
      // Changing a piece rewrites the finished text of every preset linking it.
      const pieceById = (d, id) => d.pieces.find(x => x.id === id);
      const segsOf = (p, k) => (p.links && Array.isArray(p.links[k])) ? p.links[k] : [p[k]];
      const isRef = s => !!s && typeof s === 'object' && typeof s.p === 'string';
      function setLinks(p, k, segs) {
        if (segs.some(isRef)) (p.links || (p.links = {}))[k] = segs;
        else if (p.links) { delete p.links[k]; if (!Object.keys(p.links).length) delete p.links; }
      }
      // Cut a piece's text out of a field's own text, leaving a link in its place.
      function splitSegs(segs, pc) {
        const out = [];
        segs.forEach(s => {
          if (typeof s !== 'string') { out.push(s); return; }
          s.split(pc.text).forEach((b, i) => { if (i) out.push({ p: pc.id }); if (b) out.push(b); });
        });
        return out;
      }
      function linkPieces(p, pieces) {
        const longestFirst = pieces.filter(pc => pc.text).sort((a, b) => b.text.length - a.text.length);
        FIELDS.forEach(f => {
          if (typeof p[f.key] !== 'string') return;
          let segs = segsOf(p, f.key);
          longestFirst.forEach(pc => { segs = splitSegs(segs, pc); });
          setLinks(p, f.key, segs);
        });
      }
      function renderSegs(d, segs) {
        let out = '';
        for (const s of segs) {
          if (typeof s === 'string') out += s;
          else { const pc = isRef(s) && pieceById(d, s.p); if (!pc) return null; out += pc.text; }
        }
        return out;
      }
      function refreshPresets(d) {
        d.presets.forEach(p => {
          if (!p.links) return;
          Object.keys(p.links).forEach(k => { const t = renderSegs(d, segsOf(p, k)); if (t !== null) p[k] = t; });
        });
      }
      const linksPiece = (p, id) => !!p.links && Object.values(p.links).some(segs => Array.isArray(segs) && segs.some(s => isRef(s) && s.p === id));
      const presetsUsing = (d, id) => d.presets.filter(p => linksPiece(p, id));
      const piecesOfPreset = (d, p) => d.pieces.filter(pc => linksPiece(p, pc.id));
      // Presets with this text in their own (not yet linked) text.
      const presetsContaining = (d, text) => !text ? [] : d.presets.filter(p =>
        FIELDS.some(f => typeof p[f.key] === 'string' && segsOf(p, f.key).some(s => typeof s === 'string' && s.includes(text))));
      function unlinkPiece(d, pc) {
        d.presets.forEach(p => {
          if (!p.links) return;
          Object.keys(p.links).forEach(k => {
            const segs = [];
            segsOf(p, k).forEach(s => {
              const v = isRef(s) && s.p === pc.id ? pc.text : s;
              if (typeof v === 'string' && typeof segs[segs.length - 1] === 'string') segs[segs.length - 1] += v;
              else segs.push(v);
            });
            setLinks(p, k, segs);
          });
        });
        d.pieces = d.pieces.filter(x => x.id !== pc.id);
      }
      const newPieceId = () => 'pc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      // Preset names can hold commas, so they're listed with dots.
      const names = (list, max = 6) => list.length <= max ? list.join(' · ') : `${list.slice(0, max).join(' · ')} and ${list.length - max} more`;
      const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

      c.addStyle(`
        .pbn-dp-section { padding-top: 0 !important; }
        .pbn-dp-chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 8px; }
        .pbn-dp-chips__empty { opacity: .75; font-size: 1rem; font-style: italic; line-height: 1.4; }
        .pbn-dp-chip { display: inline-flex; align-items: stretch; overflow: hidden; border: 1px solid #ffffff2e; border-radius: 999px; background: #ffffff0d; }
        .pbn-dp-chip--active { border-color: #c49a4a; background: #c49a4a26; }
        .pbn-dp-chip--editing { border-color: #e8ddd0; border-style: dashed; }
        .pbn-dp-chip button { background: none; border: 0; color: #e8ddd0; cursor: pointer; font: inherit; font-size: .95rem; line-height: 1.3; }
        .pbn-dp-chip__apply { padding: 5px 12px; }
        .pbn-dp-chip--active .pbn-dp-chip__apply { color: #f3e2b8; }
        .pbn-dp-chip__apply:hover { background: #ffffff14; }
        .pbn-dp-chip__n { display: inline-block; margin-left: 7px; padding: 0 6px; border-radius: 999px; background: #ffffff1f; font-size: .85rem; opacity: .85; }
        .pbn-dp-chip__del { padding: 5px 10px 5px 8px; opacity: .55; border-left: 1px solid #ffffff1f !important; }
        .pbn-dp-chip__del:hover { opacity: 1; color: #e07062; background: #ffffff0d; }
        .pbn-dp-pieces { margin-top: 14px; }
        .pbn-dp-link { background: none; border: 0; padding: 2px 0; cursor: pointer; color: #c49a4a; font: inherit; font-size: .95rem; text-decoration: underline dotted; }
        .pbn-dp-link:hover { color: #f3e2b8; }
        .pbn-dp-form { display: none; margin-top: 8px; padding: 10px 12px; border: 1px solid #ffffff1f; border-radius: 6px; background: #0000002e; }
        .pbn-dp-form--open { display: block; }
        .pbn-dp-form__title { font-size: 1rem; font-weight: 600; color: #f3e2b8; margin-bottom: 8px; }
        .pbn-dp-form__name, .pbn-dp-form__text {
          width: 100%; box-sizing: border-box; padding: 6px 9px; margin-bottom: 8px; background: #00000040; color: #e8ddd0;
          border: 1px solid #ffffff2e; border-radius: 4px; font: inherit; font-size: 1rem;
        }
        .pbn-dp-form__text { min-height: 7em; resize: vertical; line-height: 1.4; }
        .pbn-dp-form__name:focus, .pbn-dp-form__text:focus { outline: none; border-color: #c49a4a; }
        .pbn-dp-form__parts { display: flex; flex-wrap: wrap; gap: 4px 16px; margin-bottom: 10px; font-size: .95rem; }
        .pbn-dp-form__parts label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
        .pbn-dp-form__sub { width: 100%; font-size: 1rem; opacity: .85; margin-bottom: 2px; }
        .pbn-dp-form__info { font-size: 1rem; line-height: 1.4; opacity: .9; margin-bottom: 10px; }
        .pbn-dp-form__row { display: flex; flex-wrap: wrap; gap: 8px; justify-content: flex-end; align-items: center; }
        .pbn-dp-form__msg { flex: 1 1 100%; font-size: 1rem; line-height: 1.4; }
        .pbn-dp-form__msg:empty { display: none; }
        .pbn-dp-form__msg--err { color: #e07062; }
        .pbn-dp-form__msg--ok { color: #9fd08a; }
        .pbn-dp-btn { cursor: pointer; padding: 5px 14px; border-radius: 4px; font: inherit; font-size: .95rem; background: #ffffff0d; color: #e8ddd0; border: 1px solid #ffffff2e; }
        .pbn-dp-btn:hover:not(:disabled) { background: #ffffff1a; }
        .pbn-dp-btn:disabled { opacity: .45; cursor: default; }
        .pbn-dp-btn--primary { background: #9e2b2b; border-color: #9e2b2b; color: #f3e6cf; }
        .pbn-dp-btn--primary:hover:not(:disabled) { background: #b33434; }
        .pbn-dp-btn--del { margin-right: auto; color: #e07062; border-color: #e0706255; }
        body.pbn-dp-auto .q-dialog:has(.desc-card) { visibility: hidden !important; }
      `);

      let autoRunning = false;

      const msgSet = (el, text, kind = 'err') => { el.textContent = text; el.className = `pbn-dp-form__msg pbn-dp-form__msg--${kind}`; };
      // Quasar closes the dialog on Escape keyup; our forms close themselves instead.
      function escCloses(node, close) {
        node.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
        node.addEventListener('keyup', e => { if (e.key === 'Escape') e.stopPropagation(); });
      }

      function buildSaveForm(card, onSaved) {
        const nameInput = c.el('input', { type: 'text', className: 'pbn-dp-form__name', placeholder: 'Preset name, e.g. Hooded', maxLength: 40 });
        const boxes = FIELDS.map(f => { const b = c.el('input', { type: 'checkbox', checked: true }); b.dataset.key = f.key; return { b, f }; });
        const parts = c.el('div', { className: 'pbn-dp-form__parts' }, ...boxes.map(({ b, f }) => c.el('label', {}, b, f.label)));
        const linkRow = c.el('div', { className: 'pbn-dp-form__parts' });
        let linkBoxes = [];
        const msg = c.el('span', { className: 'pbn-dp-form__msg' });
        const cancel = c.el('button', { type: 'button', className: 'pbn-dp-btn', textContent: 'Cancel' });
        const save = c.el('button', { type: 'button', className: 'pbn-dp-btn pbn-dp-btn--primary', textContent: 'Save preset' });
        const form = c.el('div', { className: 'pbn-dp-form' }, nameInput, parts, linkRow, c.el('div', { className: 'pbn-dp-form__row' }, msg, cancel, save));
        const close = () => { form.classList.remove('pbn-dp-form--open'); msg.textContent = ''; };
        const tickedKeys = () => boxes.filter(x => x.b.checked).map(x => x.b.dataset.key);
        // Pieces whose text is in the ticked fields: offered as links, all ticked.
        function showLinks() {
          const d = charData(loadAll(), charName());
          const cur = readCard(card);
          const keys = tickedKeys();
          const was = new Map(linkBoxes.map(x => [x.pc.id, x.b.checked]));
          const found = d.pieces.filter(pc => pc.text && keys.some(k => typeof cur[k] === 'string' && cur[k].includes(pc.text)));
          linkBoxes = found.map(pc => ({ pc, b: c.el('input', { type: 'checkbox', checked: was.has(pc.id) ? was.get(pc.id) : true }) }));
          linkRow.textContent = '';
          linkRow.style.display = found.length ? '' : 'none';
          if (found.length) linkRow.append(c.el('div', { className: 'pbn-dp-form__sub', textContent: 'Uses these pieces (it changes when they do):' }),
            ...linkBoxes.map(({ b, pc }) => c.el('label', {}, b, pc.name)));
        }
        boxes.forEach(x => x.b.addEventListener('change', showLinks));
        function submit() {
          const presetName = nameInput.value.trim();
          const keys = tickedKeys();
          if (!presetName) { msgSet(msg, 'Give the preset a name.'); nameInput.focus(); return; }
          if (!keys.length) { msgSet(msg, 'Tick at least one field.'); return; }
          const cur = readCard(card);
          const preset = { name: presetName };
          keys.forEach(k => { if (typeof cur[k] === 'string') preset[k] = cur[k]; });
          linkPieces(preset, linkBoxes.filter(x => x.b.checked).map(x => x.pc));
          const all = loadAll();
          const d = charData(all, charName());
          const idx = d.presets.findIndex(p => p.name.toLowerCase() === presetName.toLowerCase());
          if (idx >= 0) {
            if (!confirm(`A preset called "${d.presets[idx].name}" exists. Replace it with the current fields?`)) return;
            d.presets[idx] = preset;
          } else d.presets.push(preset);
          d.last = preset.name;
          saveAll(all);
          close();
          onSaved();
        }
        cancel.addEventListener('click', close);
        save.addEventListener('click', submit);
        nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); } });
        escCloses(form, close);
        return {
          form,
          open() {
            form.classList.add('pbn-dp-form--open');
            // The last look you put on: re-saving it after a change is the usual case.
            nameInput.value = charData(loadAll(), charName()).last || '';
            boxes.forEach(x => { x.b.checked = true; });
            linkBoxes = [];
            showLinks();
            msg.textContent = '';
            nameInput.focus(); nameInput.select();
          },
        };
      }

      // One form for making a piece and for changing one.
      function buildPieceForm(card, getSel, onChange) {
        const title = c.el('div', { className: 'pbn-dp-form__title' });
        const nameInput = c.el('input', { type: 'text', className: 'pbn-dp-form__name', placeholder: 'Piece name, e.g. Look or Outfit: coat', maxLength: 40 });
        const text = c.el('textarea', { className: 'pbn-dp-form__text', placeholder: 'The text of this piece, word for word as it goes in your description.' });
        const info = c.el('div', { className: 'pbn-dp-form__info' });
        const msg = c.el('span', { className: 'pbn-dp-form__msg' });
        const del = c.el('button', { type: 'button', className: 'pbn-dp-btn pbn-dp-btn--del', textContent: 'Delete piece' });
        const insert = c.el('button', { type: 'button', className: 'pbn-dp-btn', textContent: 'Insert into description' });
        const cancel = c.el('button', { type: 'button', className: 'pbn-dp-btn', textContent: 'Close' });
        const save = c.el('button', { type: 'button', className: 'pbn-dp-btn pbn-dp-btn--primary' });
        const form = c.el('div', { className: 'pbn-dp-form' }, title, nameInput, text, info, c.el('div', { className: 'pbn-dp-form__row' }, msg, del, insert, cancel, save));
        let editing = null; // piece id, or null while making a new one
        const d0 = () => charData(loadAll(), charName());
        const saved = () => editing && pieceById(d0(), editing);
        const dirty = () => { const pc = saved(); return pc ? (pc.text !== text.value || pc.name !== nameInput.value.trim()) : !!(nameInput.value.trim() || text.value.trim()); };

        function showInfo() {
          const d = d0();
          const pc = saved();
          const t = text.value.trim();
          if (!pc) {
            const hits = presetsContaining(d, t).map(p => p.name);
            info.textContent = !t ? 'Type the text, or close this, select text in a description field below and click New piece again.'
              : hits.length ? `Found word for word in ${hits.length} of your ${plural(d.presets.length, 'preset', 'presets')}: ${names(hits)}. They will all use this piece.`
              : 'Not in any saved preset yet. After making it, use Insert into description, then save a preset.';
            return;
          }
          const using = presetsUsing(d, pc.id);
          const users = using.map(p => p.name);
          // The rest are named too: a preset with an older copy of the text shows up here.
          const others = d.presets.filter(p => !using.includes(p)).map(p => p.name);
          const changed = pc.text !== text.value;
          info.textContent = !users.length ? 'No preset uses this piece yet.'
            : changed ? `Saving changes the text in ${plural(users.length, 'preset', 'presets')}: ${names(users)}.`
            : `Used in ${users.length} of your ${plural(d.presets.length, 'preset', 'presets')}: ${names(users)}.` + (others.length ? ` Not in: ${names(others)}.` : '');
          insert.disabled = changed;
          insert.title = changed ? 'Save your changes first' : 'Puts the text where your cursor was in the description fields';
        }
        function setMode(pc) {
          editing = pc ? pc.id : null;
          title.textContent = pc ? `Piece: ${pc.name}` : 'New piece';
          save.textContent = pc ? 'Save changes' : 'Make piece';
          del.style.display = insert.style.display = pc ? '' : 'none';
          if (pc) { nameInput.value = pc.name; text.value = pc.text; }
          showInfo();
        }
        const close = () => { form.classList.remove('pbn-dp-form--open'); editing = null; msg.textContent = ''; onChange(); };
        function submit() {
          const name = nameInput.value.trim();
          const body = text.value.trim();
          if (!name) { msgSet(msg, 'Give the piece a name.'); nameInput.focus(); return; }
          if (!body) { msgSet(msg, editing ? 'A piece needs some text. To get rid of it, use Delete piece.' : 'A piece needs some text.'); text.focus(); return; }
          const all = loadAll();
          const d = charData(all, charName());
          if (d.pieces.some(x => x.id !== editing && x.name.toLowerCase() === name.toLowerCase())) { msgSet(msg, `There is already a piece called "${name}".`); nameInput.focus(); return; }
          if (!editing) {
            const pc = { id: newPieceId(), name, text: body };
            const hits = presetsContaining(d, body);
            d.pieces.push(pc);
            hits.forEach(p => linkPieces(p, [pc]));
            saveAll(all);
            setMode(pc);
            msgSet(msg, hits.length ? `Made. ${plural(hits.length, 'preset uses', 'presets use')} it now.` : 'Made.', 'ok');
          } else {
            const pc = pieceById(d, editing);
            if (!pc) { close(); return; }
            const old = pc.text;
            pc.name = name;
            pc.text = body;
            refreshPresets(d);
            saveAll(all);
            let note = '';
            if (old !== body) {
              // Same change in the window, if the old text is in it.
              let hit = false;
              FIELDS.forEach(f => {
                const n = fieldEl(card, f);
                if (n && n.value.includes(old)) { c.setNativeValue(n, n.value.split(old).join(body)); hit = true; }
              });
              const used = presetsUsing(d, pc.id).length;
              note = (used ? ` Changed in ${plural(used, 'preset', 'presets')}.` : '') +
                (hit ? ' The description below has the new text too; click Save to wear it.' : '');
            }
            setMode(pc);
            msgSet(msg, `Saved.${note}`, 'ok');
          }
          onChange();
        }
        function doInsert() {
          const pc = saved();
          if (!pc) return;
          const s = getSel();
          const f = FIELDS.find(x => x.key === s?.key) || FIELDS[1];
          const n = fieldEl(card, f);
          if (!n) return;
          const v = n.value;
          // At the cursor (after any selection, never over it); else at the end of the full description.
          let at = s && s.key === f.key ? Math.min(Math.max(s.end, 0), v.length) : v.length;
          let ins = pc.text;
          if (!s && v && !v.endsWith('\n')) ins = '\n\n' + ins;
          c.setNativeValue(n, v.slice(0, at) + ins + v.slice(at));
          at += ins.length;
          n.focus();
          try { n.setSelectionRange(at, at); } catch (e) { /* input type without selection */ }
          msgSet(msg, `Inserted into ${f.label}.`, 'ok');
        }
        del.addEventListener('click', () => {
          const pc = saved();
          if (!pc) return;
          const all = loadAll();
          const d = charData(all, charName());
          const used = presetsUsing(d, pc.id).length;
          if (!confirm(`Delete the piece "${pc.name}"?` + (used ? `\n\nThe ${plural(used, 'preset', 'presets')} using it keep the text as their own; they just stop changing with it.` : ''))) return;
          unlinkPiece(d, pieceById(d, pc.id));
          saveAll(all);
          close();
        });
        insert.addEventListener('click', doInsert);
        cancel.addEventListener('click', () => { if (!dirty() || confirm('Close without saving your changes to this piece?')) close(); });
        save.addEventListener('click', submit);
        text.addEventListener('input', () => { showInfo(); msg.textContent = ''; });
        nameInput.addEventListener('input', () => { msg.textContent = ''; });
        nameInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); submit(); } });
        escCloses(form, () => { if (!dirty() || confirm('Close without saving your changes to this piece?')) close(); });
        return {
          form,
          editingId: () => (form.classList.contains('pbn-dp-form--open') ? editing ?? '' : null),
          // pc: edit that piece; else a new one, filled with selected text if any.
          open(pc, selected) {
            if (form.classList.contains('pbn-dp-form--open') && dirty() && !confirm('Leave your unsaved changes to this piece?')) return;
            form.classList.add('pbn-dp-form--open');
            msg.textContent = '';
            if (pc) { setMode(pc); text.focus(); }
            else { nameInput.value = ''; text.value = (selected || '').trim(); setMode(null); nameInput.focus(); }
            onChange();
          },
        };
      }

      function enhanceCard(card) {
        if (card.dataset.pbnDp || !card.querySelector(FIELDS[1].sel)) return;
        card.dataset.pbnDp = '1';
        const first = card.querySelector('.q-card__section');
        const section = c.el('div', { className: 'q-card__section q-card__section--vert q-pb-sm pbn-dp-section' });
        c.copyScopeAttrs(first, section);
        const siteLabel = card.querySelector('.desc-field-label');
        const mkHead = (icon, label, hint) => {
          const head = c.el('div', { className: 'desc-field-label' });
          head.innerHTML = `<i aria-hidden="true" class="q-icon notranslate material-icons q-mr-xs text-grey-5" style="font-size:14px"><span aria-hidden="true">${icon}</span></i>`;
          head.append(c.el('span', { textContent: label }), c.el('span', { className: 'desc-field-hint', textContent: hint }));
          c.copyScopeAttrs(siteLabel, head);
          head.querySelectorAll('*').forEach(n => c.copyScopeAttrs(siteLabel, n));
          return head;
        };

        // Where the cursor or selection last was in one of the four fields.
        let sel = null;
        const track = e => {
          const f = FIELDS.find(x => e.target.matches?.(x.sel));
          if (!f) return;
          try { sel = { key: f.key, start: e.target.selectionStart, end: e.target.selectionEnd }; } catch (err) { sel = null; }
          syncNewLink();
        };
        ['select', 'keyup', 'mouseup', 'focusin', 'input'].forEach(t => card.addEventListener(t, track));
        const selectedText = () => {
          if (!sel || sel.start == null || sel.end <= sel.start) return '';
          const n = fieldEl(card, FIELDS.find(x => x.key === sel.key));
          return n ? n.value.slice(sel.start, sel.end).trim() : '';
        };

        const chips = c.el('div', { className: 'pbn-dp-chips' });
        const link = c.el('button', { type: 'button', className: 'pbn-dp-link', textContent: 'Save current as preset…' });
        const saveForm = buildSaveForm(card, () => render());
        link.addEventListener('click', () => saveForm.open());

        const pieceChips = c.el('div', { className: 'pbn-dp-chips' });
        const newLink = c.el('button', { type: 'button', className: 'pbn-dp-link' });
        newLink.addEventListener('mousedown', e => e.preventDefault()); // keep the field's selection
        const pieceForm = buildPieceForm(card, () => sel, () => render());
        newLink.addEventListener('click', () => pieceForm.open(null, selectedText()));
        function syncNewLink() {
          newLink.textContent = selectedText() ? 'New piece from the selected text…' : 'New piece…';
        }
        syncNewLink();

        function render() {
          const name = charName();
          const d = charData(loadAll(), name);
          const cur = readCard(card);
          chips.textContent = '';
          if (!d.presets.length) chips.append(c.el('span', { className: 'pbn-dp-chips__empty', textContent: `No presets for ${name} yet.` }));
          d.presets.forEach(p => {
            const used = piecesOfPreset(d, p).map(pc => pc.name);
            const apply = c.el('button', { type: 'button', className: 'pbn-dp-chip__apply', textContent: p.name,
              title: `Fills: ${presetParts(p)}` + (used.length ? `\nPieces: ${used.join(', ')}` : '') });
            apply.addEventListener('click', () => {
              applyToCard(card, p);
              const all = loadAll(); charData(all, name).last = p.name; saveAll(all);
              render();
            });
            const del = c.el('button', { type: 'button', className: 'pbn-dp-chip__del', textContent: '×', title: `Delete preset "${p.name}"` });
            del.setAttribute('aria-label', `Delete preset ${p.name}`);
            del.addEventListener('click', () => {
              if (!confirm(`Delete the preset "${p.name}"? Your current description isn't affected.`)) return;
              const all = loadAll(); const dd = charData(all, name);
              dd.presets = dd.presets.filter(x => x.name !== p.name);
              if (dd.last === p.name) dd.last = null;
              saveAll(all);
              render();
            });
            chips.append(c.el('span', { className: 'pbn-dp-chip' + (presetMatches(card, p) ? ' pbn-dp-chip--active' : '') }, apply, del));
          });

          pieceChips.textContent = '';
          if (!d.pieces.length) {
            pieceChips.append(c.el('span', { className: 'pbn-dp-chips__empty',
              textContent: 'No pieces yet. Select text you repeat in many presets, like the paragraph about your looks, then click New piece.' }));
          }
          const editing = pieceForm.editingId();
          d.pieces.forEach(pc => {
            const n = presetsUsing(d, pc.id).length;
            const inWindow = FIELDS.some(f => typeof cur[f.key] === 'string' && cur[f.key].includes(pc.text));
            const b = c.el('button', { type: 'button', className: 'pbn-dp-chip__apply',
              title: `Change or insert "${pc.name}". Used in ${plural(n, 'preset', 'presets')}.` + (inWindow ? '\nIn the description below.' : '') },
            pc.name, c.el('span', { className: 'pbn-dp-chip__n', textContent: String(n) }));
            b.setAttribute('aria-label', `Piece ${pc.name}, used in ${plural(n, 'preset', 'presets')}`);
            b.addEventListener('click', () => pieceForm.open(pc));
            pieceChips.append(c.el('span', { className: 'pbn-dp-chip' + (inWindow ? ' pbn-dp-chip--active' : '') + (editing === pc.id ? ' pbn-dp-chip--editing' : '') }, b));
          });
        }
        render();
        card.addEventListener('input', e => { if (!e.target.closest('.pbn-dp-section')) render(); });
        const pieces = c.el('div', { className: 'pbn-dp-pieces' },
          mkHead('extension', 'Pieces', '— shared text: change it once and every preset using it follows'),
          pieceChips, newLink, pieceForm.form);
        section.append(mkHead('theater_comedy', 'Presets', '— click a look to fill the fields, then Save'), chips, link, saveForm.form, pieces);
        first.after(section);
      }

      function openCard() {
        const card = document.querySelector('.q-dialog .desc-card');
        return card && card.querySelector(FIELDS[1].sel) ? card : null;
      }

      async function applyAndSave(preset) {
        if (autoRunning) return;
        autoRunning = true;
        document.body.classList.add('pbn-dp-auto');
        try {
          let card = openCard();
          if (!card) {
            if (!await c.sendCommand('/setdesc')) return;
            card = await c.waitFor(openCard, 5000);
            if (!card) return;
            await c.sleep(150); // let the dialog load its current values
          }
          applyToCard(card, preset);
          await c.sleep(80);
          card.querySelector('.desc-save-btn')?.click();
          if (await c.waitFor(() => !card.isConnected, 5000)) {
            const all = loadAll(); charData(all, charName()).last = preset.name; saveAll(all);
          }
          // If it didn't close, the finally reveals it with the site's error.
        } finally {
          document.body.classList.remove('pbn-dp-auto');
          autoRunning = false;
        }
      }

      function buildQuickMenu() {
        const name = charName();
        const d = charData(loadAll(), name);
        const menu = c.el('div', { className: 'pbn-tk-menu' }, c.el('div', { className: 'pbn-tk-menu__head', textContent: `${name} — looks` }));
        menu.setAttribute('role', 'menu');
        if (!d.presets.length) menu.append(c.el('div', { className: 'pbn-tk-menu__note', textContent: 'No presets yet. Open /setdesc and use "Save current as preset…".' }));
        d.presets.forEach(p => {
          const item = c.el('button', { type: 'button', className: 'pbn-tk-menu__item', title: `Sets: ${presetParts(p)}` },
            c.el('span', { className: 'pbn-tk-menu__check', textContent: d.last === p.name ? '✓' : '' }), p.name);
          item.setAttribute('role', 'menuitem');
          item.addEventListener('click', async () => {
            menu.querySelectorAll('button').forEach(b => { b.disabled = true; });
            await applyAndSave(p);
            currentPop?.close();
          });
          menu.append(item);
        });
        const edit = c.el('button', { type: 'button', className: 'pbn-tk-menu__item' }, c.el('span', { className: 'pbn-tk-menu__check' }), 'Open /setdesc…');
        edit.addEventListener('click', () => { currentPop?.close(); c.sendCommand('/setdesc'); });
        menu.append(c.el('div', { className: 'pbn-tk-menu__sep' }), edit);
        return menu;
      }

      function ensureQuickButton() {
        if (!c.isPlay() || document.getElementById('pbn-dp-quick')) return;
        const btn = makeIconButton('pbn-dp-quick', 'theater_comedy', 'Description presets');
        if (!btn) return;
        btn.addEventListener('click', () => {
          const pop = c.togglePopover(btn, buildQuickMenu, { above: true });
          pop?.menu.querySelector('.pbn-tk-menu__item')?.focus();
        });
      }

      new MutationObserver(() => {
        const card = openCard();
        if (card && !autoRunning) enhanceCard(card);
        ensureQuickButton();
      }).observe(document.body, { childList: true, subtree: true });
      ensureQuickButton();
    },
  });

  // Icon button in the command box's icon row, copied from the site's own
  // "Set your mood" button so it matches; inserted just before it.
  function makeIconButton(id, icon, label) {
    const mood = document.querySelector('.command-bar .q-field__append [aria-label="Set your mood"]');
    if (!mood) return null;
    const btn = el('button', { id, type: 'button', className: mood.className, title: label });
    copyScopeAttrs(mood, btn);
    btn.setAttribute('style', mood.getAttribute('style') || '');
    btn.setAttribute('aria-label', label);
    btn.setAttribute('aria-haspopup', 'menu');
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = '<span class="q-focus-helper"></span><span class="q-btn__content text-center col items-center q-anchor--skip justify-center row no-wrap">' +
      `<i aria-hidden="true" class="q-icon notranslate material-icons" role="img"><span aria-hidden="true">${icon}</span></i></span>`;
    btn.addEventListener('mousedown', e => e.preventDefault());
    mood.before(btn);
    return btn;
  }

  // ==========================================================================
  // MODULE: Language Switcher
  // ==========================================================================

  defineModule({
    id: 'speak',
    name: 'Language Switcher',
    description: 'A language button by the command box: switch with one click, or tag only the next line. Each character keeps their own languages.',
    note: 'Tick yours under Manage languages… in its menu. After that it follows the game\'s "learned" and "now speak in" lines by itself.',
    start(c) {
      const KEY = 'pbn-speak';
      const ENGLISH = 'English';
      const CATALOG = [
        ['Ancient Greek', ['greek']], ['Arabic', []], ['Bengali', []], ['Danish', ['dansk']], ['Dutch', []], ['Farsi', ['persian']],
        ['French', []], ['Gaelic', ['irish', 'gaeilge', 'scottish gaelic']], ['German', []],
        ['Hebrew', ['ivrit', 'modern hebrew', 'biblical hebrew']], ['Hindi', []], ['Italian', []], ['Japanese', []], ['Korean', []],
        ['Latin', []], ['Mandarin', []], ['Norwegian', ['norsk']], ['Polish', []], ['Portuguese', []], ['Romanian', []], ['Russian', []],
        ['Spanish', []], ['Swahili', []], ['Swedish', ['svenska']], ['Tagalog', ['filipino']], ['Turkish', []], ['Ukrainian', []],
        ['Urdu', []], ['Vietnamese', []], ['Yiddish', ['yidish', 'mameloshn', 'mameloshen']],
      ];
      function canonical(name) {
        const n = String(name || '').trim().toLowerCase();
        if (!n) return null;
        if (n === 'english') return ENGLISH;
        for (const [lang, aliases] of CATALOG) if (lang.toLowerCase() === n || aliases.includes(n)) return lang;
        return null;
      }
      const cmdName = lang => lang.toLowerCase();
      const loadAll = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } };
      const saveAll = all => localStorage.setItem(KEY, JSON.stringify(all));
      function charData(all, name) {
        const d = all[name] || (all[name] = { known: [], current: ENGLISH });
        if (!Array.isArray(d.known)) d.known = [];
        if (!d.current) d.current = ENGLISH;
        return d;
      }
      const charName = () => c.getCharName() || 'default';
      function update(fn) {
        const all = loadAll();
        const d = charData(all, charName());
        fn(d);
        d.known = CATALOG.map(([l]) => l).filter(l => d.known.includes(l));
        saveAll(all);
        refreshBadge();
      }

      // The game's own [SYSTEM] confirmations keep the list current. Only
      // system lines count, and the confirmation has to be the whole line, so
      // a player quoting one can't change anything.
      const LEAD = String.raw`^\s*(?:\[SYSTEM\]\s*)?`;
      const SPEAK_RE = new RegExp(LEAD + String.raw`You will now speak in ([A-Za-z][A-Za-z ']*?)\.\s*$`);
      const ENGLISH_RE = new RegExp(LEAD + String.raw`You go back to speaking plain English\b[^\n]*$`);
      const LEARNED_RE = new RegExp(LEAD + String.raw`You have learned ([A-Za-z][A-Za-z ']*?)\.\s*$`);
      // The message's own type decides when it has one. Only a message with
      // no type at all falls back to its markup, and then only to the game's
      // [SYSTEM] label as the very first thing in it.
      function isSystemLine(m) {
        if (m.type != null && m.type !== '') return m.type === 'system';
        const tpl = document.createElement('template');
        tpl.innerHTML = m.html || '';
        const label = tpl.content.querySelector('span.text-orange-9');
        if (!label || label.textContent.trim() !== '[SYSTEM]') return false;
        const before = document.createRange();
        before.setStart(tpl.content, 0);
        before.setEndBefore(label);
        return !before.toString().trim();
      }
      function onGameText(text) {
        let m;
        if (ENGLISH_RE.test(text)) update(d => { d.current = ENGLISH; });
        else if ((m = text.match(SPEAK_RE))) {
          const lang = canonical(m[1]);
          if (lang) update(d => { d.current = lang; if (lang !== ENGLISH && !d.known.includes(lang)) d.known.push(lang); });
        } else if ((m = text.match(LEARNED_RE))) {
          const lang = canonical(m[1]);
          if (lang && lang !== ENGLISH) update(d => { if (!d.known.includes(lang)) d.known.push(lang); });
        }
      }
      const seen = new WeakSet();
      function drain(list) {
        let i = list.length;
        while (i > 0 && !seen.has(list[i - 1].__v_raw || list[i - 1])) i--;
        for (; i < list.length; i++) {
          const m = list[i];
          seen.add(m.__v_raw || m);
          if (m.isHistory || !isSystemLine(m)) continue;
          if (typeof m.text === 'string') onGameText(m.text);
        }
      }
      let hooked = null;
      function syncHook() {
        if (hooked && hooked.inst.isUnmounted) { hooked.stops.forEach(s => s()); hooked = null; }
        if (hooked) return;
        const inst = c.findPlayInstance();
        if (!inst) return;
        const p = inst.proxy;
        const stops = ['messages', 'activityMessages'].map(k => {
          drain(p[k]);
          return p.$watch(() => { const a = p[k]; return a.length ? a[a.length - 1] : null; }, () => drain(p[k]), { flush: 'sync' });
        });
        hooked = { inst, stops };
        refreshBadge();
      }

      function addLinePrefix(lang) {
        const input = c.findCommandInput();
        if (!input) return;
        const tag = `[${cmdName(lang)}]`;
        let v = input.value;
        if (!v.trim()) v = `/say ${tag} `;
        else if (/^\//.test(v)) v = v.replace(/^(\/\S+)\s*(\[[^\]]*\]\s*)?/, `$1 ${tag} `);
        else v = v.replace(/^\s*(\[[^\]]*\]\s*)?/, `${tag} `);
        c.setNativeValue(input, v);
        input.focus();
        try { input.setSelectionRange(v.length, v.length); } catch (e) { /* ignore */ }
      }

      c.addStyle(`
        #pbn-sp-quick .pbn-sp-badge { margin-left: 3px; font: 700 11px/1 Georgia, 'Times New Roman', serif; letter-spacing: .5px; color: #e0b84a; }
        #pbn-sp-quick.pbn-sp-quick--foreign { color: #e0b84a !important; }
        .pbn-sp-row { display: flex; align-items: stretch; }
        .pbn-sp-row .pbn-tk-menu__item { flex: 1; }
        .pbn-sp-once {
          flex: 0 0 auto; padding: 0 14px; border: 0; border-left: 1px solid #5a121266; background: none; cursor: pointer;
          font: inherit; font-size: .9rem; color: #9a8a7a;
        }
        .pbn-sp-once:hover { color: #e0b84a; background: #5a121233; }
        .pbn-sp-once:focus-visible { outline: 2px solid #e0b84a; outline-offset: -2px; }
        .pbn-sp-manage { max-height: min(60vh, 460px); overflow-y: auto; padding: 2px 0 4px; }
        .pbn-sp-done {
          margin: 6px 16px 8px; padding: 6px 14px; cursor: pointer; align-self: flex-end; background: #9e2b2b; color: #f3e6cf;
          border: 1px solid #9e2b2b; border-radius: 4px; font: inherit; font-size: .95rem;
        }
        .pbn-sp-done:hover { background: #b33434; }
      `);

      function renderMain(menu) {
        const name = charName();
        const d = charData(loadAll(), name);
        menu.textContent = '';
        menu.append(c.el('div', { className: 'pbn-tk-menu__head', textContent: `Speaking — ${name}` }));
        [ENGLISH, ...d.known].forEach(lang => {
          const isCur = d.current === lang;
          const item = c.el('button', {
            type: 'button', className: 'pbn-tk-menu__item' + (isCur ? ' pbn-tk-menu__item--current' : ''),
            title: lang === ENGLISH ? 'Go back to plain English' : `Speak ${lang} until you change it`,
          }, c.el('span', { className: 'pbn-tk-menu__check', textContent: isCur ? '✓' : '' }), lang);
          item.setAttribute('role', 'menuitem');
          // Current language changes on the game's confirmation, not here.
          item.addEventListener('click', () => { currentPop?.close(); c.sendCommand(`/speak ${cmdName(lang)}`); });
          const row = c.el('div', { className: 'pbn-sp-row' }, item);
          if (lang !== ENGLISH) {
            const once = c.el('button', { type: 'button', className: 'pbn-sp-once', textContent: '1×', title: `Next line only: add [${cmdName(lang)}] to the line you're typing` });
            once.setAttribute('aria-label', `${lang} for the next line only`);
            once.addEventListener('click', () => { currentPop?.close(); addLinePrefix(lang); });
            row.append(once);
          }
          menu.append(row);
        });
        if (!d.known.length) menu.append(c.el('div', { className: 'pbn-tk-menu__note', textContent: `No languages saved for ${name} yet. Add the ones you've claimed with /speak learn below.` }));
        const manage = c.el('button', { type: 'button', className: 'pbn-tk-menu__item' }, c.el('span', { className: 'pbn-tk-menu__check' }), 'Manage languages…');
        manage.addEventListener('click', () => { renderManage(menu); currentPop?.place(); });
        menu.append(c.el('div', { className: 'pbn-tk-menu__sep' }), manage);
      }
      function renderManage(menu) {
        const name = charName();
        const d = charData(loadAll(), name);
        menu.textContent = '';
        menu.append(
          c.el('div', { className: 'pbn-tk-menu__head', textContent: `Languages — ${name}` }),
          c.el('div', { className: 'pbn-tk-menu__note', textContent: `Tick the languages ${name} has claimed with /speak learn. The game can't list them, so this list is kept here.` }));
        const list = c.el('div', { className: 'pbn-sp-manage' });
        CATALOG.forEach(([lang]) => {
          const box = c.el('input', { type: 'checkbox', checked: d.known.includes(lang) });
          box.addEventListener('change', () => update(x => {
            if (box.checked) { if (!x.known.includes(lang)) x.known.push(lang); }
            else { x.known = x.known.filter(k => k !== lang); if (x.current === lang) x.current = ENGLISH; }
          }));
          list.append(c.el('label', { className: 'pbn-tk-menu__check' }, box, lang));
        });
        const done = c.el('button', { type: 'button', className: 'pbn-sp-done', textContent: 'Done' });
        done.addEventListener('click', () => { renderMain(menu); currentPop?.place(); menu.querySelector('.pbn-tk-menu__item')?.focus(); });
        menu.append(list, done);
        list.querySelector('input')?.focus();
      }

      function refreshBadge() {
        const btn = document.getElementById('pbn-sp-quick');
        if (!btn) return;
        const cur = charData(loadAll(), charName()).current;
        const foreign = cur !== ENGLISH;
        btn.classList.toggle('pbn-sp-quick--foreign', foreign);
        const badge = btn.querySelector('.pbn-sp-badge');
        const text = foreign ? cur.slice(0, 3).toUpperCase() : '';
        if (badge && badge.textContent !== text) badge.textContent = text;
        const title = `Language: speaking ${cur}`;
        if (btn.title !== title) btn.title = title;
      }

      function ensureQuickButton() {
        if (document.getElementById('pbn-sp-quick')) return;
        const btn = makeIconButton('pbn-sp-quick', 'translate', 'Language');
        if (!btn) return;
        btn.querySelector('.q-btn__content').append(c.el('span', { className: 'pbn-sp-badge' }));
        // Leftmost of the toolkit's icons.
        const presets = document.getElementById('pbn-dp-quick');
        if (presets) presets.before(btn);
        btn.addEventListener('click', () => {
          const pop = c.togglePopover(btn, () => {
            const menu = c.el('div', { className: 'pbn-tk-menu' });
            menu.setAttribute('role', 'menu');
            renderMain(menu);
            return menu;
          }, { above: true });
          pop?.menu.querySelector('.pbn-tk-menu__item')?.focus();
        });
        refreshBadge();
      }

      // The badge follows the active character (it can change without the
      // play page reloading) and changes made in another tab.
      const onStorage = e => { if (e.key === KEY) refreshBadge(); };
      let tick = null;
      c.onRoute(c.isPlay, () => {
        const run = () => { ensureQuickButton(); syncHook(); refreshBadge(); };
        run();
        tick = setInterval(run, 1000);
        window.addEventListener('storage', onStorage);
      }, () => {
        clearInterval(tick);
        window.removeEventListener('storage', onStorage);
        if (hooked) { hooked.stops.forEach(s => s()); hooked = null; }
      });
    },
  });

  // ==========================================================================
  // MODULE: Personal Names
  // ==========================================================================

  // Set while Personal Names runs; Chat Log asks it whether (and how) to put
  // your names into a saved log.
  let namesApi = null;

  defineModule({
    id: 'names',
    name: 'Personal Names, Notes & Dossiers',
    description: "Click a name or short desc in the chat for that person's dossier: what you call them, your notes and their last /look. Kept per character; names match exactly.",
    note: "Names you gave get a dotted gold underline and a ✦; people you only took notes on get a grey one. People & notes, in the toolkit's part of the Settings tab, lists them all.",
    settings: [
      { key: 'cards', label: 'Clicking a name opens their dossier (right-click for Look, Whisper, Follow, Colour…)', type: 'toggle', default: true },
      { key: 'autoOpen', label: 'Open the dossier when you /look at someone', type: 'toggle', default: true },
      { key: 'fold', label: 'Fold a /look in the chat down to one line', type: 'toggle', default: true },
      { key: 'pics', label: 'Offer pictures linked in a look (loaded when you click, or always for sites you allow)', type: 'toggle', default: true },
      { key: 'picHeight', label: 'Tallest a picture gets (px)', type: 'number', default: 400, min: 100, max: 1500 },
      { key: 'log', label: 'Save Log writes', type: 'select', default: 'game',
        options: [['game', "the names the game shows"], ['mine', 'the names I gave']] },
    ],
    actions: [{ label: 'People & notes…', run: () => namesApi?.openList() }],
    start(c) {
      // { [character]: { [personId]: { looks: [game text…], name, was[], off, notes? } } }
      // A person can have several looks (short descs, or their real name once
      // the game shows it); the name and notes belong to the person.
      const KEY = 'pbn-names';
      const VIEW_KEY = 'pbn-names-view'; // 'mine' | 'game'
      const MAX_WAS = 5;
      const CHAT = '.chat-container';
      const ROW = '[role="article"]';
      const NM = 'pbn-nm';
      const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
      // Asterisks around a short desc (*A tall figure*) are decoration: the
      // game shows them in some places and turns them into italics in others.
      const keyOf = s => norm(s).replace(/^\*+|\*+$/g, '').trim().toLowerCase();
      const loadAll = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } };
      const loadView = () => (localStorage.getItem(VIEW_KEY) === 'game' ? 'game' : 'mine');
      const newId = () => 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      // 1.1/1.2 stored one entry per game text, keyed by it; each becomes a
      // person with a single look.
      function migrate(b) {
        for (const [id, e] of Object.entries(b)) {
          if (!e || Array.isArray(e.looks)) continue;
          b[id] = { looks: [norm(e.orig || id)], name: e.name || '', was: e.was || [], off: !!e.off, ...(e.notes ? { notes: e.notes } : {}) };
        }
        return b;
      }
      const findId = (b, orig) => Object.keys(b).find(id => b[id].looks.some(l => keyOf(l) === keyOf(orig)));
      const uniqLooks = looks => looks.filter((l, i, a) => a.findIndex(x => keyOf(x) === keyOf(l)) === i);

      let book = {}, index = new Map(), bookChar = null, view = loadView();
      function reindex() {
        index = new Map();
        for (const [id, person] of Object.entries(book)) for (const l of person.looks) index.set(keyOf(l), id);
      }
      const personOf = orig => book[index.get(keyOf(orig))] || null;
      // "/look me" shows as "You look at yourself.": that dossier is your own.
      const isSelf = orig => /^yourself.?$/.test(keyOf(orig));
      function loadBook() { bookChar = c.getCharName() || 'default'; book = migrate(loadAll()[bookChar] || {}); reindex(); }
      function write(all, b) {
        // A person is kept if they have a name, notes, or more than one look.
        for (const [id, person] of Object.entries(b)) if (!person.looks.length || (!person.name && !person.notes && person.looks.length < 2)) delete b[id];
        if (Object.keys(b).length) all[bookChar] = b; else delete all[bookChar];
        // Storage can refuse (full, blocked): then nothing changes here
        // either, and the caller is told so it can keep the user's text.
        try { localStorage.setItem(KEY, JSON.stringify(all)); } catch (e) { LOG('names: could not save', e); return false; }
        book = b;
        reindex();
        linesCache = null;
        return true;
      }
      function update(fn) {
        const all = loadAll();
        const b = migrate(all[bookChar] || {});
        fn(b);
        const ok = write(all, b);
        refreshAll();
        if (!ok) alert("PbN Toolkit: that change couldn't be saved — the browser refused to store it (storage full or blocked).");
        return ok;
      }
      const pastNames = (names, except) => names.filter(w => w && w !== except).filter((w, i, a) => a.indexOf(w) === i).slice(0, MAX_WAS);
      // Clearing the name keeps the person if there are notes on them.
      function setName(orig, name) {
        name = norm(name);
        update(b => {
          const id = findId(b, orig), person = id && b[id];
          if (!person) { if (name) b[newId()] = { looks: [norm(orig)], name, was: [], off: false }; return; }
          if (person.name === name) { person.off = false; return; }
          person.was = pastNames([person.name, ...(person.was || [])], name);
          person.name = name;
          person.off = false;
        });
      }
      // Called on every keystroke; the chat is only re-rendered when someone
      // gains or loses notes (that changes their marker).
      // Returns false if storage refused the write.
      function saveNotes(orig, text) {
        const all = loadAll();
        const b = migrate(all[bookChar] || {});
        let id = findId(b, orig);
        const had = !!(id && b[id].notes);
        if (text.trim()) {
          if (!id) b[id = newId()] = { looks: [norm(orig)], name: '', was: [], off: false };
          b[id].notes = text;
        } else if (id) delete b[id].notes;
        if (!write(all, b)) return false;
        if (had !== !!text.trim()) refreshAll();
        return true;
      }
      // Notes the browser refused to store, kept for this page session so
      // closing the menu or dossier doesn't lose them: { [look key]: { char, text } }.
      const unsavedNotes = new Map();
      // "Same person as…": this look joins the target. If it already belonged
      // to someone, the two are merged: notes appended, names kept in "was".
      function mergeInto(b, orig, targetId) {
        const target = b[targetId];
        const srcId = findId(b, orig);
        if (!target || srcId === targetId) return;
        if (!srcId) { target.looks.push(norm(orig)); return; }
        const src = b[srcId];
        target.looks = uniqLooks([...target.looks, ...src.looks]);
        if (src.notes) target.notes = target.notes ? target.notes + '\n\n---\n\n' + src.notes : src.notes;
        if (!target.name && src.name) target.name = src.name;
        target.was = pastNames([...(target.was || []), src.name, ...(src.was || [])], target.name);
        delete b[srcId];
      }
      function linkTo(orig, targetId) { update(b => mergeInto(b, orig, targetId)); }
      // Same, when the other look may not belong to anyone yet.
      function linkPair(orig, other) {
        update(b => {
          let id = findId(b, other);
          if (!id) b[id = newId()] = { looks: [norm(other)], name: '', was: [], off: false };
          mergeInto(b, orig, id);
        });
      }
      // "Not them": this look leaves its person and is a stranger again.
      function detach(orig) {
        update(b => {
          const person = b[findId(b, orig)];
          if (person && person.looks.length > 1) person.looks = person.looks.filter(l => keyOf(l) !== keyOf(orig));
        });
      }
      function toggleView() {
        view = view === 'mine' ? 'game' : 'mine';
        localStorage.setItem(VIEW_KEY, view);
        refreshAll();
      }

      // Small, safe Markdown for notes: everything is escaped first, then
      // headings, lists, quotes, rules, **bold**, *italic*, ~~strike~~,
      // `code` and [links](https://…) are turned into tags.
      function markdown(src) {
        const esc = s => s.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
        const inline = s => esc(s)
          .replace(/`([^`]+)`/g, '<code>$1</code>')
          .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
          .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1<em>$2</em>')
          .replace(/(^|[\s(])_(?!\s)(.+?)_(?=[\s.,;:!?)]|$)/g, '$1<em>$2</em>')
          .replace(/~~(.+?)~~/g, '<del>$1</del>')
          .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
        const out = [];
        let para = [], list = null;
        const flushPara = () => { if (para.length) out.push(`<p>${para.join('<br>')}</p>`); para = []; };
        const flushList = () => { if (list) out.push(`<${list.tag}>${list.items.map(i => `<li>${i}</li>`).join('')}</${list.tag}>`); list = null; };
        for (const line of String(src).split(/\r?\n/)) {
          let m;
          if (!line.trim()) { flushPara(); flushList(); }
          else if ((m = line.match(/^\s*(#{1,3})\s+(.*)$/))) { flushPara(); flushList(); out.push(`<h${m[1].length + 3}>${inline(m[2])}</h${m[1].length + 3}>`); }
          else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) { flushPara(); flushList(); out.push('<hr>'); }
          else if ((m = line.match(/^\s*([-*+]|\d+[.)])\s+(.*)$/))) {
            const tag = /\d/.test(m[1]) ? 'ol' : 'ul';
            flushPara();
            if (list && list.tag !== tag) flushList();
            (list || (list = { tag, items: [] })).items.push(inline(m[2]));
          } else if ((m = line.match(/^\s*>\s?(.*)$/))) { flushPara(); flushList(); out.push(`<blockquote>${inline(m[1])}</blockquote>`); }
          else { flushList(); para.push(inline(line)); }
        }
        flushPara(); flushList();
        return out.join('');
      }
      function toggleView() {
        view = view === 'mine' ? 'game' : 'mine';
        localStorage.setItem(VIEW_KEY, view);
        refreshAll();
      }

      // ---- Finding names. Only places the game puts a name are touched, never
      // what people say. Each one is wrapped in <span class="pbn-nm"
      // data-pbn-nm-orig="game text">, which is then shown as the game text or
      // your name. Short descs can carry colour spans (a <span>tall figure</span>
      // in a long coat…), so a name is a run of nodes, read as one whitespace-collapsed
      // string with a position map back into the DOM.
      const OBJ = '￼'; // stands in for an already-wrapped name
      function mapText(nodes) {
        let text = '';
        const pos = [];
        const add = (ch, at) => {
          if (ch === ' ' && (!text || text.endsWith(' '))) return;
          text += ch;
          pos.push(at);
        };
        const walk = n => {
          if (n.nodeType === 3) {
            // A word the Chat Log filter has masked reads as the real word, so
            // a name is always known by the game's text (masks keep the length).
            const real = n.parentNode?.classList?.contains('pbn-cf') ? n.parentNode.dataset.pbnCf : null;
            const t = real != null && real.length === n.nodeValue.length ? real : n.nodeValue;
            for (let i = 0; i < t.length; i++) add(/\s/.test(t[i]) ? ' ' : t[i], [n, i]);
          } else if (n.nodeType === 1) {
            if (n.classList.contains(NM)) add(OBJ, null);
            else if (n.getAttribute('role') !== 'img') n.childNodes.forEach(walk); // 🥀 new-player marker etc.
          }
        };
        nodes.forEach(walk);
        return { text, pos, root: nodes[0]?.parentNode };
      }
      const runUntil = (first, stop) => {
        const nodes = [];
        // stop: a regex for the tag names that end the run, or a function given the element
        const ends = typeof stop === 'function' ? stop : el => stop.test(el.tagName);
        for (let n = first; n && !(n.nodeType === 1 && ends(n)); n = n.nextSibling) nodes.push(n);
        return nodes;
      };
      // Wraps text[s, e) of a mapped run. Several wraps in one run must go
      // last-to-first so earlier positions stay valid.
      function wrapAt(map, s, e) {
        while (s < e && map.text[s] === ' ') s++;
        while (e > s && map.text[e - 1] === ' ') e--;
        const orig = map.text.slice(s, e);
        if (!orig || orig.includes(OBJ)) return;
        const [sn, so] = map.pos[s], [en, eo] = map.pos[e - 1];
        const doc = sn.ownerDocument;
        const r = doc.createRange();
        // A name starting/ending at the edge of a colour span takes the whole
        // span, so splitting doesn't leave an empty copy of it behind.
        const root = map.root;
        let a = sn, b = en;
        if (so === 0) { while (a.parentNode !== root && a === a.parentNode.firstChild) a = a.parentNode; r.setStartBefore(a); }
        else r.setStart(sn, so);
        if (eo + 1 === en.nodeValue.length) { while (b.parentNode !== root && b === b.parentNode.lastChild) b = b.parentNode; r.setEndAfter(b); }
        else r.setEnd(en, eo + 1);
        const span = doc.createElement('span');
        span.className = NM;
        span.dataset.pbnNmOrig = orig;
        span.append(r.extractContents());
        // keeps the game's colours for switching back (unmasked: the filter is re-applied on display)
        if ([...span.children].some(ch => !ch.classList.contains('pbn-cf'))) span.dataset.pbnNmHtml = plainHtml(span);
        r.insertNode(span);
      }
      const NAME_END = /[\s,.!?;:'’*]/;
      function savedKeyAt(low, at, keys) {
        return keys.find(k => low.startsWith(k, at) && (low.length === at + k.length || NAME_END.test(low[at + k.length])));
      }
      // The same, also past a leading "*" (keys are kept without the asterisks): [start, end] or null.
      function savedNameAt(low, keys) {
        for (const at of low[0] === '*' ? [0, 1] : [0]) { const k = savedKeyAt(low, at, keys); if (k) return [at, at + k.length]; }
        return null;
      }
      // Names seen this session where the game marks them for certain (speakers,
      // "You see:", "You look at"). [SYSTEM] lines don't show where a name
      // ends, so only these, saved people and people with a saved look match there.
      const seenNames = new Map(); // look key -> text as shown
      let rescanQueued = false;
      function knownKeys() {
        const looks = Object.keys(looksFor());
        return [...new Set([...index.keys(), ...seenNames.keys(), ...looks])].sort((a, b) => b.length - a.length);
      }
      function process(root) {
        // Speakers: <span class="chat-name-…">Name</span>, "Name Rolls..." on roll
        // cards. Your own private rolls say "You Roll...": no name there.
        root.querySelectorAll('[class*="chat-name"]').forEach(n => {
          const map = mapText(Array.from(n.childNodes));
          if (/^You Roll\.\.\. ?$/i.test(map.text)) return;
          const roll = map.text.match(/^(.*?) ?Rolls\.\.\. ?$/);
          wrapAt(map, 0, roll ? roll[1].length : map.text.length);
        });
        // look output: "• Name <em>(breathing)</em>", "You look at Name <em>…" / "<br>".
        root.querySelectorAll('p.look-output').forEach(p => {
          for (const node of Array.from(p.childNodes)) {
            if (node.nodeType !== 3) continue;
            const lead = node.nodeValue.match(/^\s*(•|You look at)\s/);
            if (!lead) continue;
            // The name ends at the bracketed italics ("(breathing)", "(a tall
            // figure…)"), not at italics inside it: a short desc written
            // "A *tall* figure" comes as "A <em>tall</em> figure".
            const map = mapText(runUntil(node, el => /^(BR|DIV|STRONG)$/.test(el.tagName) || (el.tagName === 'EM' && /^\s*\(/.test(el.textContent))));
            const from = map.text.indexOf(lead[1]) + lead[1].length;
            // An em dash always ends the name: "• Jane Doe — <em>There is a
            // restlessness…</em>" puts a state line after it, not in brackets.
            const dash = map.text.indexOf('—', from);
            const end = dash >= 0 ? dash : map.text.length;
            if (map.text.slice(from, end).trim()) { wrapAt(map, from, end); continue; }
            // A short desc written as *…* comes as italics: "You look at <em>A tall
            // figure</em>". The "(short desc)" and "(breathing)" brackets are italics too.
            const em = node.nextSibling;
            if (em?.nodeName === 'EM' && !/^\s*\(/.test(em.textContent) && em.textContent.trim()) {
              const m2 = mapText([em]);
              wrapAt(m2, 0, m2.text.length);
            }
          }
        });
        // Remember them. A new name can match [SYSTEM] lines already on screen,
        // so those get another pass.
        const before = seenNames.size;
        root.querySelectorAll('[class*="chat-name"] .' + NM + ', p.look-output > .' + NM).forEach(sp => { if (!isSelf(sp.dataset.pbnNmOrig)) seenNames.set(keyOf(sp.dataset.pbnNmOrig), sp.dataset.pbnNmOrig); });
        if (seenNames.size > before && root.isConnected && !rescanQueued) {
          rescanQueued = true;
          setTimeout(() => { rescanQueued = false; const cont = document.querySelector(CHAT); if (cont) processRow(cont); }, 0);
        }
        const keys = knownKeys();
        if (!keys.length && !shot) return;
        const known = new Set(keys);
        // [SYSTEM] lines: "X arrives…", "X looks around.", "X looks at Y.", "X whispers to Y."
        root.querySelectorAll('p > span.text-orange-9:first-child').forEach(label => {
          if (label.textContent.trim() !== '[SYSTEM]') return;
          const map = mapText(runUntil(label.nextSibling, /^(BR|DIV)$/));
          const low = map.text.toLowerCase();
          const spans = [];
          const k = savedNameAt(low, keys);
          if (k) spans.push(k);
          // Screenshot mode also takes the usual verbs as the end of a name
          // nobody has seen yet, since a missed one would show in the picture.
          else if (shot) { const m = low.match(SHOT_SUBJECT); if (m) spans.push([0, m[1].length]); }
          const at = low.match(/ (?:looks at|whispers to) (.+?)\.$/);
          if (at && (known.has(keyOf(at[1])) || (shot && !/^(you|yourself|someone|nobody)$/.test(at[1])))) { const e = at.index + at[0].length - 1; spans.push([e - at[1].length, e]); }
          // Anyone known, anywhere else in the line ("X hands something to Y.",
          // "X gives Y a nod."): whole names only, longest first. Short names
          // ("Ed") only in screenshot mode, where a missed one would show.
          const free = (s, e) => spans.every(([a, b]) => e <= a || s >= b);
          for (const key of keys) {
            if (!shot && key.length < 4) continue;
            for (let from = 0, i; (i = low.indexOf(key, from)) >= 0; from = i + 1) {
              const e = i + key.length;
              if ((i === 0 || /[\s(,"'“‘*]/.test(low[i - 1])) && (e === low.length || NAME_END.test(low[e])) && free(i, e)) spans.push([i, e]);
            }
          }
          spans.sort((a, b) => b[0] - a[0]).forEach(([s, e]) => wrapAt(map, s, e));
        });
        // <em>Among them, Name.</em> when peering into a room.
        root.querySelectorAll('p.look-output > em').forEach(em => {
          const map = mapText(Array.from(em.childNodes));
          const m = map.text.match(/^(Among them, )(.+?)\.?$/);
          if (m && (known.has(keyOf(m[2])) || shot)) wrapAt(map, m[1].length, m[1].length + m[2].length);
        });
      }
      // A name span's content with any word-filter masks undone, so it can be
      // compared with what it should show without fighting the filter.
      function plainHtml(span) {
        if (!span.querySelector('.pbn-cf')) return span.innerHTML;
        const x = span.cloneNode(true);
        censorApi?.unwrap(x);
        return x.innerHTML;
      }
      function plainText(span) {
        if (!span.querySelector('.pbn-cf')) return span.textContent;
        const x = span.cloneNode(true);
        censorApi?.unwrap(x);
        return x.textContent;
      }
      function render(span, forLog = false) {
        const orig = span.dataset.pbnNmOrig;
        if (shot && !forLog) {
          const a = anonFor(orig);
          if (span.textContent !== a.label || span.children.length) span.textContent = a.label;
          span.style.setProperty('--pbn-anon', a.color);
          span.classList.add(`${NM}--anon`);
          span.classList.remove(`${NM}--mine`, `${NM}--noted`);
          span.title = '';
          return;
        }
        if (span.classList.contains(`${NM}--anon`)) { span.classList.remove(`${NM}--anon`); span.style.removeProperty('--pbn-anon'); }
        const e = personOf(orig);
        const mine = !!e?.name && (forLog || (view === 'mine' && !e.off));
        const html = span.dataset.pbnNmHtml;
        let changed = false;
        if (mine || !html) {
          const text = mine ? e.name : orig;
          if (plainText(span) !== text || [...span.children].some(ch => !ch.classList.contains('pbn-cf'))) { span.textContent = text; changed = true; }
        } else if (plainHtml(span) !== html) { span.innerHTML = html; changed = true; }
        if (forLog) return;
        // What was just written is the unfiltered text: mask it again here,
        // since the filter only watches for new rows.
        if (changed) censorApi?.apply(span);
        const notes = !!e?.notes;
        span.classList.toggle(`${NM}--mine`, mine);
        span.classList.toggle(`${NM}--noted`, notes && !mine && view === 'mine');
        span.title = (mine ? `Your name for them. The game shows: ${orig}`
          : e?.name ? `You call them ${e.name} (showing the game's text)`
          : notes ? 'You have notes on them' : 'Click to name them or take notes')
          + (notes ? ' · click to read your notes' : '');
      }

      // ---- Screenshot mode: everyone in the chat becomes a colour ("Blue",
      // "Red"…; the same person, under any of their names, always the same
      // colour), room tags become "[Location censored]", and the room panel,
      // journal title, dossiers and reminder banners are hidden.
      const ANON_COLORS = [['Red', '#ff6b6b'], ['Blue', '#5aa9ff'], ['Yellow', '#ffd84a'], ['Green', '#5fd38a'], ['Purple', '#b98cff'], ['Orange', '#ff9f43'],
        ['Pink', '#ff7ac8'], ['Teal', '#3fd6c6'], ['White', '#f2f2f2'], ['Brown', '#c8946a'], ['Lime', '#b6e35a'], ['Grey', '#a0a0a0']];
      let shot = false;
      const anonOf = new Map(); // person -> { label, color }, in order of first appearance
      function anonFor(orig) {
        const id = isMe(orig) ? 'me' : index.get(keyOf(orig)) || 'look:' + keyOf(orig);
        if (!anonOf.has(id)) {
          const n = anonOf.size, [label, color] = ANON_COLORS[n % ANON_COLORS.length];
          anonOf.set(id, { label: n < ANON_COLORS.length ? label : label + ' ' + (Math.floor(n / ANON_COLORS.length) + 1), color });
        }
        return anonOf.get(id);
      }
      // Not "Your mask is…", "The sanctity of Elysium leaves…", "It is…": those aren't people.
      const SHOT_SUBJECT = /^(?!(?:you|your|yours|yourself|someone|something|nobody|the|it|its|this|that|there)\b)(.+?) (?:arrives|leaves|departs|enters|exits|heads|walks|runs|climbs|steps|slips|emerges|appears|disappears|vanishes|fades|wanders|moves|goes|comes|looks|whispers|stands|sits|lies|falls|rises|wakes|has entered|is)\b/;
      const ROOM_TAG = 'span.text-amber-6';
      // Names anywhere in the chat text (people saying them, too), each
      // replaced with that person's colour: the full name and each part of
      // it, as whole capitalised words ("York" in a name doesn't hit "york").
      // Yours (character, journal, and a borrowed face: "To others, you are
      // still Jane Doe.") and those of the people who are there (see
      // nameMatcher). Someone who isn't there stays readable when mentioned.
      // Short descs aren't matched inside text.
      const myAliases = new Set();
      // Your own names as the game tracks them: your real name, the alias you
      // introduce yourself with, and a Mask of a Thousand Faces persona. The
      // game sends them as "mention-identities" (on connecting, and whenever a
      // mask goes on or off); its character data has the first two as well.
      // Only listened to, never sent.
      const ownIds = { realName: null, activeAlias: null, personaName: null };
      let idSocket = null;
      const onIdentities = d => {
        if (!d || typeof d !== 'object') return;
        for (const k of Object.keys(ownIds)) if (k in d) ownIds[k] = typeof d[k] === 'string' && d[k].trim() ? d[k].trim() : null;
        if (shot) { const cont = document.querySelector(CHAT); if (cont) hideRooms(cont); refreshAll(); }
      };
      function syncIdentities() {
        const inst = c.findPlayInstance();
        if (!inst) return;
        const ch = inst.proxy?.character;
        if (ch && typeof ch === 'object') {
          if (!ownIds.realName && typeof ch.name === 'string') ownIds.realName = ch.name;
          if (ownIds.activeAlias === null && typeof ch.active_alias === 'string' && ch.active_alias.trim()) ownIds.activeAlias = ch.active_alias.trim();
        }
        const sock = c.findSocket(inst);
        if (sock && sock !== idSocket) {
          idSocket?.off('mention-identities', onIdentities);
          idSocket = sock;
          sock.on('mention-identities', onIdentities);
        }
      }
      const ownNames = () => [ownIds.realName, ownIds.activeAlias, ownIds.personaName].filter(Boolean);
      const ALIAS_RE = /\bTo others, you are (?:still |now )?(.+?)\.\s*$/;
      function scanAliases(root) {
        let found = false;
        root.querySelectorAll('p > span.text-orange-9:first-child').forEach(label => {
          if (label.textContent.trim() !== '[SYSTEM]') return;
          const m = label.parentElement.textContent.match(ALIAS_RE);
          const name = m && m[1].trim();
          if (name && !myAliases.has(name)) { myAliases.add(name); found = true; }
        });
        return found;
      }
      // Titles and particles aren't matched on their own.
      const NOT_A_NAME = new Set(['the', 'and', 'von', 'van', 'der', 'den', 'del', 'della', 'des', 'mac', 'sir', 'lord', 'lady', 'dame',
        'miss', 'mister', 'mrs', 'father', 'mother', 'sister', 'brother', 'doctor', 'saint', 'uncle', 'aunt',
        'you', 'your', 'yours', 'him', 'her', 'his', 'she', 'they', 'them', 'new', 'old', 'young', 'little', 'big']);
      const looksLikeName = t => !/,/.test(t) && !isSelf(t) && t.split(/\s+/).length <= 4 && t.split(/\s+/).every(w => /^\p{Lu}/u.test(w));
      function nameMatcher() {
        const who = new Map(); // name or part, as written -> whose; a colour is only given out once it shows up
        const addName = (n, a) => {
          if (NOT_A_NAME.has(n.toLowerCase())) return;
          // Parts: each word ("Yoon-Ah") and each piece of a hyphenated one ("Yoon").
          const words = [...n.split(/\s+/), ...n.split(/[\s-]+/)];
          for (const part of [n, ...words.filter(w => w.length >= 3 && /^\p{Lu}/u.test(w) && !NOT_A_NAME.has(w.toLowerCase()))]) {
            if (!who.has(part)) who.set(part, a);
          }
        };
        // Yours first, so a shared first name stays yours. The journal can
        // show another name than the game's character data (a borrowed face).
        const me = bookChar;
        const journal = document.querySelector('.journal-title')?.textContent.trim().match(/^(.+?)['’]s Journal$/)?.[1];
        for (const n of [bookChar !== 'default' ? bookChar : null, journal, ...ownNames(), ...myAliases]) if (n) addName(n, me);
        // Only people who are there: in the room now, or speaking in the chat
        // on screen (someone who has left still has their lines in the
        // picture). Plus the other names you know a present person by.
        const present = [...[...hereNow.values()].map(p => p.name),
          ...[...document.querySelectorAll(`${CHAT} [class*="chat-name"] .${NM}`)].map(sp => sp.dataset.pbnNmOrig)];
        const others = new Set();
        for (const n of present) { if (!n) continue; others.add(n); (personOf(n)?.looks || []).forEach(l => others.add(l)); }
        for (const n of others) if (looksLikeName(n) && !isMe(n)) addName(n, n);
        if (!who.size) return null;
        const esc = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const parts = [...who.keys()].sort((a, b) => b.length - a.length).map(esc);
        return { re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${parts.join('|')})(?![\\p{L}\\p{N}])`, 'gu'), who };
      }
      function hideRooms(root) {
        // "[LOCATION] You are in Some Place": everything after the label goes.
        root.querySelectorAll('p > span:first-child').forEach(label => {
          if (label.textContent.trim() !== '[LOCATION]' || label.nextSibling?.classList?.contains('pbn-shot-loc')) return;
          const nodes = [];
          for (let n = label.nextSibling; n && !(n.nodeType === 1 && /^(BR|DIV)$/.test(n.tagName)); n = n.nextSibling) nodes.push(n);
          if (!nodes.length) return;
          const hold = c.el('span', { hidden: true });
          hold.append(...nodes);
          label.after(c.el('span', { className: 'pbn-shot-loc' }, ' Location censored', hold));
        });
        root.querySelectorAll(ROOM_TAG).forEach(t => {
          if (t.dataset.pbnShotRoom !== undefined || !/^\s*\[.*\]\s*$/.test(t.textContent) || t.textContent.trim() === '[LOCATION]') return;
          t.dataset.pbnShotRoom = t.textContent;
          t.textContent = '[Location censored]';
        });
        const matcher = nameMatcher();
        if (!matcher) return;
        const { re, who } = matcher;
        if (!re.test(root.textContent)) return;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const hits = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (n.parentElement?.closest(`.${NM}, .pbn-shot-me, .pbn-shot-loc, .pbn-dos-stub, textarea, input`)) continue;
          re.lastIndex = 0;
          if (re.test(n.nodeValue)) hits.push(n);
        }
        for (const n of hits) {
          const t = n.nodeValue, frag = document.createDocumentFragment();
          let last = 0;
          re.lastIndex = 0;
          for (const m of t.matchAll(re)) {
            const a = anonFor(who.get(m[0]));
            const sp = c.el('span', { className: `pbn-shot-me ${NM}--anon`, textContent: a.label });
            sp.dataset.pbnShotMe = m[0];
            sp.style.setProperty('--pbn-anon', a.color);
            frag.append(t.slice(last, m.index), sp);
            last = m.index + m[0].length;
          }
          frag.append(t.slice(last));
          n.replaceWith(frag);
        }
      }
      function showRooms() {
        document.querySelectorAll('[data-pbn-shot-room]').forEach(t => { t.textContent = t.dataset.pbnShotRoom; delete t.dataset.pbnShotRoom; });
        document.querySelectorAll('.pbn-shot-loc').forEach(w => w.replaceWith(...w.lastChild.childNodes));
        document.querySelectorAll('.pbn-shot-me').forEach(sp => sp.replaceWith(sp.dataset.pbnShotMe));
      }
      let shotToast = null;
      // The room panel (with the Settings tab) is blurred and can't be
      // clicked, so its "Location censored" label is the way out.
      let shotCover = null;
      function ensureCover() {
        if (!shot) { shotCover?.remove(); shotCover = null; return; }
        const col = document.querySelector('main.q-page > .col-md-4');
        if (shotCover?.isConnected && (col ? shotCover.parentElement === col : true)) return;
        shotCover?.remove();
        shotCover = c.el('button', { type: 'button', className: 'pbn-shot-cover' + (col ? '' : ' pbn-shot-cover--float'),
          textContent: col ? 'Location censored' : 'Exit screenshot mode', title: 'Click to turn screenshot mode off (Alt+Shift+S)' });
        shotCover.addEventListener('click', () => setShot(false));
        (col || document.body).append(shotCover);
      }
      function setShot(on) {
        shot = on;
        document.body.classList.toggle('pbn-shot', on);
        ensureCover();
        if (on) {
          anonOf.clear();
          currentPop?.close();
          const cont = document.querySelector(CHAT);
          if (cont) process(cont); // wrap names only screenshot mode finds, before colouring
          cont?.querySelectorAll('.' + NM).forEach(sp => anonFor(sp.dataset.pbnNmOrig)); // colours in reading order
          if (cont) { scanAliases(cont); hideRooms(cont); }
        } else showRooms();
        refreshAll();
        shotToast?.remove();
        shotToast = c.el('div', { className: 'pbn-shot-toast', textContent: on ? 'Screenshot mode on · click “Location censored” to leave' : 'Screenshot mode off' });
        document.body.append(shotToast);
        const t = shotToast;
        setTimeout(() => t.classList.add('pbn-shot-toast--gone'), 2200);
        setTimeout(() => t.remove(), 3000);
      }
      document.addEventListener('keydown', e => {
        if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyS' && c.isPlay()) { e.preventDefault(); setShot(!shot); }
      });
      c.addStyle(String.raw`
        .${NM}.${NM}--anon, .pbn-shot-me { color: var(--pbn-anon) !important; font-weight: bold; font-style: normal; text-decoration: none !important; }
        .${NM}.${NM}--anon::after { content: none !important; }
        body.pbn-shot #pbn-dossier, body.pbn-shot #pbn-rm-banners, body.pbn-shot .pbn-tk-menu { display: none !important; }
        body.pbn-shot .journal-title { visibility: hidden; }
        body.pbn-shot main.q-page > .col-md-4 { position: relative; }
        body.pbn-shot main.q-page > .col-md-4 > :not(.pbn-shot-cover) { filter: blur(16px); pointer-events: none; user-select: none; }
        .pbn-shot-cover {
          position: absolute; top: 40%; left: 50%; transform: translate(-50%, -50%); z-index: 5; cursor: pointer;
          padding: 10px 20px; background: #120a0ae6; color: #e8ddd0; border: 1px solid #5a1212; border-radius: 6px;
          font-family: Georgia, 'Times New Roman', serif; font-size: 1.3rem; letter-spacing: .5px; white-space: nowrap;
        }
        .pbn-shot-cover:hover, .pbn-shot-cover:focus-visible { border-color: #e0b84a; outline: none; }
        .pbn-shot-cover--float { position: fixed; top: auto; bottom: 16px; left: auto; right: 16px; transform: none; z-index: 9400; font-size: 1.05rem; }
        .pbn-shot-toast {
          position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%); z-index: 9500; padding: 9px 18px;
          background: #120a0af2; color: #e8ddd0; border: 1px solid #9a2020; border-radius: 999px; box-shadow: 0 4px 16px #000a;
          font-family: Georgia, 'Times New Roman', serif; font-size: 1.05rem; transition: opacity .7s; pointer-events: none;
        }
        .pbn-shot-toast--gone { opacity: 0; }
      `);

      // Typing indicator ("X is typing", "X and Y are typing"). Vue replaces
      // the whole text when it changes, so swapping it doesn't confuse Vue;
      // the game's version is kept to tell its updates apart from ours.
      function syncTyping() {
        const el = document.querySelector('.typing-indicator .typing-text');
        if (!el) return;
        const cur = el.textContent;
        if (el.dataset.pbnNmGame === undefined || cur !== el.dataset.pbnNmShown) el.dataset.pbnNmGame = cur;
        const game = el.dataset.pbnNmGame;
        const swap = who => { if (shot) return anonFor(who).label; const e = personOf(who); return e?.name && view === 'mine' && !e.off ? e.name : who; };
        let out = game;
        const m = game.match(/^(.+?) (is|are) typing(.*)$/);
        if (m) {
          let who = swap(m[1]);
          const and = m[1].lastIndexOf(' and ');
          if (who === m[1] && and > 0) who = `${swap(m[1].slice(0, and))} and ${swap(m[1].slice(and + 5))}`;
          out = `${who} ${m[2]} typing${m[3]}`;
        }
        el.dataset.pbnNmShown = out;
        if (cur !== out) el.textContent = out;
      }
      // The character can change without the play page unmounting. Checked at
      // every point that reads or writes per-character data, not only on the
      // one-second poll, so a line arriving right after a switch is filed
      // under the new character.
      function syncChar() {
        if ((c.getCharName() || 'default') === bookChar) return;
        closeDossier(); loadBook(); looksCache = null; linesCache = null;
        refreshAll();
      }
      // Per-character writes wait until the character is actually known.
      function bookCharReady() { syncChar(); return !!c.getCharName(); }
      function processRow(row, live = false) {
        process(row);
        row.querySelectorAll('.' + NM).forEach(s => render(s));
        if (shot) {
          const cont = scanAliases(row) && document.querySelector(CHAT);
          hideRooms(cont || row);
          ensureCover();
        }
        dossierScan(row, live);
      }

      // ---- Keeping the chat current. Observer callbacks run before paint, so
      // a new line never flashes the game text first.
      let observer = null, container = null;
      function refreshAll() {
        const cont = document.querySelector(CHAT);
        if (cont) processRow(cont);
        syncTyping();
        renderDossier(false);
      }
      let typingObserver = null, column = null;
      function syncColumn() {
        const col = document.querySelector(CHAT)?.parentElement;
        if (!col || col === column) return;
        if (typingObserver) typingObserver.disconnect();
        column = col;
        typingObserver = new MutationObserver(syncTyping);
        typingObserver.observe(col, { childList: true, subtree: true, characterData: true });
        syncTyping();
      }
      function syncContainer() {
        syncColumn();
        const cont = document.querySelector(CHAT);
        if (!cont || cont === container) return;
        if (observer) observer.disconnect();
        container = cont;
        processRow(cont);
        observer = new MutationObserver(ms => {
          syncChar();
          const rows = new Set();
          for (const m of ms) for (const n of m.addedNodes) {
            if (n.nodeType !== 1 || n.classList.contains('pbn-cf')) continue; // the word filter at work
            const row = n.closest(ROW);
            if (row) rows.add(row); else n.querySelectorAll(ROW).forEach(r => rows.add(r));
          }
          rows.forEach(r => processRow(r, true)); // re-runs on our own spans find nothing new, so this settles
        });
        observer.observe(cont, { childList: true, subtree: true });
      }

      c.addStyle(`
        .${NM} { cursor: pointer; border-radius: 2px; }
        .${NM}:hover { background: #e0b84a24; }
        .${NM}--mine { text-decoration: underline dotted #e0b84acc; text-decoration-thickness: 1px; text-underline-offset: 3px; }
        .${NM}--mine::after {
          content: '✦'; display: inline-block; margin-left: 2px; font-size: .7em; line-height: 0; vertical-align: super;
          color: #e0b84a; font-style: normal; font-weight: normal; text-decoration: none;
        }
        .pbn-nm-orig { padding: 0 16px 8px; color: #e8ddd0; font-size: 1rem; font-style: italic; line-height: 1.35; overflow-wrap: anywhere; }
        .pbn-nm-form { display: flex; gap: 6px; padding: 2px 16px 8px; }
        .pbn-nm-input {
          flex: 1; min-width: 0; padding: 6px 9px; background: #0d0707; color: #e8ddd0; border: 1px solid #5a1212; border-radius: 4px;
          font: inherit; font-size: 1rem;
        }
        .pbn-nm-input:focus { outline: none; border-color: #e0b84a; }
        .pbn-nm-save {
          flex: 0 0 auto; padding: 5px 14px; cursor: pointer; background: #9e2b2b; color: #f3e6cf; border: 1px solid #9e2b2b; border-radius: 4px;
          font: inherit; font-size: .95rem;
        }
        .pbn-nm-save:hover { background: #b33434; }
        .pbn-nm-list { max-height: min(55vh, 420px); overflow-y: auto; }
        .pbn-nm-list .pbn-tk-menu__item { flex-direction: column; align-items: flex-start; gap: 1px; }
        .pbn-nm-list__orig { color: #9a8a7a; font-size: .9rem; font-style: italic; }
        .pbn-nm-menu .pbn-nm-forget:hover:not(:disabled) { color: #e07062; }
        .${NM}--noted { text-decoration: underline dotted #9a8a7a; text-decoration-thickness: 1px; text-underline-offset: 3px; }
        .pbn-tk-menu.pbn-nm-menu { width: min(460px, 94vw); max-width: none; max-height: calc(100vh - 16px); overflow-y: auto; }
        .pbn-nm-notes {
          margin: 0 16px 8px; padding: 8px 12px; max-height: 38vh; overflow-y: auto; cursor: text;
          background: #0d0707; border: 1px solid #5a121266; border-radius: 4px;
          color: #e8ddd0; font-size: 1rem; line-height: 1.45; overflow-wrap: anywhere;
        }
        .pbn-nm-notes:hover { border-color: #5a1212; }
        .pbn-nm-notes--empty { color: #9a8a7a; font-style: italic; }
        .pbn-nm-notes > :first-child { margin-top: 0; }
        .pbn-nm-notes > :last-child { margin-bottom: 0; }
        .pbn-nm-notes p, .pbn-nm-notes ul, .pbn-nm-notes ol, .pbn-nm-notes blockquote { margin: 0 0 .6em; }
        .pbn-nm-notes ul, .pbn-nm-notes ol { padding-left: 1.4em; }
        .pbn-nm-notes h4, .pbn-nm-notes h5, .pbn-nm-notes h6 { margin: .2em 0 .4em; color: #f3e6cf; font-weight: bold; line-height: 1.3; }
        .pbn-nm-notes h4 { font-size: 1.2rem; } .pbn-nm-notes h5 { font-size: 1.08rem; } .pbn-nm-notes h6 { font-size: 1rem; }
        .pbn-nm-notes blockquote { padding-left: 10px; border-left: 3px solid #5a1212; color: #c4b49a; font-style: italic; }
        .pbn-nm-notes code { padding: 0 4px; background: #5a121240; border-radius: 3px; font-family: 'Courier New', monospace; font-size: .95em; }
        .pbn-nm-notes hr { border: 0; border-top: 1px solid #5a1212; margin: .6em 0; }
        .pbn-nm-notes a { color: #e0b84a; }
        .pbn-nm-notes strong { color: #f3e6cf; }
        .pbn-nm-notes-edit {
          display: block; width: calc(100% - 32px); box-sizing: border-box; margin: 0 16px 6px; min-height: 180px; resize: vertical; padding: 8px 10px;
          background: #0d0707; color: #e8ddd0; border: 1px solid #5a1212; border-radius: 4px;
          font: 1rem/1.45 Georgia, 'Times New Roman', serif;
        }
        .pbn-nm-notes-edit:focus { outline: none; border-color: #e0b84a; }
        .pbn-nm-notes-bar { display: flex; align-items: center; gap: 10px; padding: 0 16px 8px; }
        .pbn-nm-notes-hint { flex: 1; color: #9a8a7a; font-size: .9rem; font-style: italic; line-height: 1.35; }
        .pbn-nm-filter { display: block; width: calc(100% - 32px); box-sizing: border-box; margin: 2px 16px 6px; }
        .pbn-nm-list__mark { color: #9a8a7a; font-size: .9rem; }
        .pbn-nm-look { display: flex; align-items: center; gap: 8px; padding: 2px 8px 2px 16px; color: #c4b49a; font-style: italic; line-height: 1.35; }
        .pbn-nm-look span { flex: 1; overflow-wrap: anywhere; }
        .pbn-nm-look button {
          flex: 0 0 auto; padding: 4px 9px; border: 0; border-radius: 4px; background: none; cursor: pointer;
          color: #9a8a7a; font: inherit; font-style: normal; font-size: .95rem;
        }
        .pbn-nm-look button:hover { color: #e07062; background: #5a121233; }
        .pbn-tk-menu.pbn-nm-menu.pbn-nm-quick { width: auto; min-width: 220px; max-width: min(340px, 94vw); }
        .pbn-nm-quick__who { padding: 8px 16px 6px; color: #e8ddd0; font-size: 1.1rem; font-weight: bold; overflow-wrap: anywhere; }
        .pbn-nm-swatches { display: grid; grid-template-columns: repeat(5, 40px); gap: 8px; padding: 8px 16px 10px; }
        .pbn-nm-swatch {
          width: 40px; height: 40px; padding: 0; border: 2px solid #5a1212; border-radius: 50%; cursor: pointer;
          background: var(--pbn-sw, #2a1a1a); color: #e8ddd0; font: inherit; font-size: .9rem;
        }
        .pbn-nm-swatch:hover, .pbn-nm-swatch:focus-visible { border-color: #e8ddd0; outline: none; }
      `);

      // ---- Menus
      function item(label, fn, cls = '') {
        const b = c.el('button', { type: 'button', className: `pbn-tk-menu__item ${cls}`, textContent: label });
        b.setAttribute('role', 'menuitem');
        b.addEventListener('click', fn);
        return b;
      }
      const sep = () => c.el('div', { className: 'pbn-tk-menu__sep' });
      const close = () => currentPop?.close();

      // Notes: shown rendered; clicking them (or "Write notes") switches to a
      // textarea that saves on every keystroke, so closing never loses text.
      function notesSection(menu, orig) {
        const box = c.el('div');
        const showView = () => {
          if (unsavedNotes.get(keyOf(orig))?.char === bookChar) { showEdit(); return; }
          const notes = personOf(orig)?.notes || '';
          box.textContent = '';
          if (!notes) {
            box.append(item('✎ Write notes…', showEdit));
            return;
          }
          const shown = c.el('div', { className: 'pbn-nm-notes', title: 'Click to edit' });
          shown.innerHTML = markdown(notes);
          shown.addEventListener('click', ev => { if (!ev.target.closest('a')) showEdit(); });
          box.append(shown);
        };
        const showEdit = () => {
          const k = keyOf(orig);
          const pendingText = unsavedNotes.get(k)?.char === bookChar ? unsavedNotes.get(k).text : null;
          const ta = c.el('textarea', { className: 'pbn-nm-notes-edit', value: pendingText ?? (personOf(orig)?.notes || ''), spellcheck: true,
            placeholder: 'Who they are, where you met, what they want, what they owe you…' });
          ta.setAttribute('aria-label', 'Notes');
          const OK_HINT = 'Saved as you type. Markdown: **bold**, *italic*, # heading, - list, > quote, [link](https://…)';
          const hint = c.el('span', { className: 'pbn-nm-notes-hint', textContent: OK_HINT });
          hint.setAttribute('role', 'status');
          const showSaved = ok => {
            if (ok) unsavedNotes.delete(k); else unsavedNotes.set(k, { char: bookChar, text: ta.value });
            hint.textContent = ok ? OK_HINT : 'NOT SAVED: the browser refused to store your notes (storage full or blocked). They are kept here until you close the page; copy them somewhere safe. Done retries.';
            hint.style.color = ok ? '' : '#f0906a';
          };
          const trySave = () => { const ok = saveNotes(orig, ta.value); showSaved(ok); return ok; };
          ta.addEventListener('input', trySave);
          const done = c.el('button', { type: 'button', className: 'pbn-nm-save', textContent: 'Done' });
          const finish = () => {
            if (unsavedNotes.has(k) && !trySave() &&
              !confirm("Your notes still can't be saved. Close the editor anyway? They stay available until you close the page.")) return;
            if (unsavedNotes.has(k)) { box.textContent = ''; box.append(item('✎ Unsaved notes — reopen…', showEdit)); currentPop?.place(); return; }
            showView(); currentPop?.place();
          };
          done.addEventListener('click', finish);
          ta.addEventListener('keydown', ev => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); finish(); } });
          box.textContent = '';
          box.append(ta, c.el('div', { className: 'pbn-nm-notes-bar' }, hint, done));
          if (pendingText != null) showSaved(false);
          currentPop?.place();
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        };
        showView();
        menu.append(c.el('div', { className: 'pbn-tk-menu__head', textContent: 'Notes' }), box);
      }

      // People you haven't saved (no name, notes or link) but have looked at,
      // or seen in the chat this session: they can be picked in "Same person as…" too.
      function strangers(except) {
        const out = new Map();
        const looks = looksFor();
        for (const [k, v] of Object.entries(looks)) out.set(k, { orig: v.orig || k, looked: true });
        for (const [k, o] of seenNames) if (!out.has(k)) out.set(k, { orig: o, looked: false });
        return [...out].filter(([k]) => !index.has(k) && !isSelf(k) && k !== keyOf(except)).map(([k, v]) => ({ ...v, here: hereNow.has(k) }));
      }
      // ---- Right-click on a name: a short menu. /color is the game's own
      // command (only for people you've been introduced to, or "self").
      const COLOR_SLOTS = [...Array.from({ length: 16 }, (_, i) => [String(i), 'chat-name-color-' + i, 'Colour ' + i]),
        ['gold', 'chat-name-self', 'Warm gold'], ['silver', 'chat-name-silver', 'Silver'], ['white', 'chat-name-pale-white', 'Pale white']];
      let slotColorCache = null;
      // The game's palette, read off probe elements in the chat.
      function slotColors() {
        if (slotColorCache) return slotColorCache;
        const cont = document.querySelector(CHAT);
        if (!cont) return null;
        const ref = cont.querySelector('[class*="chat-name-"]');
        const base = getComputedStyle(cont).color;
        const out = {};
        let differs = false;
        for (const [slot, cls] of COLOR_SLOTS) {
          const probe = c.el('span', { className: cls, hidden: true });
          c.copyScopeAttrs(ref, probe);
          cont.append(probe);
          out[slot] = getComputedStyle(probe).color;
          if (out[slot] !== base) differs = true;
          probe.remove();
        }
        return differs ? (slotColorCache = out) : null;
      }
      const isMe = orig => isSelf(orig) || (bookChar !== 'default' && keyOf(orig) === keyOf(bookChar)) || ownNames().some(n => keyOf(n) === keyOf(orig));
      // The name /color needs: their real name from a look, or the text
      // itself if it reads like a name (capitalised words, no commas).
      function colorName(orig) {
        const named = namedLook(orig)?.as;
        if (named) return named;
        for (const l of [targetFor(orig), orig]) if (!/,/.test(l) && l.split(' ').length <= 4 && l.split(' ').every(w => /^\p{Lu}/u.test(w))) return l;
        return null;
      }
      function renderColors(menu, orig, back) {
        menu.classList.add('pbn-nm-quick');
        menu.textContent = '';
        const who = isMe(orig) ? 'self' : colorName(orig);
        const colors = slotColors();
        menu.append(c.el('div', { className: 'pbn-tk-menu__head', textContent: 'Name colour' }),
          c.el('div', { className: 'pbn-nm-quick__who', textContent: who === 'self' ? 'You' : who }));
        const grid = c.el('div', { className: 'pbn-nm-swatches' });
        for (const [slot, , label] of COLOR_SLOTS) {
          const b = c.el('button', { type: 'button', className: 'pbn-nm-swatch', title: label + ' · /color ' + who + ' ' + slot, textContent: colors ? '' : slot.slice(0, 2) });
          b.setAttribute('aria-label', label);
          if (colors) b.style.setProperty('--pbn-sw', colors[slot]);
          b.addEventListener('click', () => { close(); c.sendCommand('/color ' + who + ' ' + slot); });
          grid.append(b);
        }
        menu.append(grid, item('Reset to default', () => { close(); c.sendCommand('/color reset ' + who); }));
        if (back) menu.append(sep(), item('‹ Back', back));
        setTimeout(() => grid.querySelector('button')?.focus(), 0);
      }
      function renderQuick(menu, orig) {
        menu.classList.add('pbn-nm-quick');
        menu.textContent = '';
        const me = isMe(orig);
        const target = me ? 'me' : targetFor(orig);
        menu.append(c.el('div', { className: 'pbn-nm-quick__who', textContent: me ? bookChar : displayOf(orig) }),
          item('Look', () => { close(); c.sendCommand('/look ' + target); }),
          item('Whisper', () => { close(); startWhisper(target); }));
        if (!me) menu.append(item('Follow', () => { close(); c.sendCommand('/follow ' + target); }));
        const col = item('Colour ▸', () => { renderColors(menu, orig, () => { renderQuick(menu, orig); currentPop?.place(); }); currentPop?.place(); });
        if (!me && !colorName(orig)) { col.disabled = true; col.title = '/color only works on names of people you were introduced to'; }
        menu.append(col, sep());
        if (CARDS) menu.append(item('Dossier', () => { close(); openDossier(orig); }));
        if (!me) menu.append(item(personOf(orig)?.name ? 'Rename, link, notes…' : 'Name, link, notes…', () => { renderEditor(menu, orig, false); currentPop?.place(); }));
        setTimeout(() => menu.querySelector('.pbn-tk-menu__item:not(:disabled)')?.focus(), 0);
      }
      function openQuick(trigger, orig) {
        const menu = newMenu();
        renderQuick(menu, orig);
        c.openPopover(trigger, menu);
      }
      function openColors(trigger, orig) {
        const menu = newMenu();
        renderColors(menu, orig, null);
        c.openPopover(trigger, menu);
      }

      function renderEditor(menu, orig, fromList) {
        menu.classList.remove('pbn-nm-quick');
        const e = personOf(orig);
        const again = () => { renderEditor(menu, orig, fromList); currentPop?.place(); };
        menu.textContent = '';
        const input = c.el('input', { type: 'text', className: 'pbn-nm-input', value: e?.name || '', placeholder: 'Your name for them…', spellcheck: false });
        input.setAttribute('aria-label', 'Your name for them');
        const save = c.el('button', { type: 'button', className: 'pbn-nm-save', textContent: 'Save' });
        const commit = () => { setName(orig, input.value); close(); };
        save.addEventListener('click', commit);
        input.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); commit(); } });
        menu.append(
          c.el('div', { className: 'pbn-tk-menu__head', textContent: 'The game shows' }),
          c.el('div', { className: 'pbn-nm-orig', textContent: orig }));
        const others = (e?.looks || []).filter(l => keyOf(l) !== keyOf(orig));
        if (others.length) {
          menu.append(c.el('div', { className: 'pbn-tk-menu__head', textContent: 'Also seen as' }));
          others.forEach(l => {
            const x = c.el('button', { type: 'button', textContent: '✕', title: 'Not the same person: split this one off' });
            x.setAttribute('aria-label', 'Split off ' + l);
            x.addEventListener('click', () => { detach(l); again(); });
            menu.append(c.el('div', { className: 'pbn-nm-look' }, c.el('span', { textContent: l }), x));
          });
        }
        menu.append(
          c.el('div', { className: 'pbn-tk-menu__head', textContent: e?.name ? 'You call them' : 'Name this person' }),
          c.el('div', { className: 'pbn-nm-form' }, input, save));
        notesSection(menu, orig);
        menu.append(sep());
        if (CARDS && !menu.closest('#pbn-dossier')) menu.append(item('Open their dossier', () => { close(); openDossier(orig); }));
        const known = Object.values(book).filter(x => x !== e).length + strangers(orig).length;
        const same = item(e ? 'Same person as… (merge with someone else)' : 'Same person as…', () => {
          renderList(menu, { pickFor: orig, back: again });
          currentPop?.place();
        });
        same.disabled = !known;
        if (!known) same.title = 'Nobody else saved, looked at or seen yet';
        menu.append(same);
        if (others.length) menu.append(item('Not them: split “' + orig + '” off', () => { detach(orig); again(); }));
        if (e) {
          (e.was || []).forEach(w => menu.append(item('↺ Back to “' + w + '”', () => { setName(orig, w); close(); })));
          if (e.name) menu.append(item(e.off ? 'Show my name for them again' : "Show the game's text for them", () => {
            update(b => { const x = b[findId(b, orig)]; if (x) x.off = !x.off; });
            close();
          }));
          menu.append(item('Forget this person', () => {
            if (personOf(orig)?.notes && !confirm('Delete your name and notes for “' + (e.name || orig) + '”? This can\'t be undone.')) return;
            update(b => { delete b[findId(b, orig)]; });
            close();
          }, 'pbn-nm-forget'));
        }
        if (fromList) menu.append(sep(), item('‹ Everyone', () => { renderList(menu); currentPop?.place(); }));
        menu.append(c.el('div', { className: 'pbn-tk-menu__note', textContent: 'Saved for ' + bookChar + ' only. It matches this exact text; if they turn up with a new desc or name, click that one and use “Same person as…”.' }));
        if (!e?.notes || e.name) setTimeout(() => { input.focus(); input.select(); }, 0);
      }
      // Everyone saved for this character, searchable. With pickFor it's the
      // "Same person as…" chooser for that look.
      function renderList(menu, { pickFor = null, back = null } = {}) {
        menu.classList.remove('pbn-nm-quick');
        menu.textContent = '';
        const self = pickFor ? personOf(pickFor) : null;
        menu.append(c.el('div', { className: 'pbn-tk-menu__head', textContent: pickFor ? 'Who is this?' : 'People — ' + bookChar }));
        if (pickFor) menu.append(c.el('div', { className: 'pbn-nm-orig', textContent: pickFor }));
        const entries = Object.entries(book).filter(([, x]) => x !== self)
          .map(([id, x]) => ({ id, x, label: x.name || x.looks[0], here: x.looks.some(l => hereNow.has(keyOf(l))) }));
        if (pickFor) entries.push(...strangers(pickFor).map(v => ({ stranger: v, label: v.orig, here: v.here })));
        // Picking who someone is: whoever's in the room comes first.
        entries.sort((a, b) => (pickFor ? (b.here ? 1 : 0) - (a.here ? 1 : 0) : 0) || a.label.localeCompare(b.label));
        if (!entries.length) {
          menu.append(c.el('div', { className: 'pbn-tk-menu__note', textContent: 'Nobody yet. Click a name or short desc in the chat to name that person or take notes on them.' }));
        } else {
          const filter = c.el('input', { type: 'text', className: 'pbn-nm-input pbn-nm-filter', placeholder: 'Find someone (name, desc or notes)…', spellcheck: false });
          filter.setAttribute('aria-label', 'Find someone');
          const list = c.el('div', { className: 'pbn-nm-list' });
          const rows = entries.map(({ id, x, stranger }) => {
            if (stranger) {
              const b = c.el('button', { type: 'button', className: 'pbn-tk-menu__item' },
                c.el('span', { textContent: stranger.orig }, c.el('span', { className: 'pbn-nm-list__mark', textContent: '  ' + (stranger.here ? '● here' : stranger.looked ? 'looked at' : 'seen in the chat') })));
              b.addEventListener('click', () => { linkPair(pickFor, stranger.orig); back(); });
              list.append(b);
              return [b, stranger.orig.toLowerCase()];
            }
            const marks = [x.looks.some(l => hereNow.has(keyOf(l))) ? '● here' : '', x.notes ? '✎ notes' : '', x.off ? 'showing game text' : ''].filter(Boolean).join(' · ');
            const looks = x.name ? x.looks : x.looks.slice(1);
            const b = c.el('button', { type: 'button', className: 'pbn-tk-menu__item' },
              c.el('span', { textContent: x.name || x.looks[0] }, marks ? c.el('span', { className: 'pbn-nm-list__mark', textContent: '  ' + marks }) : null),
              looks.length ? c.el('span', { className: 'pbn-nm-list__orig', textContent: looks.join(' · ') }) : null);
            b.addEventListener('click', () => {
              if (pickFor) { linkTo(pickFor, id); back(); }
              else if (CARDS) { close(); openDossier(x.looks[0], { seen: false }); }
              else { renderEditor(menu, x.looks[0], true); currentPop?.place(); }
            });
            list.append(b);
            return [b, [x.name, ...x.looks, ...(x.was || []), x.notes || ''].join(' ').toLowerCase()];
          });
          filter.addEventListener('input', () => {
            const q = filter.value.trim().toLowerCase();
            rows.forEach(([b, text]) => { b.style.display = !q || text.includes(q) ? '' : 'none'; });
          });
          filter.addEventListener('keydown', ev => {
            if (ev.key !== 'Enter') return;
            ev.preventDefault();
            rows.find(([b]) => b.style.display !== 'none')?.[0].click();
          });
          menu.append(filter, list);
          setTimeout(() => filter.focus(), 0);
        }
        if (pickFor) {
          if (self && (self.name || self.notes)) menu.append(c.el('div', { className: 'pbn-tk-menu__note', textContent: 'Your name and notes for this one are merged into theirs.' }));
          menu.append(sep(), item('‹ Back', back));
        } else {
          menu.append(sep(), item(view === 'mine' ? "Show the game's text everywhere" : 'Show my names again', () => { toggleView(); close(); }));
        }
      }
      function newMenu() {
        const menu = c.el('div', { className: 'pbn-tk-menu pbn-nm-menu' });
        menu.setAttribute('role', 'menu');
        return menu;
      }
      function openEditor(trigger, orig) {
        const menu = newMenu();
        renderEditor(menu, orig, false);
        c.openPopover(trigger, menu);
      }
      // Opens below the button it came from (Settings tab), or near the top
      // middle of the page when opened from the toolkit panel.
      function openList(anchor) {
        let at = anchor?.isConnected ? anchor : null;
        if (!at) {
          at = document.getElementById('pbn-nm-anchor') || c.el('div', { id: 'pbn-nm-anchor' });
          at.style.cssText = 'position:fixed;left:50%;top:12vh;width:230px;height:0;pointer-events:none';
          if (!at.isConnected) document.body.append(at);
        }
        const menu = newMenu();
        renderList(menu);
        c.openPopover(at, menu);
        if (!menu.querySelector('.pbn-nm-filter')) menu.querySelector('.pbn-tk-menu__item')?.focus();
      }

      function onChatClick(e) {
        const span = e.target.closest?.(`${CHAT} .${NM}`);
        if (!span || !window.getSelection()?.isCollapsed) return; // let text selection through
        e.preventDefault();
        e.stopPropagation();
        if (CARDS && !e.altKey && !e.shiftKey) openDossier(span.dataset.pbnNmOrig);
        else openEditor(span, span.dataset.pbnNmOrig);
      }
      function onChatContext(e) {
        const span = e.target.closest?.(`${CHAT} .${NM}`);
        if (!span) return;
        e.preventDefault();
        openQuick(span, span.dataset.pbnNmOrig);
      }

      function onStorage(e) {
        if (e.key === LOOKS_KEY) { looksCache = null; linesCache = null; renderDossier(false); return; }
        if (e.key !== KEY && e.key !== VIEW_KEY) return;
        view = loadView();
        loadBook();
        refreshAll();
      }

      // ---- Dossiers: one floating window with a tab per person: your name and
      // notes for them, plus the last /look you did on them (saved, and
      // replaced by the next one). A /look in the chat folds to one line.
      const CARDS = opt('names', 'cards', true);
      const AUTO_OPEN = CARDS && opt('names', 'autoOpen', true);
      const FOLD = CARDS && opt('names', 'fold', true);
      const DOS_KEY = 'pbn-dossier';         // window: { x, y, w, h, font, size, folded, docked }
      const LOOKS_KEY = 'pbn-dossier-looks'; // { [character]: { [lowercased game text]: { html, sub, at } } }
      const MAX_LOOKS = 200;                 // per character, oldest dropped first
      const loadJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch (e) { return d; } };
      const dos = Object.assign({ x: null, y: 70, w: 560, h: null, font: 'sans', size: 16, folded: false, docked: false }, loadJSON(DOS_KEY, {}));
      if (dos.w === 460 && dos.h === 560) { dos.w = 560; dos.h = null; } // 1.4.0's too-small default, never resized
      const saveDos = () => localStorage.setItem(DOS_KEY, JSON.stringify(dos));
      const tabs = [];                 // look keys, in tab order
      const tabOrig = new Map();       // look key -> game text as shown
      let activeTab = null, win = null, dragAt = 0, looksCache = null, linesCache = null;

      // Cached for reads; every write starts from what is stored right now
      // (another tab may have saved looks since), and a storage event from
      // another tab drops the cache.
      const looksAll = () => looksCache || (looksCache = loadJSON(LOOKS_KEY, {}));
      const looksFor = () => looksAll()[bookChar] || {};
      const looksFresh = () => { looksCache = null; linesCache = null; return looksAll(); };
      function saveLook(key, data, onlyIfMissing) {
        if (!bookCharReady()) return false;
        const all = looksFresh();
        const store = all[bookChar] || (all[bookChar] = {});
        if (onlyIfMissing && store[key]) return false;
        store[key] = { ...data, ...(store[key]?.nope ? { nope: store[key].nope } : {}) };
        linesCache = null;
        const keys = Object.keys(store);
        if (keys.length > MAX_LOOKS) keys.sort((a, b) => store[a].at - store[b].at).slice(0, keys.length - MAX_LOOKS).forEach(k => delete store[k]);
        try { localStorage.setItem(LOOKS_KEY, JSON.stringify(all)); } catch (e) { LOG('names: could not save a look', e); }
        return true;
      }
      // The newest /look among all of a person's appearances.
      function latestLook(orig) {
        const store = looksFor();
        return (personOf(orig)?.looks || [orig]).map(l => store[keyOf(l)] && { ...store[keyOf(l)], as: l })
          .filter(Boolean).sort((a, b) => b.at - a.at)[0] || null;
      }

      // ---- "Same person?" from saved looks. A look is split into lines (line
      // breaks and sentences, 30+ characters) that are compared exactly. The
      // game's own lines (court standing, gear, the italic state lines like
      // "Color sits warm…") and any line found in 3+ people's looks don't
      // count. 2+ identical lines that make up 30%+ of the shorter look →
      // suggest. Changing outfit keeps the face and body lines.
      const MIN_LINE = 30, MIN_SHARED = 2, MIN_SHARE = 0.3;
      function linesOf(html) {
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        const root = tpl.content;
        root.querySelectorAll('.look-political, .look-equipment, p > em').forEach(n => n.remove());
        root.querySelectorAll('br').forEach(br => br.replaceWith('\n'));
        root.querySelectorAll('p, div').forEach(n => n.append('\n'));
        return new Set(root.textContent.split(/\n+|(?<=[.!?])\s+/)
          .map(l => l.replace(/\s+/g, ' ').trim().toLowerCase()).filter(l => l.length >= MIN_LINE));
      }
      function allLines() {
        if (linesCache) return linesCache;
        const lines = new Map(), owners = new Map();
        for (const [k, v] of Object.entries(looksFor())) lines.set(k, linesOf(v.html));
        for (const [k, set] of lines) {
          const who = index.get(k) || k;
          for (const l of set) (owners.get(l) || owners.set(l, new Set()).get(l)).add(who);
        }
        const common = new Set([...owners].filter(([, who]) => who.size >= 3).map(([l]) => l));
        return (linesCache = { lines, common });
      }
      function suggestFor(lookKey) {
        const { lines, common } = allLines();
        const store = looksFor();
        if (isSelf(lookKey)) return null;
        const mine = [...(lines.get(lookKey) || [])].filter(l => !common.has(l));
        if (mine.length < MIN_SHARED) return null;
        const self = index.get(lookKey);
        const nope = new Set(store[lookKey]?.nope || []);
        let best = null;
        for (const [k, set] of lines) {
          if (k === lookKey || isSelf(k) || nope.has(k) || (store[k]?.nope || []).includes(lookKey)) continue;
          if (self && index.get(k) === self) continue;
          const theirs = [...set].filter(l => !common.has(l)).length;
          if (theirs < MIN_SHARED) continue;
          const shared = mine.filter(l => set.has(l)).length;
          const total = Math.min(mine.length, theirs);
          if (shared >= MIN_SHARED && shared / total >= MIN_SHARE && (!best || shared / total > best.shared / best.total)) {
            best = { key: k, orig: store[k].orig || k, shared, total };
          }
        }
        return best;
      }
      // "You look at Jane Doe (a woman in a long red coat…)": the game itself says
      // that name and that short desc are one person, so they're linked without
      // asking, if the desc is already known (looked at, named or noted). Also
      // the other way round: a look at the bare desc after the named one.
      function autoLink(orig, sub) {
        const store = looksFor();
        let pair = null;
        if (sub && keyOf(sub) !== keyOf(orig) && (index.has(keyOf(sub)) || store[keyOf(sub)])) pair = [orig, sub];
        if (!sub) {
          const named = Object.values(store).find(v => v.sub && v.orig && keyOf(v.sub) === keyOf(orig) && keyOf(v.orig) !== keyOf(orig));
          if (named) pair = [named.orig, orig];
        }
        if (!pair) return;
        const a = index.get(keyOf(pair[0])), b = index.get(keyOf(pair[1]));
        if (a && a === b) return;
        linkPair(pair[0], pair[1]);
      }
      // The newest of a person's looks that came with a short desc in
      // brackets: its game text is their real name, the bracket their desc.
      function namedLook(orig) {
        const store = looksFor();
        return (personOf(orig)?.looks || [orig]).map(l => store[keyOf(l)] && { ...store[keyOf(l)], as: l })
          .filter(v => v?.sub).sort((a, b) => b.at - a.at)[0] || null;
      }
      // How a person is headed: your name for them, else the game's name, else the text.
      function displayOf(orig) {
        if (isSelf(orig)) return bookChar === 'default' ? 'Yourself' : bookChar;
        return personOf(orig)?.name || namedLook(orig)?.as || orig;
      }

      function notThem(a, b) {
        const all = looksFresh();
        const store = all[bookChar] || {};
        for (const [x, y] of [[a, b], [b, a]]) if (store[x]) store[x].nope = [...new Set([...(store[x].nope || []), y])];
        try { localStorage.setItem(LOOKS_KEY, JSON.stringify(all)); } catch (e) { LOG('names: could not save', e); }
      }

      // "You look at <name>" rows. /look only ever targets characters (PCs or
      // NPCs), so every one is a person.
      function lookOf(row) {
        const p = row.querySelector(':scope > p.look-output');
        const first = p?.firstChild;
        if (!first || first.nodeType !== 3 || !/^\s*You look at\s*$/.test(first.nodeValue)) return null;
        const span = first.nextSibling;
        if (!span?.classList?.contains(NM)) return null;
        return { p, span, orig: span.dataset.pbnNmOrig, key: keyOf(span.dataset.pbnNmOrig) };
      }
      function extractLook(row) {
        const box = document.createElement('div');
        for (const n of row.childNodes) if (!n.classList?.contains('pbn-dos-stub')) box.append(n.cloneNode(true));
        censorApi?.unwrap(box);
        const p = box.querySelector('p.look-output');
        let sub = '';
        // the "You look at <name> <em>(short desc)</em>" line goes; its short desc is kept
        while (p.firstChild && p.firstChild.nodeName !== 'BR') {
          if (p.firstChild.nodeName === 'EM') sub = norm(p.firstChild.textContent).replace(/^\((.*)\)$/, '$1');
          p.firstChild.remove();
        }
        p.firstChild?.remove();
        p.removeAttribute('data-pbn-ts');
        box.querySelectorAll('.' + NM).forEach(sp => {
          if (sp.dataset.pbnNmHtml) sp.outerHTML = sp.dataset.pbnNmHtml; else sp.replaceWith(sp.dataset.pbnNmOrig);
        });
        for (const n of Array.from(box.childNodes)) if (n.nodeName === 'BR' || (n.nodeType === 3 && !n.nodeValue.trim())) n.remove();
        box.querySelectorAll('p').forEach(el => {
          while (el.lastChild && (el.lastChild.nodeName === 'BR' || (el.lastChild.nodeType === 3 && !el.lastChild.nodeValue.trim()))) el.lastChild.remove();
          if (!el.childNodes.length) el.remove();
        });
        return { html: box.innerHTML.trim(), sub };
      }
      function fold(row, l) {
        if (row.querySelector(':scope > .pbn-dos-stub')) return;
        const stub = c.el('p', { className: 'pbn-dos-stub' });
        if (l.p.dataset.pbnTs) stub.dataset.pbnTs = l.p.dataset.pbnTs;
        const open = c.el('button', { type: 'button', className: 'pbn-dos-stub__btn', textContent: 'Dossier', title: 'Open their dossier' });
        open.addEventListener('click', () => openDossier(l.orig));
        const show = c.el('button', { type: 'button', className: 'pbn-dos-stub__btn', textContent: 'Show here', title: 'Unfold this look in the chat' });
        show.addEventListener('click', () => { row.classList.remove('pbn-dos-folded'); stub.remove(); });
        stub.append('You look at ', l.span.cloneNode(true), open, show);
        row.classList.add('pbn-dos-folded');
        row.append(stub);
      }
      // A /look result. live = it just arrived, so it replaces the saved look
      // and may open the dossier; else it's only saved if none is.
      function takeLook(row, live) {
        const l = lookOf(row);
        if (!l) return null;
        const data = extractLook(row);
        const saved = saveLook(l.key, { ...data, orig: l.orig, at: Date.now() }, !live);
        autoLink(l.orig, data.sub);
        if (live && AUTO_OPEN) openDossier(l.orig, { quiet: true });
        else if (saved) renderDossier(false);
        return l;
      }

      // Looks are read from the game's two message lists (RP and Activity),
      // not from the chat on screen: the chat only shows the open tab, and
      // switching tabs rebuilds every row, so the screen can't tell a new
      // look from an old one and misses looks that land in the hidden tab.
      // A message is the row's HTML, so it's rendered off-page and read the
      // same way. Messages already there when we hook in, or flagged as
      // history, are old.
      let lookHook = null;
      const lookOld = new WeakSet(), lookSeen = new WeakSet();
      let lastLive = null; // { key, html, t }: the same look in both lists counts once
      function drainLooks(list) {
        for (const m of list) {
          const raw = m?.__v_raw || m;
          if (!raw || typeof raw !== 'object' || lookSeen.has(raw)) continue;
          if (typeof raw.html !== 'string' || !raw.html.includes('look-output')) { lookSeen.add(raw); continue; }
          if (!bookCharReady()) return; // tried again once the character is known
          if (lookSeen.has(raw)) continue; // a character switch just re-read the chat, this one included
          lookSeen.add(raw);
          const row = document.createElement('div');
          row.setAttribute('role', 'article');
          row.innerHTML = raw.html;
          process(row);
          let live = !lookOld.has(raw) && !raw.isHistory;
          const l = lookOf(row);
          if (!l) continue;
          if (live && lastLive && lastLive.key === l.key && lastLive.html === raw.html && Date.now() - lastLive.t < 3000) live = false;
          if (live) lastLive = { key: l.key, html: raw.html, t: Date.now() };
          takeLook(row, live);
        }
      }
      function syncLookHook() {
        if (!CARDS) return;
        if (lookHook && lookHook.inst.isUnmounted) unhookLooks();
        if (lookHook) return;
        const inst = c.findPlayInstance();
        const p = inst?.proxy;
        if (!p || typeof p.$watch !== 'function') return;
        const keys = ['messages', 'activityMessages'];
        keys.forEach(k => p[k].forEach(m => lookOld.add(m?.__v_raw || m)));
        const stops = keys.map(k => p.$watch(() => { const a = p[k]; return a.length ? a[a.length - 1] : null; }, () => drainLooks(p[k]), { flush: 'sync' }));
        lookHook = { inst, p, stops };
        keys.forEach(k => drainLooks(p[k]));
      }
      function unhookLooks() { lookHook?.stops.forEach(s => s()); lookHook = null; }

      // Rows are scanned once. With the message lists hooked, the chat only
      // folds looks; without them (fallback), live = the row arrived just now.
      function dossierScan(root, live) {
        if (!CARDS) return;
        if (!lookHook) syncLookHook();
        else if (lookHook.p) ['messages', 'activityMessages'].forEach(k => drainLooks(lookHook.p[k])); // anything waiting on the character
        const rows = root.matches?.(ROW) ? [root] : Array.from(root.querySelectorAll(ROW));
        for (const row of rows) {
          if (row.dataset.pbnDos) continue;
          row.dataset.pbnDos = '1';
          row.querySelectorAll('.' + NM).forEach(sp => seenAt.set(keyOf(sp.dataset.pbnNmOrig), ++seenTick));
          const l = lookHook ? lookOf(row) : takeLook(row, live);
          if (l && FOLD) fold(row, l);
        }
      }

      // Look / Whisper buttons. The game takes anyone in the room by partial
      // name or description, so the target is the game text they were last
      // seen under in the chat (a person can have several appearances).
      const seenAt = new Map(); // look key -> order it was last seen in the chat
      let seenTick = 0;
      function targetFor(orig) {
        let best = orig;
        for (const l of personOf(orig)?.looks || []) if ((seenAt.get(keyOf(l)) || 0) > (seenAt.get(keyOf(best)) || 0)) best = l;
        return best;
      }
      // Turns a half-typed line into the whisper, or replaces a half-typed command.
      function startWhisper(target) {
        const input = c.findCommandInput();
        if (!input) return;
        const draft = input.value.trim();
        const v = '/whisper ' + target + ' ' + (draft && !draft.startsWith('/') ? draft : '');
        c.setNativeValue(input, v);
        input.focus();
        input.setSelectionRange(v.length, v.length);
      }

      // Look text is the game's own (already sanitised) HTML, but a saved look
      // can also come from an imported backup, so it is cleaned on its own
      // terms before it goes back on the page: no active elements, no event
      // handlers, and URL attributes only for http(s), relative or # targets.
      const URL_ATTRS = /^(href|src|srcset|action|formaction|xlink:href|poster|background|data|codebase|ping)$/i;
      function cleanHtml(html) {
        const tpl = document.createElement('template');
        tpl.innerHTML = typeof html === 'string' ? html : '';
        tpl.content.querySelectorAll('script, style, iframe, frame, frameset, object, embed, applet, link, meta, base, form, input, button, select, textarea, template, svg, math, noscript').forEach(n => n.remove());
        tpl.content.querySelectorAll('*').forEach(n => {
          for (const a of Array.from(n.attributes)) {
            const v = a.value.replace(/[\s\u0000-\u001f]+/g, '').toLowerCase();
            if (/^on/i.test(a.name) || /^(srcdoc|is)$/i.test(a.name)) n.removeAttribute(a.name);
            else if (URL_ATTRS.test(a.name) && /^[a-z][a-z0-9+.-]*:/.test(v) && !/^https?:/.test(v)) n.removeAttribute(a.name);
          }
        });
        return tpl.content;
      }
      // Bare http(s) URLs (image links in descs) become links; existing links
      // open in a new tab, and anything that isn't http(s) stops being one.
      function linkify(root) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest('a') && /https?:\/\//i.test(n.nodeValue)) nodes.push(n);
        for (const n of nodes) {
          const t = n.nodeValue, frag = document.createDocumentFragment();
          let last = 0;
          for (const m of t.matchAll(/https?:\/\/[^\s<>"'\])]*[^\s<>"'\]).,;:!?]/gi)) {
            frag.append(t.slice(last, m.index), c.el('a', { href: m[0], textContent: m[0] }));
            last = m.index + m[0].length;
          }
          frag.append(t.slice(last));
          n.replaceWith(frag);
        }
        root.querySelectorAll('a').forEach(a => {
          if (!/^https?:\/\//i.test(a.getAttribute('href') || '')) { a.removeAttribute('href'); return; }
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        });
      }
      const when = at => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

      function placeDossier() {
        if (!win || dockedIn) return;
        const w = win.offsetWidth;
        const x = Math.min(Math.max(dos.x ?? (window.innerWidth - w - 24), 80 - w), window.innerWidth - 80);
        const y = Math.min(Math.max(dos.y, 0), window.innerHeight - 40);
        win.style.left = x + 'px';
        win.style.top = y + 'px';
      }
      function applyLook() {
        win.classList.toggle('pbn-dos--serif', dos.font === 'serif');
        win.classList.toggle('pbn-dos--folded', !!dos.folded && !dockedIn);
        win.classList.toggle('pbn-dos--docked', !!dockedIn);
        win.setAttribute('role', dockedIn ? 'region' : 'dialog');
        win.style.setProperty('--pbn-dos-size', dos.size + 'px');
        const dock = win.querySelector('.pbn-dos__dock');
        dock.title = dockedIn ? 'Back to a floating window' : 'Dock it as a tab next to Info';
        dock.setAttribute('aria-label', dock.title);
        dock.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true">'
          + (dockedIn ? '<path d="M7 3.5H2.5v10h10V9M9.5 2.5h4v4M13.5 2.5 7.5 8.5"/>' : '<rect x="1.75" y="2.75" width="12.5" height="10.5" rx="1"/><path d="M9.5 3v10"/><path d="M10 3h4v10h-4z" fill="currentColor" stroke="none"/>') + '</svg>';
        if (dockedIn) { ['width', 'height', 'left', 'top'].forEach(p => win.style.removeProperty(p)); return; }
        win.style.width = Math.min(dos.w, window.innerWidth - 16) + 'px';
        win.style.height = dos.folded ? '' : (dos.h || Math.round(Math.min(760, window.innerHeight * 0.8))) + 'px';
        const f = win.querySelector('.pbn-dos__fold');
        f.textContent = dos.folded ? '▸' : '▾';
        f.title = dos.folded ? 'Expand' : 'Collapse';
        placeDossier();
      }
      function ensureWin() {
        if (win) return win;
        const tool = (text, title, fn, cls = '') => {
          const b = c.el('button', { type: 'button', className: 'pbn-dos__tool ' + cls, textContent: text, title });
          b.setAttribute('aria-label', title);
          b.addEventListener('click', fn);
          return b;
        };
        const size = d => () => { dos.size = Math.min(26, Math.max(12, dos.size + d)); saveDos(); applyLook(); };
        const tabsBar = c.el('div', { className: 'pbn-dos__tabs' });
        tabsBar.setAttribute('role', 'tablist');
        const head = c.el('div', { className: 'pbn-dos__head', title: 'Drag to move · double-click to collapse' },
          c.el('span', { className: 'pbn-dos__grip', textContent: '⠿' }),
          c.el('span', { className: 'pbn-dos__title', textContent: 'Dossiers' }),
          c.el('div', { className: 'pbn-dos__tools' },
            tool('A−', 'Smaller text', size(-1)),
            tool('A+', 'Larger text', size(1)),
            tool('Aa', 'Switch between sans-serif and serif', () => { dos.font = dos.font === 'serif' ? 'sans' : 'serif'; saveDos(); applyLook(); }),
            tool('', 'Dock', () => setDocked(!dockedIn), 'pbn-dos__dock'),
            tool('▾', 'Collapse', () => { dos.folded = !dos.folded; saveDos(); applyLook(); }, 'pbn-dos__fold'),
            tool('✕', 'Close the dossier window', closeDossier, 'pbn-dos__close')));
        win = c.el('div', { id: 'pbn-dossier' }, head, tabsBar, c.el('div', { className: 'pbn-dos__body' }));
        win.setAttribute('aria-label', 'Dossiers');
        win.hidden = true;
        head.addEventListener('dblclick', e => { if (dockedIn || e.target.closest('button')) return; dos.folded = !dos.folded; saveDos(); applyLook(); });
        // Drag by the title bar (once the pointer has moved a bit).
        head.addEventListener('pointerdown', ev => {
          if (dockedIn || ev.button !== 0 || ev.target.closest('.pbn-dos__tool, .pbn-dos__tab-x')) return;
          const sx = ev.clientX, sy = ev.clientY, r = win.getBoundingClientRect();
          let moved = false;
          const move = e => {
            const dx = e.clientX - sx, dy = e.clientY - sy;
            if (!moved && Math.hypot(dx, dy) < 5) return;
            if (!moved) { moved = true; head.setPointerCapture(ev.pointerId); }
            dos.x = r.left + dx;
            dos.y = r.top + dy;
            placeDossier();
          };
          const up = () => {
            head.removeEventListener('pointermove', move);
            head.removeEventListener('pointerup', up);
            head.removeEventListener('pointercancel', up);
            if (moved) { dragAt = Date.now(); saveDos(); }
          };
          head.addEventListener('pointermove', move);
          head.addEventListener('pointerup', up);
          head.addEventListener('pointercancel', up);
        });
        // Resizing (bottom-right corner) is remembered.
        let resizeT = null;
        let lastSize = null;
        new ResizeObserver(() => {
          if (dos.folded || win.hidden || dockedIn) return;
          clearTimeout(resizeT);
          resizeT = setTimeout(() => {
            if (dos.folded || win.hidden || dockedIn) return;
            const size = win.offsetWidth + 'x' + win.offsetHeight;
            if (lastSize === null) { lastSize = size; return; } // the first report is our own layout, not a resize
            if (size === lastSize) return;
            lastSize = size;
            dos.w = win.offsetWidth;
            dos.h = win.offsetHeight;
            saveDos();
          }, 300);
        }).observe(win);
        document.body.append(win);
        applyLook();
        return win;
      }
      // seen: false when opened from the People list, which isn't a sighting.
      function openDossier(orig, { quiet = false, seen = true } = {}) {
        orig = norm(orig);
        const k = keyOf(orig);
        const person = personOf(orig);
        let t = tabs.find(x => x === k || (person && personOf(tabOrig.get(x)) === person));
        if (!t) { tabs.push(t = k); tabOrig.set(t, orig); }
        // The appearance you just clicked or looked at is the current one, so
        // the tab and its Look/Whisper buttons switch to it (after a
        // reintroduction the old name no longer works as a target).
        if (seen) { tabOrig.set(t, orig); seenAt.set(k, ++seenTick); }
        activeTab = t;
        ensureWin();
        syncDock();
        win.hidden = false;
        showDock(true);
        if (!quiet && dos.folded) { dos.folded = false; saveDos(); applyLook(); }
        renderDossier(true);
      }
      function closeTab(t) {
        const i = tabs.indexOf(t);
        if (i < 0) return;
        tabs.splice(i, 1);
        if (activeTab === t) activeTab = tabs[Math.min(i, tabs.length - 1)] || null;
        if (tabs.length) renderDossier(true); else closeDossier();
      }
      function closeDossier() {
        tabs.length = 0;
        activeTab = null;
        if (win) { win.hidden = true; win._parts = null; }
        showDock(false);
      }

      // ---- Docked: the same window as a tab in the game's side panel, next to
      // Info. The game's own tabs and panels stay as they are; while ours is
      // showing, theirs are only hidden. Checked every second and put back if
      // the game redraws the column. Below 1024px the column sits under the
      // chat, so the dossier floats there.
      let dockedIn = null, dockOn = false, dockTab = null;
      function dockHost() {
        if (!CARDS || !dos.docked || window.innerWidth < 1024 || !c.isPlay()) return null;
        const panels = document.querySelector('main.q-page > .col-md-4 > .opt-container');
        const host = panels?.parentElement;
        return host?.querySelector(':scope > .q-tabs .q-tab') ? host : null;
      }
      function setDocked(on) {
        dos.docked = on;
        saveDos();
        if (tabs.length) dockOn = on;
        syncDock();
        if (on && !dockedIn) { dos.docked = false; saveDos(); }
        if (tabs.length) renderDossier(false);
      }
      function syncDock() {
        const host = dockHost();
        if (host !== dockedIn) {
          stopSlide();
          dockedIn?.classList.remove('pbn-dos-dockon');
          dockTab?.remove();
          dockTab = null;
          dockedIn = host;
          if (host && win && !win.hidden && tabs.length) dockOn = true; // it was floating, so it stays in view
          if (!host && win) {
            document.body.append(win);
            win.hidden = !tabs.length;
            dockOn = false;
            applyLook();
          }
        }
        if (!host) return;
        ensureWin();
        const panels = host.querySelector(':scope > .opt-container');
        if (win.parentElement !== host) { panels.before(win); applyLook(); }
        const first = host.querySelector(':scope > .q-tabs .q-tab:not(.pbn-dos-dtab)');
        if (!dockTab?.isConnected) {
          // A copy of the game's Info tab, so it looks like the others.
          dockTab = first.cloneNode(true);
          dockTab.classList.remove('q-tab--active');
          dockTab.classList.add('q-tab--inactive', 'pbn-dos-dtab');
          dockTab.querySelector('.q-tab__label').textContent = 'Dossier';
          dockTab.querySelector('.q-tab__indicator')?.removeAttribute('style'); // the game may have been sliding it
          dockTab.setAttribute('aria-label', 'Dossier');
          dockTab.tabIndex = 0;
          dockTab.addEventListener('click', () => showDock(true));
          dockTab.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showDock(true); } });
          first.after(dockTab);
          const bar = first.parentElement;
          if (!bar.dataset.pbnDos) {
            bar.dataset.pbnDos = '1';
            // Any of the game's tabs, by mouse or keyboard, takes over again.
            const back = e => { const t = e.target.closest?.('.q-tab'); if (t && !t.classList.contains('pbn-dos-dtab')) showDock(false, t); };
            bar.addEventListener('click', back);
            bar.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') back(e); });
          }
        }
        showDock(dockOn);
      }
      // to: the game's tab that was clicked, if that's what hides ours.
      function showDock(on, to) {
        const was = dockOn;
        dockOn = !!on && !!dockedIn;
        if (!dockedIn) return;
        const slide = was !== dockOn && dockTab && prepareSlide(to);
        dockedIn.classList.toggle('pbn-dos-dockon', dockOn);
        if (dockTab) {
          dockTab.classList.toggle('q-tab--active', dockOn);
          dockTab.classList.toggle('q-tab--inactive', !dockOn);
          dockTab.setAttribute('aria-selected', String(dockOn));
        }
        if (dockOn && win.hidden) { win.hidden = false; renderDossier(true); }
        if (slide) slide();
      }
      // The game slides the line under its tabs and their content to the one you
      // pick. It can't know about ours: while the dossier shows, Info (or
      // whichever was last) is still its open tab, and it would slide from
      // there. So going to and from ours is slid here, and the game's own
      // slide of the content is skipped for that one switch. (Its line takes
      // 70 + 250 ms.)
      const SLIDE = { duration: 330, easing: 'cubic-bezier(.4, 0, .2, 1)' };
      let sliding = null;
      function stopSlide() { const s = sliding; sliding = null; s?.(); }
      // Called before the switch, while what's leaving is still in its place;
      // returns what to do right after it.
      function prepareSlide(to) {
        stopSlide();
        const host = dockedIn, panels = host.querySelector(':scope > .opt-container');
        const game = to || host.querySelector(':scope > .q-tabs .q-tab--active:not(.pbn-dos-dtab)');
        if (!panels || !game || document.hidden || document.body.classList.contains('pbn-shot')) return null;
        const [from, into] = dockOn ? [game, dockTab] : [dockTab, game];
        const [leaving, coming] = dockOn ? [panels, win] : [win, panels];
        const side = from.compareDocumentPosition(into) & Node.DOCUMENT_POSITION_FOLLOWING ? 1 : -1;
        const at = leaving.getBoundingClientRect(), col = host.getBoundingClientRect();
        const box = at.width ? { left: at.left - col.left, top: at.top - col.top, width: at.width, height: at.height } : null; // none once it's closed
        return () => {
          const a = from.getBoundingClientRect(), b = into.getBoundingClientRect();
          const runs = [coming.animate([{ transform: `translateX(${side * 100}%)` }, { transform: 'none' }], SLIDE)];
          const line = into.querySelector('.q-tab__indicator');
          if (line && b.width) runs.push(line.animate([{ transform: `translateX(${a.left - b.left}px) scaleX(${a.width / b.width})` }, { transform: 'none' }], SLIDE));
          host.classList.add('pbn-dos-sliding');
          if (box) {
            leaving.classList.add('pbn-dos-leaving');
            for (const p in box) leaving.style[p] = box[p] + 'px';
            runs.push(leaving.animate([{ transform: 'none' }, { transform: `translateX(${side * -100}%)` }], { ...SLIDE, fill: 'forwards' }));
          }
          const timer = setTimeout(stopSlide, SLIDE.duration + 20);
          sliding = () => {
            clearTimeout(timer);
            runs.forEach(r => r.cancel());
            host.classList.remove('pbn-dos-sliding');
            leaving.classList.remove('pbn-dos-leaving');
            if (box) for (const p in box) leaving.style[p] = '';
          };
        };
      }
      // The same between people: the old page moves into a copy of the body that
      // slides out while the body, filled again, slides in.
      let turning = null;
      function stopTurn() { const t = turning; turning = null; t?.(); }
      function turnPage(body, side) {
        stopTurn();
        const b = body.getBoundingClientRect(), w = win.getBoundingClientRect(), scrolled = body.scrollTop;
        const page = body.cloneNode(false);
        page.append(...body.childNodes);
        page.classList.add('pbn-dos__body--leaving');
        page.inert = true;
        Object.assign(page.style, { left: b.left - w.left - win.clientLeft + 'px', top: b.top - w.top - win.clientTop + 'px', width: b.width + 'px', height: b.height + 'px' });
        win.classList.add('pbn-dos--turning');
        body.after(page);
        page.scrollTop = scrolled;
        page.animate([{ transform: 'none' }, { transform: `translateX(${side * -100}%)` }], { ...SLIDE, fill: 'forwards' });
        const come = body.animate([{ transform: `translateX(${side * 100}%)` }, { transform: 'none' }], SLIDE);
        const timer = setTimeout(stopTurn, SLIDE.duration + 20);
        turning = () => { clearTimeout(timer); come.cancel(); page.remove(); win.classList.remove('pbn-dos--turning'); };
      }
      // The docked tab with nobody in it.
      function renderNobody() {
        if (win.querySelector('.pbn-dos__nobody')) return;
        win._parts = null;
        win.querySelector('.pbn-dos__tabs').textContent = '';
        const list = c.el('button', { type: 'button', className: 'pbn-dos__btn', textContent: 'People & notes' });
        list.addEventListener('click', () => openList(list));
        win.querySelector('.pbn-dos__body').replaceChildren(
          c.el('p', { className: 'pbn-dos__empty pbn-dos__nobody', textContent: 'Nobody open. Click a name in the chat, or /look at someone.' }), list);
      }

      // ---- Pictures linked in a look. Loading one tells its site your IP
      // address and when you looked, and the writer of the look chose the
      // site, so nothing loads before a click or an "always" for that site.
      const PICS = opt('names', 'pics', true);
      const PIC_H = Math.min(1500, Math.max(100, Number(opt('names', 'picHeight', 400)) || 400));
      const PICS_KEY = 'pbn-dossier-pics'; // [site, …] whose pictures load by themselves
      const PIC_WAIT = 10000;
      const picSites = () => { const v = loadJSON(PICS_KEY, []); return Array.isArray(v) ? v : []; };
      const picOnce = new Set(), picBad = new Set(); // links shown by click / that turned out to be no pictures, until the page reloads
      // Pages that are never a plain picture.
      const NO_PIC = /(^|\.)(youtube\.com|youtu\.be|spotify\.com|soundcloud\.com|docs\.google\.com|drive\.google\.com|wikipedia\.org|philadelphiabynight\.net)$/i;
      // Imgur: a page with one picture has the same code as the picture itself.
      // An album's address doesn't say which pictures are in it.
      function imgur(u) {
        if (!/^(www\.|m\.|i\.)?imgur\.com$/i.test(u.hostname)) return '';
        if (/^\/(a|gallery|t|r|topic)\//i.test(u.pathname)) return 'This is an Imgur album, not a picture. To show here, the look needs the picture\'s own link (i.imgur.com/…).';
        const id = u.pathname.match(/^\/(?:[\w-]*-)?([a-z0-9]{5,8})(?:\.(\w+))?$/i);
        if (id) { u.hostname = 'i.imgur.com'; u.pathname = '/' + id[1] + '.' + (/^gifv?$|^mp4$/i.test(id[2] || '') ? 'gif' : id[2] || 'jpg'); }
        return '';
      }
      function picLinks(box) {
        const out = new Map();
        box.querySelectorAll('a[href]').forEach(a => {
          let u;
          try { u = new URL(a.getAttribute('href')); } catch (e) { return; }
          if (!/^https?:$/.test(u.protocol) || u.username || NO_PIC.test(u.hostname)) return;
          u.protocol = 'https:'; // the game's page only loads https pictures
          const page = imgur(u);
          if (!out.has(u.href)) out.set(u.href, { url: u.href, site: u.hostname, page, likely: /\.(jpe?g|png|gif|webp|avif|bmp)$/i.test(u.pathname) || /\b(format|fm|ext)=(jpe?g|png|webp|gif)\b/i.test(u.search) });
        });
        return [...out.values()].sort((a, b) => b.likely - a.likely).slice(0, 8);
      }
      // 'ok' with the loaded <img>, 'bad' (no picture), or 'slow' after PIC_WAIT.
      function tryPic(url) {
        return new Promise(done => {
          const img = new Image();
          const end = state => {
            clearTimeout(t);
            img.onload = img.onerror = null;
            if (state !== 'ok') img.removeAttribute('src'); // stops a download that's still going
            done({ state, img });
          };
          const t = setTimeout(() => end('slow'), PIC_WAIT);
          img.onload = () => {
            const w = img.naturalWidth, h = img.naturalHeight;
            const gone = w === 161 && h === 81 && /^https:\/\/i\.imgur\.com\//.test(url); // Imgur's "no longer available" picture
            end(w > 1 && h > 1 && !gone ? 'ok' : 'bad');
          };
          img.onerror = () => end('bad');
          img.referrerPolicy = 'no-referrer';
          img.src = url;
        });
      }
      function pictureFor(box) {
        const links = PICS ? picLinks(box) : [];
        if (!links.length) return null;
        const slot = c.el('div', { className: 'pbn-dos__pic' });
        slot.setAttribute('aria-live', 'polite');
        const always = l => {
          const cb = c.el('input', { type: 'checkbox', checked: picSites().includes(l.site) });
          cb.addEventListener('change', () => {
            const rest = picSites().filter(s => s !== l.site);
            localStorage.setItem(PICS_KEY, JSON.stringify(cb.checked ? [...rest, l.site] : rest));
            if (cb.checked && !slot.querySelector('img')) show([l]);
          });
          return c.el('label', { className: 'pbn-dos__pic-always', title: 'The site sees your IP address and when you look' }, cb, 'Always show from ' + l.site);
        };
        const note = text => c.el('span', { className: 'pbn-dos__pic-said', textContent: text });
        const offer = (l, said) => {
          const b = c.el('button', { type: 'button', className: 'pbn-dos__btn', textContent: said ? 'Try again' : l.likely ? 'Show picture' : 'Try as a picture', title: l.url });
          b.addEventListener('click', () => { picOnce.add(l.url); picBad.delete(l.url); show([l]); });
          slot.replaceChildren(...(said ? [note(said)] : []), b, always(l));
        };
        // The first of these that loads is shown.
        async function show(list) {
          slot.replaceChildren(note('Loading the picture…'));
          let slow = null;
          for (const l of list) {
            const { state, img } = await tryPic(l.url);
            if (state === 'bad') picBad.add(l.url);
            if (!slot.isConnected) return;
            if (state === 'ok') {
              img.alt = 'Picture linked in this look';
              const a = c.el('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer', title: 'Open the full picture' }, img);
              slot.replaceChildren(a, always(l));
              return;
            }
            if (state === 'slow') slow = slow || l;
          }
          if (slow) offer(slow, 'The picture took too long.');
          else next();
        }
        // Whatever goes wrong is said, however the picture was asked for, and
        // it's still said when the dossier is drawn again.
        function next() {
          const left = links.filter(l => !l.page && !picBad.has(l.url));
          const sites = picSites();
          const go = left.filter(l => picOnce.has(l.url) || sites.includes(l.site));
          const bad = links.find(l => picBad.has(l.url)), album = links.find(l => l.page);
          if (go.length) show(go);
          else if (left.length) offer(left[0]);
          else if (bad) offer(bad, "This link isn't a picture, or it no longer works.");
          else if (album) slot.replaceChildren(note(album.page));
        }
        next();
        return slot;
      }
      function renderDossier(full) {
        if (!win || win.hidden) return;
        // Tabs that turned out to be the same person ("Same person as…") merge.
        const seen = new Set(), keep = [];
        for (const t of tabs) {
          const id = index.get(t) || 'look:' + t;
          if (seen.has(id)) { if (activeTab === t) activeTab = keep.find(k => (index.get(k) || 'look:' + k) === id); continue; }
          seen.add(id);
          keep.push(t);
        }
        tabs.splice(0, tabs.length, ...keep);
        if (!tabs.length) { if (dockOn) renderNobody(); else closeDossier(); return; }
        if (!tabs.includes(activeTab)) activeTab = tabs[tabs.length - 1];

        const bar = win.querySelector('.pbn-dos__tabs');
        // Another person than before, and the whole dossier isn't just sliding in.
        const last = win._parts, at = tabs.indexOf(activeTab);
        const was = last && last.tab !== activeTab && !sliding && !document.hidden ? bar.querySelector('.pbn-dos__tab--on')?.getBoundingClientRect() : null;
        bar.textContent = '';
        for (const t of tabs) {
          const orig = tabOrig.get(t), name = displayOf(orig);
          const b = c.el('button', { type: 'button', className: 'pbn-dos__tab-btn', textContent: name, title: name === orig ? orig : name + ' — ' + orig });
          b.setAttribute('role', 'tab');
          b.setAttribute('aria-selected', String(t === activeTab));
          b.addEventListener('click', () => {
            if (Date.now() - dragAt < 300) return;
            activeTab = t;
            if (dos.folded) { dos.folded = false; saveDos(); applyLook(); }
            renderDossier(true);
          });
          const x = c.el('button', { type: 'button', className: 'pbn-dos__tab-x', textContent: '×', title: 'Close this tab' });
          x.setAttribute('aria-label', 'Close ' + name);
          x.addEventListener('click', () => closeTab(t));
          bar.append(c.el('div', { className: 'pbn-dos__tab' + (t === activeTab ? ' pbn-dos__tab--on' : '') }, b, x, t === activeTab ? c.el('i', { className: 'pbn-dos__line' }) : null));
        }
        const onTab = bar.querySelector('.pbn-dos__tab--on');
        onTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });

        const body = win.querySelector('.pbn-dos__body');
        if (was?.width) {
          const now = onTab.getBoundingClientRect();
          onTab.querySelector('.pbn-dos__line').animate([{ transform: `translateX(${was.left - now.left}px) scaleX(${was.width / now.width})` }, { transform: 'none' }], SLIDE);
          if (body.offsetWidth) turnPage(body, at >= last.at ? 1 : -1); // after closing one, its neighbour comes from where it is
        }
        const orig = tabOrig.get(activeTab);
        let P = win._parts;
        const sameTab = !full && P && P.tab === activeTab;
        if (!sameTab) {
          body.textContent = '';
          P = win._parts = { tab: activeTab, top: c.el('div'), pic: c.el('div'), who: c.el('div'), notes: c.el('div', { className: 'pbn-dos__notes' }), look: c.el('div'), html: null };
          body.append(P.top, P.pic, P.who, P.notes, P.look); // the picture floats, the rest flows around it
          body.scrollTop = 0;
        }
        P.at = at;
        // who
        const person = personOf(orig);
        const look = latestLook(orig);
        const looks = person ? person.looks : [orig];
        const edit = c.el('button', { type: 'button', className: 'pbn-dos__btn', textContent: person?.name ? 'Rename · link…' : 'Name · link…',
          title: 'Your name for them, "Same person as…", their other appearances' });
        edit.addEventListener('click', () => openEditor(edit, orig));
        const self = isSelf(orig);
        const target = self ? 'me' : targetFor(orig);
        const lookBtn = c.el('button', { type: 'button', className: 'pbn-dos__btn', textContent: 'Look', title: 'Send /look ' + target + ' now' });
        lookBtn.addEventListener('click', () => c.sendCommand('/look ' + target));
        const whisperBtn = c.el('button', { type: 'button', className: 'pbn-dos__btn', textContent: 'Whisper', title: 'Start /whisper ' + target + ' … in the command box' });
        whisperBtn.addEventListener('click', () => startWhisper(target));
        const followBtn = self ? null : c.el('button', { type: 'button', className: 'pbn-dos__btn', textContent: 'Follow', title: 'Send /follow ' + target + ' now' });
        followBtn?.addEventListener('click', () => c.sendCommand('/follow ' + target));
        const colorBtn = c.el('button', { type: 'button', className: 'pbn-dos__btn', textContent: 'Colour', title: 'Their name colour in the chat (/color)' });
        colorBtn.addEventListener('click', () => openColors(colorBtn, orig));
        if (!self && !colorName(orig)) { colorBtn.disabled = true; colorBtn.title = '/color only works on names of people you were introduced to'; }
        // The short desc is shown on its own line, so it isn't listed again.
        const display = displayOf(orig);
        // In the room right now: the desc they wear now beats the one from the last look.
        const here = self ? null : hereAs(orig);
        const descNow = here && here.desc && keyOf(here.desc) !== keyOf(here.name) ? here.desc : '';
        const shortDesc = descNow || namedLook(orig)?.sub || '';
        // Labelled, and above the other appearances, so the current one can't be mistaken for an old one.
        const label = text => c.el('span', { className: 'pbn-dos__label', textContent: text });
        const aliases = self ? ['yourself'] : looks.filter(l => keyOf(l) !== keyOf(display) && keyOf(l) !== keyOf(shortDesc));
        P.top.replaceChildren(c.el('div', { className: 'pbn-dos__top' }, c.el('div', { className: 'pbn-dos__name', textContent: display },
            here ? c.el('span', { className: 'pbn-dos__here', textContent: 'here', title: 'In the room with you right now' + (keyOf(here.name) !== keyOf(display) ? ', as ' + here.name : '') }) : null),
            c.el('div', { className: 'pbn-dos__actions' }, lookBtn, whisperBtn, followBtn, colorBtn, self ? null : edit)));
        P.who.textContent = '';
        P.who.append(...[
          self ? c.el('div', { className: 'pbn-dos__alias', textContent: 'yourself' }) : null,
          shortDesc ? c.el('div', { className: 'pbn-dos__alias' }, label(descNow ? 'Now: ' : 'At your last look: '), shortDesc) : null,
          !self && aliases.length ? c.el('div', { className: 'pbn-dos__alias' }, label('Also seen as: '), aliases.join(' · ')) : null,
        ].filter(Boolean));
        const sug = look && suggestFor(keyOf(look.as));
        if (sug) {
          const other = personOf(sug.orig);
          const who = other?.name || sug.orig;
          const yes = c.el('button', { type: 'button', className: 'pbn-dos__btn pbn-dos__btn--primary', textContent: 'Same person' });
          yes.addEventListener('click', () => linkPair(look.as, sug.orig));
          const no = c.el('button', { type: 'button', className: 'pbn-dos__btn', textContent: 'Not them' });
          no.addEventListener('click', () => { notThem(keyOf(look.as), sug.key); renderDossier(false); });
          P.who.append(c.el('div', { className: 'pbn-dos__suggest' },
            c.el('div', {}, 'Same person as ', c.el('b', { textContent: who }), '?'),
            c.el('div', { className: 'pbn-dos__suggest-why', textContent: sug.shared + ' of ' + sug.total + ' lines of their looks are identical'
              + (who !== sug.orig ? ' (last seen as ' + sug.orig + ')' : '') + '.' }),
            c.el('div', { className: 'pbn-dos__suggest-row' }, yes, no)));
        }
        // notes (left alone while you're typing in them)
        if (!sameTab || !P.notes.querySelector('textarea')) { P.notes.textContent = ''; notesSection(P.notes, orig); }
        // appearance
        const stamp = look ? look.at + '|' + look.as : 'none';
        if (P.html !== stamp) {
          P.html = stamp;
          P.pic.textContent = '';
          P.look.textContent = '';
          P.look.append(c.el('div', { className: 'pbn-tk-menu__head pbn-dos__lookhead' }, self ? 'Your look' : 'Their look',
            look ? c.el('span', { className: 'pbn-dos__when', textContent: 'seen ' + when(look.at) + (looks.length > 1 ? ' · as ' + look.as : '') }) : null));
          if (!look) {
            P.look.append(c.el('div', { className: 'pbn-dos__empty', textContent: self ? 'No look saved yet. /look me and it lands here, replacing the last one.' : 'No look saved yet. /look at them and it lands here, replacing the last one.' }));
          } else {
            const box = c.el('div', { className: 'pbn-dos__look' });
            box.append(cleanHtml(look.html));
            linkify(box);
            censorApi?.apply(box);
            const pic = pictureFor(box);
            if (pic) P.pic.append(pic);
            P.look.append(box);
          }
        }
      }

      if (CARDS) c.addStyle(String.raw`
        .chat-container [role="article"].pbn-dos-folded > :not(.pbn-dos-stub) { display: none !important; }
        .chat-container [role="article"].pbn-dos-folded { white-space: normal !important; }
        .pbn-dos-stub { margin: 0; }
        .pbn-dos-stub__btn {
          margin-left: 8px; padding: 1px 9px; cursor: pointer; vertical-align: baseline;
          background: none; color: #c4b49a; border: 1px solid #5a1212; border-radius: 4px; font: inherit; font-size: .85em;
        }
        .pbn-dos-stub__btn:hover { color: #e8ddd0; background: #5a121233; }
        #pbn-dossier {
          position: fixed; z-index: 2500; display: flex; flex-direction: column; box-sizing: border-box;
          min-width: 300px; min-height: 160px; max-width: 96vw; max-height: 94vh; overflow: hidden; resize: both;
          background: #120a0a; color: #e8ddd0; border: 1px solid #5a1212; border-radius: 6px; box-shadow: 0 10px 36px #000c;
          font-family: system-ui, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; font-size: var(--pbn-dos-size, 16px);
        }
        #pbn-dossier[hidden] { display: none; }
        #pbn-dossier.pbn-dos--serif { font-family: Georgia, 'Palatino Linotype', 'Book Antiqua', serif; }
        #pbn-dossier.pbn-dos--folded { resize: none; min-height: 0; height: auto; }
        #pbn-dossier.pbn-dos--folded .pbn-dos__body { display: none; }
        .pbn-dos__head {
          display: flex; align-items: center; gap: 8px; flex: 0 0 auto; height: 38px; padding: 0 4px 0 10px;
          cursor: move; user-select: none; touch-action: none; background: #1a0d0d; border-bottom: 1px solid #5a121299;
        }
        .pbn-dos__grip { color: #7a3a3a; font-size: 1rem; line-height: 1; }
        .pbn-dos__title { flex: 1; min-width: 0; color: #9a8a7a; font: 600 .8rem/1 system-ui, 'Segoe UI', sans-serif; letter-spacing: .14em; text-transform: uppercase; white-space: nowrap; }
        .pbn-dos__tabs { display: flex; flex: 0 0 auto; min-width: 0; overflow-x: auto; scrollbar-width: thin; scrollbar-color: #5a1212 transparent; background: #160b0b; border-bottom: 1px solid #5a1212; }
        .pbn-dos__suggest { margin: 12px 0 0; padding: 10px 12px; border: 1px solid #e0b84a66; border-radius: 5px; background: #e0b84a12; line-height: 1.45; }
        .pbn-dos__suggest b { color: #f3e6cf; }
        .pbn-dos__suggest-why { color: #9a8a7a; font-size: .9em; }
        .pbn-dos__suggest-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
        .pbn-dos__btn--primary { background: #9e2b2b; border-color: #9e2b2b; color: #f3e6cf; }
        .pbn-dos__btn--primary:hover { background: #b33434; color: #fff; }
        .pbn-dos__tab { display: flex; align-items: stretch; flex: 0 1 auto; min-width: 90px; max-width: 220px; border-right: 1px solid #5a121266; }
        .pbn-dos__tab--on { flex-shrink: 0; max-width: 260px; }
        .pbn-dos__tab--on { position: relative; background: #120a0a; }
        .pbn-dos__line { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; background: #9e2b2b; transform-origin: 0; pointer-events: none; }
        #pbn-dossier.pbn-dos--docked.pbn-dos--turning { position: relative; }
        #pbn-dossier .pbn-dos__body--leaving { position: absolute; grid-area: auto; box-sizing: border-box; }
        .pbn-dos__tab-btn {
          flex: 1; min-width: 0; padding: 9px 4px 9px 12px; border: 0; background: none; cursor: pointer; text-align: left;
          color: #9a8a7a; font: inherit; font-size: .9em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        }
        .pbn-dos__tab--on .pbn-dos__tab-btn, .pbn-dos__tab-btn:hover { color: #f3e6cf; }
        .pbn-dos__tab-x { flex: 0 0 auto; padding: 0 9px; border: 0; background: none; cursor: pointer; color: #9a8a7a; font: inherit; font-size: 1.05em; }
        .pbn-dos__tab-x:hover { color: #e07062; }
        .pbn-dos__tools { display: flex; align-items: center; flex: 0 0 auto; padding: 0 4px; gap: 1px; }
        .pbn-dos__tool {
          min-width: 32px; height: 32px; padding: 0 6px; border: 0; border-radius: 4px; background: none; cursor: pointer;
          color: #c4b49a; font: 600 .9rem/1 system-ui, 'Segoe UI', sans-serif;
        }
        .pbn-dos__tool:hover { color: #f3e6cf; background: #5a121244; }
        .pbn-dos__tool:focus-visible, .pbn-dos__tab-btn:focus-visible, .pbn-dos__tab-x:focus-visible { outline: 2px solid #e0b84a; outline-offset: -2px; }
        .pbn-dos__body { flex: 1; min-height: 0; overflow-y: auto; scrollbar-color: #5a1212 transparent; padding: 14px 18px 18px; line-height: 1.6; }
        .pbn-dos__top { display: flex; align-items: flex-start; gap: 10px; }
        .pbn-dos__actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; flex: 0 1 auto; }
        .pbn-dos__name { flex: 1; color: #f3e6cf; font-size: 1.35em; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
        .pbn-dos__btn {
          flex: 0 0 auto; padding: 4px 11px; cursor: pointer; background: none; color: #c4b49a;
          border: 1px solid #9e2b2b80; border-radius: 4px; font: inherit; font-size: .85em;
        }
        .pbn-dos__btn:hover { color: #e8ddd0; background: #5a121233; }
        .pbn-dos__here {
          display: inline-block; margin-left: 10px; padding: 1px 9px; vertical-align: middle; border: 1px solid #5fd38a88; border-radius: 999px;
          color: #8fe0aa; font-size: .62em; font-weight: normal; letter-spacing: .5px; text-transform: uppercase;
        }
        .pbn-dos__here::before { content: '● '; }
        .pbn-dos__label { font-style: normal; color: #7d6f62; }
        .pbn-dos__alias { margin-top: 3px; color: #9a8a7a; font-size: .9em; font-style: italic; overflow-wrap: anywhere; }
        #pbn-dossier .pbn-tk-menu__head {
          display: flex; justify-content: space-between; gap: 10px; margin: 18px 0 8px; padding: 0 0 4px;
          border-bottom: 1px solid #5a121266; color: #9a8a7a; font-size: .75em; letter-spacing: .8px; text-transform: uppercase;
        }
        .pbn-dos__when { text-transform: none; letter-spacing: 0; font-size: 1.15em; font-style: italic; }
        #pbn-dossier .pbn-tk-menu__item { padding: 6px 0; font-size: 1em; }
        #pbn-dossier .pbn-nm-notes, #pbn-dossier .pbn-nm-notes-edit { margin: 0 0 6px; width: 100%; max-height: none; font-family: inherit; font-size: 1em; }
        #pbn-dossier .pbn-nm-notes { width: auto; overflow: visible; } /* runs around the picture */
        #pbn-dossier .pbn-dos__notes > div:has(textarea) { display: flow-root; }
        #pbn-dossier .pbn-dos__notes .pbn-tk-menu__item { width: auto; }
        #pbn-dossier .pbn-nm-notes-bar { padding: 0 0 6px; }
        /* Docked in the side panel: people and tools share one row. */
        #pbn-dossier.pbn-dos--docked {
          position: static; display: none; flex: ${isEnabled('layout-lock') || legacyState('layout-lock') === 'running' ? '1 1 0' : '1 0 auto' /* the page scrolls, so as tall as it needs */}; min-width: 0; min-height: 0; max-width: none; max-height: none;
          resize: none; border: 0; border-radius: 0; box-shadow: none;
        }
        :is(.pbn-dos-dockon > #pbn-dossier.pbn-dos--docked, #pbn-dossier.pbn-dos--docked.pbn-dos-leaving) {
          display: grid; grid-template: 'people tools' auto 'body body' minmax(0, 1fr) / minmax(0, 1fr) auto;
        }
        .pbn-dos--docked .pbn-dos__head { grid-area: tools; height: auto; padding: 0 2px; cursor: default; touch-action: auto; border-bottom: 1px solid #5a1212; }
        .pbn-dos--docked :is(.pbn-dos__grip, .pbn-dos__title, .pbn-dos__fold, .pbn-dos__close) { display: none; }
        .pbn-dos--docked .pbn-dos__tabs { grid-area: people; }
        .pbn-dos--docked .pbn-dos__body { grid-area: body; padding: 10px 12px 14px; }
        .pbn-dos--docked .pbn-dos__top { flex-wrap: wrap; gap: 6px 10px; }
        .pbn-dos--docked .pbn-dos__name { flex: 1 1 auto; }
        .pbn-dos__dock svg { display: block; }
        @media (max-width: 1023.98px) { .pbn-dos__dock { display: none; } }
        body:not(.pbn-shot) .pbn-dos-dockon > .opt-container:not(.pbn-dos-leaving) { display: none !important; }
        /* Going to or from the dossier: what leaves slides out over what comes in, inside the column. */
        .pbn-dos-sliding { position: relative; overflow-x: clip; }
        .pbn-dos-sliding > :is(.opt-container, #pbn-dossier).pbn-dos-leaving { position: absolute !important; grid-area: auto !important; margin: 0 !important; z-index: 1; pointer-events: none; }
        .pbn-dos-sliding > .opt-container:not(.pbn-dos-leaving) .q-panel { transition: none !important; transform: none !important; }
        .pbn-dos-sliding > .opt-container:not(.pbn-dos-leaving) .q-panel[class*="-leave-"] { display: none !important; }
        .q-tabs:has(.pbn-dos-dtab) .q-tab { padding: 0 8px; } /* four fit in a narrow column */
        .pbn-dos-dockon > .q-tabs .q-tab--active:not(.pbn-dos-dtab) { color: #7a6a5a; opacity: .85; box-shadow: none; }
        .pbn-dos-dockon > .q-tabs .q-tab--active:not(.pbn-dos-dtab) .q-tab__indicator { opacity: 0; }
        /* Never wider than the panel, taller than the limit, or blown up; never cropped. */
        /* On the right under the buttons, half the panel at most; below each other where that's too narrow.
           The line under the picture doesn't count for its width. */
        .pbn-dos__body { container: pbn-dos / inline-size; }
        .pbn-dos__pic { display: flow-root; position: relative; margin: 8px 0 10px; background: #120a0a; }
        .pbn-dos__pic:empty { display: none; }
        @container pbn-dos (min-width: 430px) {
          .pbn-dos__pic { float: right; max-width: 50%; box-sizing: border-box; margin: 10px 0 8px; padding-left: 16px; }
          .pbn-dos__pic:has(img) .pbn-dos__pic-always { width: 0; min-width: 100%; }
        }
        .pbn-dos__pic a { display: block; width: fit-content; max-width: 100%; margin: 0 auto 6px; line-height: 0; }
        .pbn-dos__pic .pbn-dos__btn { margin: 0 12px 6px 0; }
        .pbn-dos__pic img { max-width: 100%; max-height: ${PIC_H}px; width: auto; height: auto; border-radius: 4px; }
        .pbn-dos__pic-always { display: inline-flex; align-items: center; gap: 7px; color: #9a8a7a; font-size: .9em; cursor: pointer; overflow-wrap: anywhere; }
        .pbn-dos__pic-always input { accent-color: #9e2b2b; width: 16px; height: 16px; margin: 0; }
        .pbn-dos__pic-said { display: block; margin: 0 0 8px; padding: 7px 12px; border-left: 3px solid #e0b84a; background: #e0b84a12; color: #e8d3a8; }
        .pbn-dos__look { overflow-wrap: anywhere; }
        .pbn-dos__look p { margin: 0 0 .7em; }
        .pbn-dos__look strong { font-weight: 600; }
        .pbn-dos__look a { color: #e0b84a; }
        .pbn-dos__look .look-equipment, .pbn-dos__look .look-political { margin-top: .6em; padding-top: .5em; border-top: 1px dotted #5a121299; }
        .pbn-dos__look .look-label { color: #9a8a7a; }
        .pbn-dos__empty { color: #9a8a7a; font-style: italic; }
      `);

      // ---- The people in the room right now (c.roomPeople: name and short
      // desc only, never the ID). Their names count as seen, so they match in
      // [SYSTEM] lines and screenshot mode before they've said anything; a
      // name shown with its desc is linked like a look that shows both; and
      // the dossier shows who's here and how they look right now.
      const hereNow = new Map(); // look key -> { name, desc }
      let roomSig = null;
      function syncRoom() {
        const r = c.roomPeople();
        if (!r) return;
        const sig = r.room + '\n' + r.people.map(p => p.name + '\t' + p.desc).join('\n');
        if (sig === roomSig) return;
        roomSig = sig;
        const before = new Set(hereNow.keys());
        hereNow.clear();
        let fresh = false;
        for (const p of r.people) {
          if (isMe(p.name)) continue;
          const k = keyOf(p.name);
          hereNow.set(k, p);
          if (!seenNames.has(k)) { seenNames.set(k, p.name); fresh = true; }
          if (!before.has(k)) seenAt.set(k, ++seenTick); // they're here under this name, so Look/Whisper use it
          if (p.desc && keyOf(p.desc) !== k && bookCharReady()) autoLink(p.name, p.desc);
        }
        if (fresh) { const cont = document.querySelector(CHAT); if (cont) processRow(cont); }
        renderDossier(false);
      }
      const hereAs = orig => (personOf(orig)?.looks || [orig]).map(l => hereNow.get(keyOf(l))).find(Boolean) || null;

      namesApi = {
        // For the Who's Here list.
        isMe: orig => isMe(orig),
        labelFor(orig) {
          if (shot) { const a = anonFor(orig); return { text: a.label, color: a.color, anon: true }; }
          const e = personOf(orig);
          const mine = !!e?.name && view === 'mine' && !e.off;
          return { text: mine ? e.name : orig, mine, noted: !!e?.notes && !mine };
        },
        open(trigger, orig) { if (CARDS) openDossier(orig); else openEditor(trigger, orig); },
        openQuick,
        censor: el => censorApi?.apply(el),
        openList,
        toggleView,
        showingMine: () => view === 'mine',
        shotOn: () => shot,
        toggleShot: () => setShot(!shot),
        // Save Log: restores the game text in a copy of a message, or with
        // withNames writes your names into it.
        prepareLogCopy(root, withNames) {
          root.querySelectorAll('.pbn-dos-stub').forEach(n => n.remove()); // folded-look line (DOM fallback only)
          root.querySelectorAll(`.${NM}[data-pbn-nm-orig]`).forEach(s => { s.textContent = s.dataset.pbnNmOrig; });
          if (!withNames) return;
          process(root);
          root.querySelectorAll('.' + NM).forEach(s => render(s, true));
        },
        writesMine: () => opt('names', 'log', 'game') === 'mine' && Object.values(book).some(e => e.name),
      };

      let tick = null;
      c.onRoute(c.isPlay, () => {
        loadBook();
        const run = () => {
          syncChar();
          syncLookHook();
          syncContainer();
          syncIdentities();
          syncDock();
          syncRoom();
        };
        run();
        tick = setInterval(run, 1000);
        document.addEventListener('click', onChatClick);
        document.addEventListener('contextmenu', onChatContext);
        window.addEventListener('storage', onStorage);
        window.addEventListener('resize', placeDossier);
      }, () => {
        closeDossier();
        stopSlide();
        dockedIn?.classList.remove('pbn-dos-dockon');
        dockTab?.remove();
        dockedIn = dockTab = null;
        if (win) { document.body.append(win); applyLook(); }
        unhookLooks();
        document.removeEventListener('contextmenu', onChatContext);
        window.removeEventListener('resize', placeDossier);
        clearInterval(tick);
        idSocket?.off('mention-identities', onIdentities);
        idSocket = null;
        hereNow.clear(); roomSig = null;
        if (observer) observer.disconnect();
        if (typingObserver) typingObserver.disconnect();
        observer = null; container = null; typingObserver = null; column = null;
        document.removeEventListener('click', onChatClick);
        window.removeEventListener('storage', onStorage);
      });
    },
  });

  // ==========================================================================
  // MODULE: Who's Here
  // ==========================================================================

  defineModule({
    id: 'presence',
    name: "Who's Here",
    description: 'Puts the people in the room into the game\'s "You are not alone here." line above the chat. Arrivals light up; people who leave fade out.',
    note: 'The same people /look shows you, so anyone hidden stays hidden. Click someone for their dossier; right-click for Look, Whisper, Follow and Colour.',
    settings: [
      { key: 'rows', label: 'Rows shown before the list scrolls', type: 'number', default: 2, min: 1, max: 10 },
    ],
    start(c) {
      const STATE_KEY = 'pbn-presence'; // { open }
      const ROWS = Math.min(10, Math.max(1, Math.round(Number(opt('presence', 'rows', 2))) || 2));
      const DENSE = 10; // more people than this: smaller names
      const BAR = '.room-presence-bar';
      const NEW_MS = 12000;  // how long an arrival stays lit
      const GONE_MS = 8000;  // how long someone who left stays, faded
      const keyOf = s => String(s || '').replace(/\s+/g, ' ').trim().replace(/^\*+|\*+$/g, '').trim().toLowerCase();
      let open = true;
      try { open = JSON.parse(localStorage.getItem(STATE_KEY) || '{}')?.open !== false; } catch (e) { /* default */ }

      // Names and descs only, from c.roomPeople() (which never hands out the
      // occupants' IDs). A person is who the game shows: a new desc or name is
      // someone leaving and someone arriving, as it is for your character.
      const shown = new Map(); // look key -> { name, desc, el, since, goneAt, sig }
      let room = null, box = null, toggle = null, list = null, timer = null, pingT = null;

      function build() {
        toggle = c.el('button', { type: 'button', className: 'pbn-who__toggle' });
        toggle.addEventListener('click', () => {
          open = !open;
          try { localStorage.setItem(STATE_KEY, JSON.stringify({ open })); } catch (e) { /* session only */ }
          render();
        });
        list = c.el('div', { className: 'pbn-who__list' });
        list.setAttribute('role', 'list');
        list.setAttribute('aria-label', "Who's here");
        list.addEventListener('click', e => {
          const p = e.target.closest('.pbn-who__p');
          if (p && namesApi) namesApi.open(p, p.dataset.pbnWho);
        });
        list.addEventListener('contextmenu', e => {
          const p = e.target.closest('.pbn-who__p');
          if (!p || !namesApi) return;
          e.preventDefault();
          namesApi.openQuick(p, p.dataset.pbnWho);
        });
        // The game's bar announces itself to screen readers; the list doesn't.
        box = c.el('div', { className: 'pbn-who' }, toggle, list);
        box.setAttribute('aria-live', 'off');
      }
      const isMe = n => keyOf(n) === keyOf(c.getCharName()) || !!namesApi?.isMe(n);

      function tick() {
        const bar = document.querySelector(BAR);
        if (!bar) return;
        // Right after a reload the room can be known before your character
        // is; drawing then would list you for a moment.
        if (!c.findPlayInstance()?.proxy?.character?.name) return;
        const r = c.roomPeople();
        if (!r) return;
        // Only now that there's a list to show: no blank button if it can't be read.
        if (!box) build();
        if (box.parentElement !== bar) bar.append(box);
        const now = Date.now();
        // Walking in (or loading the page): whoever is already there isn't news.
        const quiet = r.room !== room;
        if (quiet) { room = r.room; shown.forEach(s => s.el.remove()); shown.clear(); }
        const live = new Set();
        let arrived = false;
        for (const p of r.people) {
          if (isMe(p.name)) continue;
          const k = keyOf(p.name);
          live.add(k);
          let s = shown.get(k);
          if (!s) {
            const el = c.el('button', { type: 'button', className: 'pbn-who__p' });
            el.setAttribute('role', 'listitem');
            s = { el, since: quiet ? 0 : now, goneAt: 0, sig: '' };
            shown.set(k, s);
            if (!quiet) arrived = true;
          } else if (s.goneAt) { s.goneAt = 0; s.since = now; arrived = true; } // back again
          s.name = p.name;
          s.desc = p.desc;
        }
        for (const [k, s] of shown) {
          if (live.has(k)) continue;
          if (!s.goneAt) s.goneAt = now;
          else if (now - s.goneAt > GONE_MS) { s.el.remove(); shown.delete(k); }
        }
        if (arrived && !open) {
          toggle.classList.add('pbn-who__toggle--ping');
          clearTimeout(pingT);
          pingT = setTimeout(() => toggle?.classList.remove('pbn-who__toggle--ping'), 3200);
        }
        render(live.size);
      }

      function render(count = [...shown.values()].filter(s => !s.goneAt).length) {
        if (!box) return;
        const now = Date.now();
        const label = count + ' here ' + (open ? '▾' : '▸');
        if (toggle.textContent !== label) toggle.textContent = label;
        toggle.title = open ? 'Hide the list' : "Show who's here";
        toggle.setAttribute('aria-expanded', String(open));
        list.hidden = !open || !shown.size;
        if (list.hidden) return;
        // A crowd (a hosted Elysium) gets smaller names, and the list never
        // grows past ROWS rows: the rest scrolls.
        const dense = count > DENSE;
        if (list.classList.contains('pbn-who__list--dense') !== dense) { list.classList.toggle('pbn-who__list--dense', dense); list.style.maxHeight = ''; }
        let prev = null;
        for (const s of shown.values()) {
          // Kept in the order people turned up; someone who left keeps their place until they fade.
          if (s.el.parentElement !== list || s.el.previousElementSibling !== prev) (prev ? prev.after(s.el) : list.prepend(s.el));
          prev = s.el;
          const lab = namesApi ? namesApi.labelFor(s.name) : { text: s.name };
          const stranger = !s.desc || keyOf(s.desc) === keyOf(s.name);
          const fresh = s.since && now - s.since < NEW_MS;
          const sig = [lab.text, lab.color, lab.mine, lab.noted, stranger, fresh, !!s.goneAt, s.desc].join('|');
          if (s.sig === sig) continue;
          s.sig = sig;
          const el = s.el;
          el.dataset.pbnWho = s.name;
          el.textContent = lab.text;
          el.className = 'pbn-who__p' + (lab.anon ? ' pbn-who__p--anon' : (stranger ? ' pbn-who__p--stranger' : '') + (lab.mine ? ' pbn-who__p--mine' : '') + (lab.noted ? ' pbn-who__p--noted' : ''))
            + (fresh ? ' pbn-who__p--new' : '') + (s.goneAt ? ' pbn-who__p--gone' : '');
          if (lab.anon) el.style.setProperty('--pbn-anon', lab.color); else el.style.removeProperty('--pbn-anon');
          el.title = lab.anon ? '' : [
            lab.text !== s.name ? lab.text + '\nThe game shows: ' + s.name : s.name, // in full, since long ones are cut off
            stranger ? '' : s.desc,
            s.goneAt ? 'Just left' : fresh ? 'Just arrived' : '',
            namesApi ? 'Click for their dossier · right-click for Look, Whisper, Follow, Colour' : '',
          ].filter(Boolean).join('\n');
          if (!lab.anon) namesApi?.censor(el);
        }
        // Rows measured off a real name, so it fits the game's font size.
        if (!list.style.maxHeight && prev) {
          const h = prev.offsetHeight, cs = getComputedStyle(list);
          const gap = parseFloat(cs.rowGap) || 0, pad = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
          if (h) list.style.maxHeight = Math.ceil(ROWS * h + (ROWS - 1) * gap + pad + 1) + 'px';
        }
      }

      c.addStyle(String.raw`
        /* Vue rewrites the bar's class attribute whenever "alone"/"not alone"
           flips, so the bar is picked out by what it holds, not by a class. */
        .room-presence-bar:has(> .pbn-who) { display: flex !important; flex-wrap: wrap !important; align-items: center; row-gap: 2px; }
        .room-presence-bar:has(> .pbn-who) > :not(.pbn-who) { flex: none; }
        .pbn-who { display: contents; }
        .pbn-who__toggle {
          flex: none; white-space: nowrap; margin-left: 10px; padding: 1px 11px; cursor: pointer; background: none; color: #c4b49a;
          border: 1px solid #6b5836; border-radius: 999px; font: inherit; font-size: .95rem; line-height: 1.5;
        }
        .pbn-who__toggle:hover, .pbn-who__toggle:focus-visible { color: #f3e6cf; border-color: #e0b84a; outline: none; }
        .pbn-who__toggle--ping { color: #f3e6cf; border-color: #e0b84a; animation: pbn-who-ping 1s ease-in-out 3; }
        @keyframes pbn-who-ping { 50% { box-shadow: 0 0 0 3px #e0b84a55, 0 0 12px #e0b84a88; } }
        .pbn-who__list {
          display: flex; flex-wrap: wrap; gap: 6px; flex: 1 0 100%; box-sizing: border-box;
          overflow-y: auto; padding: 6px 2px 4px; scrollbar-width: thin;
        }
        .pbn-who__list[hidden] { display: none; }
        /* Long names and aliases are cut off (the full text is in the tooltip);
           a name never shrinks to fit the rest of a row, it moves to the next. */
        .pbn-who__p {
          flex: 0 0 auto; max-width: min(18em, 100%); box-sizing: border-box; padding: 3px 12px; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
          background: #1a0d0d; color: #e8ddd0; border: 1px solid #5a121299; border-radius: 999px;
          font: inherit; font-size: 1rem; line-height: 1.45; text-align: left;
          transition: opacity .8s, border-color .4s, box-shadow .6s;
        }
        .pbn-who__list--dense { gap: 4px; }
        .pbn-who__list--dense .pbn-who__p { max-width: min(13em, 100%); padding: 1px 9px; font-size: .92rem; }
        .pbn-who__p:hover, .pbn-who__p:focus-visible { border-color: #e0b84a; outline: none; background: #2a1414; }
        .pbn-who__p--stranger { color: #c4b49a; font-style: italic; }
        .pbn-who__p--mine { color: #f3e6cf; }
        .pbn-who__p--mine::after { content: ' ✦'; color: #e0b84a; font-size: .75em; font-style: normal; }
        .pbn-who__p--noted { text-decoration: underline dotted #9a8a7a; text-underline-offset: 3px; }
        .pbn-who__p--new { border-color: #e0b84a; box-shadow: 0 0 0 1px #e0b84a55, 0 0 12px #e0b84a44; animation: pbn-who-in .6s ease-out; }
        @keyframes pbn-who-in { from { opacity: 0; transform: translateY(-4px) scale(.94); } }
        .pbn-who__p--gone { opacity: .4; text-decoration: line-through; border-style: dashed; box-shadow: none; }
        .pbn-who__p--anon { color: var(--pbn-anon) !important; font-weight: bold; font-style: normal; }
        @media (prefers-reduced-motion: reduce) { .pbn-who__p, .pbn-who__toggle { animation: none !important; transition: none !important; } }
      `);

      c.onRoute(c.isPlay, () => {
        tick();
        timer = setInterval(tick, 400);
      }, () => {
        clearInterval(timer);
        clearTimeout(pingT);
        box?.remove();
        box = toggle = list = null;
        shown.clear();
        room = null;
      });
    },
  });

  // ==========================================================================
  // MODULE: Word Highlights
  // ==========================================================================

  let wordsApi = null;

  defineModule({
    id: 'words',
    name: 'Word Highlights',
    description: 'Marks words you choose, like garlic or cross, the way the game marks your name, but in a colour of your own.',
    note: 'Open it with Word highlights in the toolkit\'s part of the Settings tab. Words can be for one character or all of them.',
    settings: [
      { key: 'row', label: 'Tint the whole message too', type: 'toggle', default: true },
    ],
    actions: [{ label: 'Choose words…', run: () => wordsApi?.open() }],
    start(c) {
      const KEY = 'pbn-word-highlights'; // [{ id, words: 'garlic, cross*', color, char: '' (all) or a name }]
      const TINT = opt('words', 'row', true);
      const CHAT = '.chat-container', ROW = '[role="article"]';
      // name -> [label, word colour, message tint]. Not gold or red: those are the game's own.
      const COLORS = {
        teal: ['Teal', '#7fe8d6', '#14857a'], green: ['Green', '#a8e67c', '#43801f'], blue: ['Blue', '#93c8ff', '#2460a8'],
        violet: ['Violet', '#d4b0ff', '#6236a8'], pink: ['Pink', '#ffa6d0', '#a32868'], white: ['White', '#ffffff', '#6d7a8c'],
      };
      const load = () => {
        try {
          const v = JSON.parse(localStorage.getItem(KEY) || '[]');
          return (Array.isArray(v) ? v : []).filter(e => e && typeof e.words === 'string')
            .map(e => ({ id: String(e.id || ''), words: e.words, color: COLORS[e.color] ? e.color : 'teal', char: typeof e.char === 'string' ? e.char : '' }));
        } catch (e) { return []; }
      };
      let entries = load();

      // ---- Matching: whole words like the game's name highlight, any case.
      // * stands for more letters ("cross*": cross, crosses, crossing).
      const L = '\\p{L}\\p{N}\\p{M}';
      const splitWords = s => s.split(',').map(w => w.replace(/\s+/g, ' ').trim()).filter(Boolean);
      const usable = w => (w.match(/[\p{L}\p{N}]/gu) || []).length >= 2; // a lone * or letter would mark half the chat
      function reOf(entry) {
        const words = splitWords(entry.words).filter(usable).sort((a, b) => b.length - a.length);
        if (!words.length) return null;
        const src = words.map(w => w.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+').replace(/['’]/g, "['’]").replace(/\*+/g, `[${L}'’-]*`)).join('|');
        try { return new RegExp(`(?<![${L}])(?:${src})(?![${L}])`, 'giu'); } catch (e) { return null; }
      }
      let me = null, active = []; // active: [{ id, color, re }] for this character
      function compile() {
        active = entries.filter(e => !e.char || e.char === me).map(e => ({ id: e.id, color: e.color, re: reOf(e) })).filter(e => e.re);
      }

      // Who's speaking doesn't count, only what is said and done: a Mr. Cross
      // would light up every line. The toolkit's own bits don't either.
      const SKIP = '[class*="chat-name"], .emote-from, .whisper-from, .pbn-dos-stub, button';
      function hitsIn(root) {
        if (!active.length) return [];
        const nodes = [];
        let text = '';
        const walk = n => {
          if (n.nodeType === 3) { nodes.push([n, text.length]); text += n.nodeValue; return; }
          if (n.nodeType !== 1) return;
          if (n !== root && n.matches(SKIP)) { text += '\n'; return; }
          const block = /^(BR|P|DIV|LI)$/.test(n.nodeName);
          if (block) text += '\n';
          n.childNodes.forEach(walk);
          if (block) text += '\n';
        };
        walk(root);
        const at = (pos, end) => { // the text node at a place in the joined text
          for (let i = nodes.length - 1; i >= 0; i--) if (end ? nodes[i][1] < pos : nodes[i][1] <= pos) return [nodes[i][0], Math.min(pos - nodes[i][1], nodes[i][0].length)];
          return null;
        };
        const out = [];
        for (const a of active) for (const m of text.matchAll(a.re)) {
          const s = at(m.index, false), e = at(m.index + m[0].length, true);
          if (!s || !e) continue;
          const range = document.createRange();
          range.setStart(...s); range.setEnd(...e);
          out.push({ id: a.id, color: a.color, range });
        }
        return out;
      }

      // Your own lines are left out, as with the game's highlight. The rows on
      // screen are the open tab's messages in order, which say if they're yours.
      function ownRows() {
        const own = new Set();
        try {
          const list = c.findPlayInstance()?.proxy?.activeMessages;
          const rows = document.querySelectorAll(`${CHAT} ${ROW}`);
          if (Array.isArray(list) && list.length === rows.length) list.forEach((m, i) => { if (m?.isSelf === true || m?.from === 'You') own.add(rows[i]); });
        } catch (e) { /* by the name shown, see isOwn */ }
        return own;
      }
      function isOwn(row, own) {
        if (own.has(row)) return true;
        if (/^\s*You\b/.test(row.querySelector('.whisper-from')?.textContent || '')) return true;
        const who = row.querySelector('[class*="chat-name"]');
        if (!who) return false;
        const name = (who.querySelector('.pbn-nm')?.dataset.pbnNmOrig || who.textContent).replace(/\s+/g, ' ').trim();
        return !!me && name.toLowerCase() === me.toLowerCase() || !!namesApi?.isMe(name);
      }

      // ---- Showing them. The words are painted with the CSS Custom Highlight
      // API, like the chat search, so messages stay as the game wrote them.
      const canPaint = typeof Highlight === 'function' && !!(window.CSS && CSS.highlights);
      const found = new Map(); // message, look or room description -> its hits
      function paint() {
        for (const el of found.keys()) if (!el.isConnected) found.delete(el);
        if (canPaint) {
          const by = {};
          for (const hits of found.values()) for (const h of hits) (by[h.color] ||= []).push(h.range);
          for (const k of Object.keys(COLORS)) {
            if (!by[k]) { CSS.highlights.delete('pbn-wh-' + k); continue; }
            const hl = new Highlight(...by[k]);
            hl.priority = -1; // the chat search goes on top
            CSS.highlights.set('pbn-wh-' + k, hl);
          }
        }
        countUi?.();
      }
      function scanRow(row, own) {
        let hits = active.length ? hitsIn(row) : [];
        if (hits.length && isOwn(row, own)) hits = [];
        if (hits.length) found.set(row, hits); else found.delete(row);
        const color = TINT && hits.length ? hits[0].color : '';
        if ((row.dataset.pbnWh || '') !== color) { if (color) row.dataset.pbnWh = color; else delete row.dataset.pbnWh; }
      }
      function scanAll() {
        const own = ownRows();
        document.querySelectorAll(`${CHAT} ${ROW}`).forEach(r => scanRow(r, own));
        others.clear();
        scanOthers();
        paint();
      }
      // Looks in the dossier and the room description, checked when their text changes.
      const others = new Map(); // element -> the text last scanned
      function scanOthers() {
        let changed = false;
        for (const el of others.keys()) if (!el.isConnected) { others.delete(el); changed = true; }
        document.querySelectorAll('#pbn-dossier .pbn-dos__look, .room-description').forEach(el => {
          const t = el.textContent;
          if (others.get(el) === t) return;
          others.set(el, t);
          const hits = hitsIn(el);
          if (hits.length) found.set(el, hits); else found.delete(el);
          changed = true;
        });
        return changed;
      }

      let chat = null, observer = null, timer = null;
      const dirty = new Set();
      let queued = 0;
      function flush() {
        queued = 0;
        const own = ownRows();
        dirty.forEach(r => { if (r.isConnected) scanRow(r, own); });
        dirty.clear();
        paint();
      }
      function onMutate(ms) {
        for (const m of ms) {
          const t = m.target.nodeType === 1 ? m.target : m.target.parentElement;
          const row = t?.closest(ROW);
          if (row) { dirty.add(row); continue; }
          m.addedNodes.forEach(n => { if (n.nodeType === 1) (n.matches(ROW) ? [n] : n.querySelectorAll(ROW)).forEach(r => dirty.add(r)); });
        }
        if (!queued) queued = setTimeout(flush, 40); // after the other modules have had their turn
      }
      function tick() {
        const name = c.getCharName();
        const cont = document.querySelector(CHAT);
        const fresh = cont !== chat;
        if (fresh) {
          observer?.disconnect();
          chat = cont;
          if (cont) { observer = new MutationObserver(onMutate); observer.observe(cont, { childList: true, subtree: true, characterData: true }); }
        }
        if (name && name !== me) { me = name; compile(); scanAll(); } else if (fresh) scanAll(); else if (scanOthers()) paint();
      }
      function reread() { entries = load(); compile(); scanAll(); }
      const onStorage = e => { if (e.key === KEY && !panel) reread(); };

      // ---- The editor. Everything applies while you type.
      let panel = null, countUi = null;
      function commit() {
        try { localStorage.setItem(KEY, JSON.stringify(entries.filter(e => splitWords(e.words).length))); } catch (e) { /* this session only */ }
        compile();
        scanAll();
      }
      const newEntry = () => {
        const used = entries.map(e => e.color);
        return { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), words: '', color: Object.keys(COLORS).find(k => !used.includes(k)) || 'teal', char: me || '' };
      };
      function open() {
        if (panel) return;
        entries = load();
        if (!entries.some(e => !e.char || e.char === me)) entries.push(newEntry());
        const list = c.el('div', { className: 'pbn-wh__list' });
        let later = null;
        const change = () => { clearTimeout(later); later = setTimeout(commit, 200); };
        const line = e => {
          const input = c.el('input', { type: 'text', className: 'pbn-wh__words', value: e.words, placeholder: 'garlic, cross*, holy water', spellcheck: false });
          input.setAttribute('aria-label', 'Words to highlight, separated by commas');
          const note = c.el('span', { className: 'pbn-wh__note' });
          const swatches = c.el('span', { className: 'pbn-wh__colors' });
          swatches.setAttribute('role', 'radiogroup'); swatches.setAttribute('aria-label', 'Colour');
          const pick = () => {
            swatches.childNodes.forEach(b => b.setAttribute('aria-checked', String(b.dataset.color === e.color)));
            input.style.color = COLORS[e.color][1];
          };
          for (const [k, [label, col]] of Object.entries(COLORS)) {
            const b = c.el('button', { type: 'button', className: 'pbn-wh__color', title: label });
            b.dataset.color = k; b.style.setProperty('--c', col);
            b.setAttribute('role', 'radio'); b.setAttribute('aria-label', label);
            b.addEventListener('click', () => { e.color = k; pick(); change(); });
            swatches.append(b);
          }
          pick();
          const names = [...new Set([me, e.char].filter(Boolean))];
          const who = c.el('select', { className: 'pbn-wh__who' }, c.el('option', { value: '', textContent: 'All my characters' }),
            ...names.map(n => c.el('option', { value: n, textContent: 'Only ' + n })));
          who.value = e.char;
          who.setAttribute('aria-label', 'For which character');
          who.addEventListener('change', () => { e.char = who.value; change(); });
          const del = c.el('button', { type: 'button', className: 'pbn-wh__del', textContent: '×', title: 'Remove these words' });
          del.setAttribute('aria-label', 'Remove these words');
          const row = c.el('div', { className: 'pbn-wh__entry' }, c.el('div', { className: 'pbn-wh__line' }, input, del), c.el('div', { className: 'pbn-wh__line' }, swatches, who, note));
          del.addEventListener('click', () => { entries = entries.filter(x => x !== e); row.remove(); clearTimeout(later); commit(); });
          input.addEventListener('input', () => { e.words = input.value; change(); });
          row._count = () => {
            const words = splitWords(e.words), bad = words.filter(w => !usable(w));
            const n = [...found].filter(([el, hits]) => el.matches(ROW) && hits.some(h => h.id === e.id)).length;
            note.classList.toggle('pbn-wh__note--bad', bad.length > 0);
            note.textContent = !words.length ? '' : bad.length ? `“${bad[0]}” is too short` : e.char && e.char !== me ? '' : n === 1 ? 'in 1 message now' : `in ${n} messages now`;
          };
          return row;
        };
        const mine = entries.filter(e => !e.char || e.char === me), rest = entries.filter(e => e.char && e.char !== me);
        list.append(...mine.map(line));
        const add = c.el('button', { type: 'button', className: 'pbn-wh__btn', textContent: '+ More words in another colour' });
        add.addEventListener('click', () => { const e = newEntry(); entries.push(e); const l = line(e); list.append(l); l.querySelector('input').focus(); });
        const x = c.el('button', { type: 'button', className: 'pbn-wh__x', textContent: '×', title: 'Close (Esc)' });
        x.setAttribute('aria-label', 'Close');
        const done = c.el('button', { type: 'button', className: 'pbn-wh__btn pbn-wh__btn--primary', textContent: 'Done' });
        const restList = c.el('div', { className: 'pbn-wh__list' }, ...rest.map(line));
        const box = c.el('div', { className: 'pbn-wh__box' },
          c.el('div', { className: 'pbn-wh__head' }, c.el('span', { className: 'pbn-wh__title', textContent: 'Word highlights' }), x),
          c.el('div', { className: 'pbn-wh__body' },
            c.el('p', { className: 'pbn-wh__intro', textContent: 'Words to mark in the chat, in dossiers and in the room description. Separate them with commas.' }),
            list, add,
            rest.length ? c.el('details', { className: 'pbn-wh__rest' }, c.el('summary', { textContent: `Other characters (${rest.length})` }), restList) : null,
            c.el('p', { className: 'pbn-wh__hint' }, 'Whole words only: ', c.el('b', { textContent: 'cross' }), ' leaves crosses and across alone. A ', c.el('b', { textContent: '*' }), ' stands for more letters, so ',
              c.el('b', { textContent: 'cross*' }), ' finds cross, crosses and crossing. Your own lines are left out.')),
          c.el('div', { className: 'pbn-wh__foot' }, done));
        box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Word highlights');
        panel = c.el('div', { id: 'pbn-wh-panel' }, box);
        const close = () => {
          clearTimeout(later);
          document.removeEventListener('keydown', onKey, true);
          panel.remove(); panel = null; countUi = null;
          commit();
          entries = load();
        };
        const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
        x.addEventListener('click', close); done.addEventListener('click', close);
        panel.addEventListener('mousedown', e => { if (e.target === panel) close(); });
        document.addEventListener('keydown', onKey, true);
        document.body.append(panel);
        countUi = () => panel?.querySelectorAll('.pbn-wh__entry').forEach(r => r._count());
        countUi();
        list.querySelector('input')?.focus();
      }
      wordsApi = { open };

      c.addStyle(`
        ${Object.entries(COLORS).map(([k, [, col, tint]]) => `
        ::highlight(pbn-wh-${k}) { color: ${col}; background-color: ${col}2e; text-decoration: underline 1px ${col}b8; text-shadow: 0 0 .6px ${col}, 0 0 6px ${col}40; }
        ${CHAT} [data-pbn-wh="${k}"]:not(.chat-message--mention) {
          border-left-color: ${col}; background: linear-gradient(90deg, ${tint}4d, ${tint}14 72%); box-shadow: inset 0 0 12px ${tint}1f, 0 0 8px ${col}14;
        }`).join('')}
        #pbn-wh-panel {
          position: fixed; inset: 0; z-index: 2147483400; display: flex; align-items: center; justify-content: center;
          background: rgba(0,0,0,.6); font: 17px/1.45 Georgia, 'Times New Roman', serif; color: #e8ddd0;
        }
        .pbn-wh__box {
          width: min(640px, 96vw); max-height: 88vh; display: flex; flex-direction: column; box-sizing: border-box;
          background: #120a0a; border: 1px solid #5a1212; border-radius: 6px; box-shadow: 0 8px 40px #000a;
        }
        .pbn-wh__head { display: flex; align-items: baseline; padding: 16px 20px 4px; }
        .pbn-wh__title { font-family: TMUnicorn, Georgia, serif; font-size: 1.55rem; color: #f3e6cf; }
        .pbn-wh__x { margin-left: auto; background: none; border: 0; color: #9a8a7a; font-size: 1.5rem; cursor: pointer; }
        .pbn-wh__x:hover { color: #e8ddd0; }
        .pbn-wh__body { overflow: auto; padding: 0 20px 12px; }
        .pbn-wh__intro { margin: 4px 0 12px; color: #c4b49a; }
        .pbn-wh__hint { margin: 16px 0 0; color: #9a8a7a; font-size: 1rem; }
        .pbn-wh__hint b { color: #c4b49a; }
        .pbn-wh__list { display: flex; flex-direction: column; gap: 10px; margin-bottom: 12px; }
        .pbn-wh__entry { padding: 12px; border: 1px solid #5a121299; border-radius: 5px; background: #1a0e0e; }
        .pbn-wh__line { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 14px; }
        .pbn-wh__line + .pbn-wh__line { margin-top: 10px; }
        .pbn-wh__words, .pbn-wh__who { background: #0d0707; color: #e8ddd0; border: 1px solid #5a1212; border-radius: 4px; padding: 6px 10px; font: inherit; }
        .pbn-wh__words { flex: 1 1 200px; min-width: 0; font-size: 1.1rem; }
        .pbn-wh__who { font-size: 1rem; max-width: 100%; }
        .pbn-wh__words:focus, .pbn-wh__who:focus { outline: none; border-color: #e0b84a; }
        .pbn-wh__words::placeholder { color: #9a8a7a; font-style: italic; opacity: .7; }
        .pbn-wh__del { background: none; border: 0; padding: 0 4px; color: #9a8a7a; font-size: 1.4rem; line-height: 1; cursor: pointer; }
        .pbn-wh__del:hover, .pbn-wh__del:focus-visible { color: #f0906a; }
        .pbn-wh__colors { display: inline-flex; gap: 7px; }
        .pbn-wh__color { width: 26px; height: 26px; padding: 0; border-radius: 50%; border: 2px solid #120a0a; background: var(--c); cursor: pointer; opacity: .6; }
        .pbn-wh__color:hover { opacity: 1; }
        .pbn-wh__color[aria-checked="true"] { opacity: 1; box-shadow: 0 0 0 2px #f3e6cf; }
        .pbn-wh__color:focus-visible { outline: 2px solid #e0b84a; outline-offset: 3px; }
        .pbn-wh__note { color: #9a8a7a; font-size: 1rem; font-style: italic; }
        .pbn-wh__note--bad { color: #f0906a; }
        .pbn-wh__rest { margin-top: 16px; }
        .pbn-wh__rest summary { cursor: pointer; color: #c4b49a; margin-bottom: 10px; }
        .pbn-wh__foot { display: flex; justify-content: flex-end; padding: 12px 20px 16px; border-top: 1px solid #5a1212; }
        .pbn-wh__btn { padding: 6px 16px; cursor: pointer; background: #1d0f0f; color: #e8ddd0; border: 1px solid #5a1212; border-radius: 4px; font: inherit; font-size: 1.02rem; }
        .pbn-wh__btn:hover, .pbn-wh__btn:focus-visible { border-color: #e0b84a; color: #f3e6cf; outline: none; }
        .pbn-wh__btn--primary { background: #9e2b2b; border-color: #9e2b2b; color: #f3e6cf; }
      `);

      c.onRoute(c.isPlay, () => {
        me = null;
        reread();
        tick();
        timer = setInterval(tick, 500);
        window.addEventListener('storage', onStorage);
      }, () => {
        clearInterval(timer); clearTimeout(queued); queued = 0;
        observer?.disconnect(); observer = null; chat = null;
        dirty.clear(); others.clear(); found.clear(); paint();
        window.removeEventListener('storage', onStorage);
      });
    },
  });

  // ==========================================================================
  // MODULE: Night Touches
  // ==========================================================================

  let touchesApi = null;

  defineModule({
    id: 'touches',
    name: 'Night Touches',
    description: 'A few small visual touches.',
    note: 'The roll effects need the Roll Log switched on. ▸ shows you one.',
    settings: [
      { key: 'bat', label: 'A bat at midnight', type: 'toggle', default: true, preview: () => touchesApi?.bat() },
      { key: 'rolls', label: 'Botches flinch, three 10s bleed', type: 'toggle', default: true,
        preview: () => { touchesApi?.flinch(); setTimeout(() => touchesApi?.bleed(), 700); } },
      { key: 'dawn', label: 'Dawn: a glow, then the page burns at 6 AM', type: 'toggle', default: true, preview: () => touchesApi?.dawnPreview() },
      { key: 'weather', label: 'Weather behind the page and in the room picture', type: 'toggle', default: true, preview: () => touchesApi?.weatherPreview() },
      { key: 'snowcaps', label: 'Snow settles on the panels while it snows', type: 'toggle', default: true, preview: () => touchesApi?.capsPreview() },
    ],
    start(c) {
      const BAT = opt('touches', 'bat', true), ROLLS = opt('touches', 'rolls', true), DAWN = opt('touches', 'dawn', true);
      const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const chatBox = () => document.querySelector('.chat-container');
      const chatColumn = () => document.querySelector('main.q-page > .col-md-8') || chatBox()?.parentElement;
      const SVGNS = 'http://www.w3.org/2000/svg';
      const svg = (vb, w, h, inner) => {
        const s = document.createElementNS(SVGNS, 'svg');
        s.setAttribute('viewBox', vb); s.setAttribute('width', w); s.setAttribute('height', h); s.setAttribute('aria-hidden', 'true');
        s.innerHTML = inner;
        return s;
      };

      // ---- Game clock, from what the Reminders module learned (pbn-game-clock):
      // 6 PM to 6 AM over one real day at half speed.
      const nightStart = () => {
        try { const v = JSON.parse(localStorage.getItem('pbn-game-clock') || 'null'); if (Number.isFinite(v?.start)) return v.start; } catch (e) { /* default */ }
        return 15 * 60;
      };
      const gameMin = (ms = Date.now()) => {
        const u = Math.floor(ms / 60000) % 1440;
        return (18 * 60 + Math.floor((((u - nightStart()) % 1440 + 1440) % 1440) / 2)) % 1440;
      };

      // ---- The bat: two wing positions, swapped while it flies across the chat.
      const BODY = '<ellipse cx="32" cy="19" rx="3.6" ry="5.5"/><path d="M29.2 15 L29.8 10.2 L31.4 13.4 L32.6 13.4 L34.2 10.2 L34.8 15 Z"/>';
      const WINGS_UP = '<path d="M32 19 C28 11 20 5 5 3 C9 8 9.5 12 7.5 16 C13 14.5 17.5 16 21.5 20 C25.5 18 29 19.5 32 22 C35 19.5 38.5 18 42.5 20 C46.5 16 51 14.5 56.5 16 C54.5 12 55 8 59 3 C44 5 36 11 32 19 Z"/>';
      const WINGS_DOWN = '<path d="M32 17 C26 17 17 21 7 30 C13 28 17 28.5 19.5 31 C23.5 27 28 25 32 27 C36 25 40.5 27 44.5 31 C47 28.5 51 28 57 30 C47 21 38 17 32 17 Z"/>';
      function bat() {
        if (calm()) return;
        const box = chatBox();
        const r = box ? box.getBoundingClientRect() : { left: 0, right: innerWidth, top: innerHeight * 0.2, height: innerHeight * 0.5 };
        const up = svg('0 0 64 34', 56, 30, BODY + WINGS_UP), down = svg('0 0 64 34', 56, 30, BODY + WINGS_DOWN);
        down.style.position = 'absolute'; down.style.inset = '0'; down.style.opacity = '0'; // only one frame shows outside the beats too
        const flap = c.el('div', { className: 'pbn-bat' }, up, down);
        const fly = c.el('div', { className: 'pbn-bat-fly' }, flap);
        // Across the whole window, from just past one edge to just past the other,
        // at a height over the chat.
        const y = r.top + r.height * (0.15 + Math.random() * 0.35);
        const ltr = Math.random() < 0.5;
        const W = document.documentElement.clientWidth;
        fly.style.top = y + 'px';
        fly.style.left = (ltr ? -70 : W + 10) + 'px';
        if (!ltr) flap.style.transform = 'scaleX(-1)';
        document.body.append(fly);
        const dist = (W + 80) * (ltr ? 1 : -1);
        const dur = 4200 + Math.random() * 1200;
        // swooping flight: across, with a dip and a rise
        fly.animate([
          { transform: 'translate(0, 0)' },
          { transform: `translate(${dist * 0.3}px, 26px)` },
          { transform: `translate(${dist * 0.6}px, -14px)` },
          { transform: `translate(${dist}px, -40px)` },
        ], { duration: dur, easing: 'ease-in-out' }).onfinish = () => fly.remove();
        // Wing beats: a hard swap between the two frames halfway through each beat.
        const BEAT = 240, beats = Math.ceil(dur / BEAT);
        up.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }], { duration: BEAT, iterations: beats });
        down.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1, offset: 0.5 }, { opacity: 1 }], { duration: BEAT, iterations: beats });
      }

      // ---- A botch: the chat column flinches.
      function flinch() {
        if (calm()) return;
        const col = chatColumn() || document.body;
        col.animate([
          { transform: 'translate(0, 0)' }, { transform: 'translate(-7px, 2px) rotate(-0.4deg)' }, { transform: 'translate(6px, -2px) rotate(0.3deg)' },
          { transform: 'translate(-4px, 1px)' }, { transform: 'translate(3px, 0)' }, { transform: 'translate(0, 0)' },
        ], { duration: 380, easing: 'ease-out' });
      }

      // ---- Three or more 10s: a few drops of blood run down from the top of the chat.
      const DROP = '<path d="M6 0 C6 0 0.5 8.5 0.5 12.5 A5.5 5.5 0 0 0 11.5 12.5 C11.5 8.5 6 0 6 0 Z" fill="#7d0a0e"/><ellipse cx="4" cy="12" rx="1.4" ry="2.2" fill="#e0606066"/>';
      function bleed() {
        if (calm()) return;
        const box = chatBox();
        const r = box ? box.getBoundingClientRect() : { left: innerWidth * 0.2, width: innerWidth * 0.6, top: 0, height: innerHeight * 0.6 };
        const n = 3 + Math.floor(Math.random() * 3);
        for (let i = 0; i < n; i++) {
          const x = r.left + 12 + Math.random() * (r.width - 36);
          const len = r.height * (0.25 + Math.random() * 0.45);
          const drip = c.el('div', { className: 'pbn-drip' }, c.el('div', { className: 'pbn-drip__trail' }), svg('0 0 12 19', 12, 19, DROP));
          drip.style.left = x + 'px';
          drip.style.top = r.top + 'px';
          document.body.append(drip);
          const delay = i * 180 + Math.random() * 250, dur = 1700 + Math.random() * 1300;
          drip.querySelector('.pbn-drip__trail').animate([{ height: '0px' }, { height: len + 'px' }], { duration: dur, delay, easing: 'cubic-bezier(.5,0,.8,.6)', fill: 'forwards' });
          drip.querySelector('svg').animate([{ transform: 'translate(-50%, 0)' }, { transform: `translate(-50%, ${len}px)` }], { duration: dur, delay, easing: 'cubic-bezier(.5,0,.8,.6)', fill: 'forwards' });
          drip.animate([{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: dur + 1600, delay, fill: 'forwards' }).onfinish = () => drip.remove();
        }
      }

      // ---- Dawn: the screen edges warm up over the last 10 game minutes (20 real ones) before 6 AM.
      let glow = null;
      function setGlow(f) {
        if (f <= 0) { glow?.remove(); glow = null; return; }
        if (!glow) { glow = c.el('div', { className: 'pbn-dawn' }); document.body.append(glow); }
        glow.style.setProperty('--pbn-dawn', String(Math.min(1, f)));
      }
      const dawnLevel = gm => (gm >= 350 && gm < 360 ? (gm - 350 + 1) / 10 : 0); // 5:50 AM → 6:00 AM
      let preview = 0;
      function dawnPreview() {
        const start = Date.now();
        preview = start;
        const step = () => {
          if (preview !== start) return;
          const t = (Date.now() - start) / 5000;
          if (t >= 1) { burn(() => { preview = 0; tick(); }); return; }
          setGlow(t);
          requestAnimationFrame(step);
        };
        step();
      }

      // ---- 6 AM: the sun comes up and the page burns for a moment. A canvas
      // over the window (the page itself is never touched):
      //  - a burn front eats in from the edges along a noise map (a quarter of
      //    the resolution, scaled up smoothly): a bright line at the very
      //    front, glowing embers behind it, then char;
      //  - flames are soft glowing particles rising off the front, yellow to
      //    orange to red as they cool, drawn additively; plus sparks;
      //  - then the char crumbles away like ash.
      let burning = false;
      // A soft round glow in one colour, drawn once and reused for every flame particle.
      function glowSprite(r, g, b) {
        const cv = document.createElement('canvas');
        cv.width = cv.height = 64;
        const x = cv.getContext('2d');
        const grd = x.createRadialGradient(32, 32, 0, 32, 32, 32);
        grd.addColorStop(0, `rgba(${r},${g},${b},1)`);
        grd.addColorStop(0.4, `rgba(${r},${g},${b},0.45)`);
        grd.addColorStop(1, `rgba(${r},${g},${b},0)`);
        x.fillStyle = grd;
        x.fillRect(0, 0, 64, 64);
        return cv;
      }
      let sprites = null;
      function burn(done) {
        if (burning) return;
        if (calm()) { setGlow(0); done?.(); return; }
        burning = true;
        sprites = sprites || [glowSprite(255, 236, 170), glowSprite(255, 150, 40), glowSprite(220, 60, 15), glowSprite(120, 20, 8)];
        const W = innerWidth, H = innerHeight, S = 4;
        const w = Math.ceil(W / S), h = Math.ceil(H / S), N = w * h;
        const cv = c.el('canvas', { className: 'pbn-burn' });
        cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d');
        const buf = document.createElement('canvas');
        buf.width = w; buf.height = h;
        const bctx = buf.getContext('2d');
        const img = bctx.createImageData(w, h), px = img.data;

        // Value noise in two octaves.
        const grid = cells => {
          const cell = w / cells, gw = cells + 2, gh = Math.ceil(h / cell) + 2;
          return { cell, gw, g: Float32Array.from({ length: gw * gh }, Math.random) };
        };
        const sm = t => t * t * (3 - 2 * t);
        const sample = (G, x, y) => {
          const fx = x / G.cell, fy = y / G.cell, ix = fx | 0, iy = fy | 0, tx = sm(fx - ix), ty = sm(fy - iy);
          const at = (u, v) => G.g[v * G.gw + u];
          const top = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx;
          const bot = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
          return top + (bot - top) * ty;
        };
        const g1 = grid(8), g2 = grid(26), g3 = grid(60);
        // field: where the page burns first (edges, the bottom most), roughened by noise.
        const field = new Float32Array(N), ash = new Float32Array(N);
        let lo = Infinity, hi = -Infinity;
        const half = Math.min(w, h) / 2;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = y * w + x;
          const edge = Math.min(1, Math.min(x, w - 1 - x, (h - 1 - y) * 0.55, y * 1.5) / half);
          const v = 0.5 * edge + 0.5 * (0.6 * sample(g1, x, y) + 0.3 * sample(g2, x, y) + 0.1 * sample(g3, x, y));
          field[i] = v; if (v < lo) lo = v; if (v > hi) hi = v;
          ash[i] = 0.75 * sample(g2, x + 13, y + 7) + 0.25 * sample(g3, x + 3, y + 9);
        }
        for (let i = 0; i < N; i++) field[i] = (field[i] - lo) / (hi - lo);

        const EDGE = 0.018, EMBER = 0.06;   // bright front line, glowing embers behind it
        const T_BURN = 1600, T_HOLD = 1950, T_END = 3000;
        const flames = [], sparks = [];
        const t0 = performance.now();
        let peaked = false;
        document.body.append(cv);

        const frame = now => {
          const t = now - t0;
          const k = Math.min(1, t / T_BURN);
          const front = 1.1 * (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2); // ease in and out
          const reveal = t > T_HOLD ? Math.min(1.05, (t - T_HOLD) / (T_END - T_HOLD) * 1.05) : 0;
          const feeding = t < T_HOLD;
          if (!peaked && t >= T_BURN) { peaked = true; setGlow(0); meltCaps(); } // the glow goes under the char
          const band = [];
          for (let i = 0; i < N; i++) {
            const v = field[i], o = i * 4;
            let r = 0, g = 0, b = 0, a = 0;
            if (reveal && ash[i] < reveal) { /* crumbled away */ }
            else if (v < front - EMBER) { // char
              const grain = (ash[i] * 18) | 0;
              r = 12 + grain; g = 7 + (grain >> 1); b = 5; a = 240;
              if (reveal && ash[i] < reveal + 0.035) { const e = 1 - (ash[i] - reveal) / 0.035; r = 60 + 150 * e; g = 18 + 50 * e; b = 6; a = 230; } // crumbling edge still glows
            } else if (v < front - EDGE) { // embers cooling into char
              const e = (v - (front - EMBER)) / (EMBER - EDGE); // 0 at the char side, 1 at the front
              const flick = 0.85 + 0.3 * ash[i];
              r = (40 + 200 * e * e) * flick; g = (10 + 70 * e * e * e) * flick; b = 4; a = 245;
            } else if (v < front) { // the front itself
              const e = (front - v) / EDGE;
              r = 255; g = 245 - 120 * e; b = 170 - 150 * e; a = 255;
              if (feeding && (i % 3) === 0) band.push(i);
            }
            px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = a;
          }
          bctx.putImageData(img, 0, 0);
          ctx.globalCompositeOperation = 'source-over';
          ctx.clearRect(0, 0, W, H);
          ctx.imageSmoothingEnabled = true;
          ctx.drawImage(buf, 0, 0, W, H);

          // Flames off the front: more where more of it burns.
          const want = Math.min(60, (band.length / 12) | 0);
          for (let n = 0; n < want; n++) {
            const i = band[(Math.random() * band.length) | 0];
            flames.push({ x: (i % w) * S + (Math.random() - 0.5) * S, y: ((i / w) | 0) * S, vx: (Math.random() - 0.5) * 0.6,
              vy: -0.8 - Math.random() * 1.6, size: 10 + Math.random() * 18, life: 1, fade: 0.025 + Math.random() * 0.03 });
          }
          for (let s2 = 0; s2 < 4 && band.length; s2++) {
            const i = band[(Math.random() * band.length) | 0];
            sparks.push({ x: (i % w) * S, y: ((i / w) | 0) * S, vx: (Math.random() - 0.5) * 1.8, vy: -1.8 - Math.random() * 3.2,
              life: 1, fade: 0.01 + Math.random() * 0.02, r: 0.8 + Math.random() * 1.4 });
          }
          ctx.globalCompositeOperation = 'lighter';
          for (let j = flames.length - 1; j >= 0; j--) {
            const f = flames[j];
            f.x += f.vx + Math.sin((f.y + t) * 0.02) * 0.4; f.y += f.vy; f.vy -= 0.04; f.life -= f.fade;
            if (f.life <= 0) { flames.splice(j, 1); continue; }
            const spr = sprites[f.life > 0.75 ? 0 : f.life > 0.45 ? 1 : f.life > 0.2 ? 2 : 3];
            const sz = f.size * (0.45 + 0.55 * f.life);
            ctx.globalAlpha = Math.min(1, f.life * 1.4) * 0.45;
            ctx.drawImage(spr, f.x - sz / 2, f.y - sz * 0.65, sz, sz * 1.3); // a little taller than wide
          }
          ctx.globalAlpha = 1;
          for (let j = sparks.length - 1; j >= 0; j--) {
            const sp = sparks[j];
            sp.x += sp.vx + (Math.random() - 0.5) * 0.8; sp.y += sp.vy; sp.vy *= 0.99; sp.life -= sp.fade;
            if (sp.life <= 0) { sparks.splice(j, 1); continue; }
            ctx.fillStyle = `rgba(255, ${150 + 90 * sp.life | 0}, 60, ${sp.life})`;
            ctx.beginPath(); ctx.arc(sp.x, sp.y, sp.r, 0, 6.283); ctx.fill();
          }
          if (t < T_END + 300 || flames.length || sparks.length) requestAnimationFrame(frame);
          else { cv.remove(); burning = false; setGlow(0); done?.(); }
        };
        requestAnimationFrame(frame);
      }

      // ---- Weather. The room's own weather (what the room panel shows), drawn
      // on a canvas behind the whole page (z-index -1: the panels cover it, the
      // gaps between them show it, header and footer let some through) and on
      // a second one over the room picture, which becomes a window outside.
      // Indoors only a little gets through (the game's weatherBleed; a sealed
      // haven, none), and the picture shows the room, so it stays dry.
      const WX = opt('touches', 'weather', true);
      const WX_PRESETS = {
        rain: { cond: 'rain', precip: 6, vis: 0.8, inside: false, bleed: 1 },
        storm: { cond: 'storm', precip: 9, vis: 0.6, inside: false, bleed: 1 },
        snow: { cond: 'snow', precip: 6, vis: 0.7, inside: false, bleed: 1 },
        fog: { cond: 'fog', precip: 0, vis: 0.25, inside: false, bleed: 1 },
        wind: { cond: 'wind', precip: 0, vis: 1, inside: false, bleed: 1 },
      };
      let wxReal = null, wxForced = null, wxRaf = 0, wxTimer = null;
      const wxLayers = { bg: null, img: null };
      let flash = 0, boltPath = null, nextBolt = 0, frameNo = 0;
      function readWeather() {
        let room;
        try { room = c.findPlayInstance()?.proxy?.roomStore?.currentRoom; } catch (e) { return null; }
        if (!room) return null;
        const w = room.weather || {};
        const vis = Number(w.visibility);
        return { cond: String(w.condition || 'clear'), precip: Math.max(0, Math.min(10, Number(w.precipitation) || 0)),
          vis: Number.isFinite(vis) ? Math.max(0, Math.min(1, vis)) : 1, inside: !!room.indoor,
          bleed: Number.isFinite(Number(room.weatherBleed)) ? Math.max(0, Math.min(1, Number(room.weatherBleed))) : 1,
          temp: Number(w.temperature) };
      }
      const wxNow = () => wxForced || wxReal;
      const ACTIVE = new Set(['rain', 'storm', 'snow', 'fog', 'wind']);
      // How much of it reaches this layer: outside all of it, inside a little, a sealed room none.
      const strength = (st, kind) => (!st || !ACTIVE.has(st.cond) ? 0 : kind === 'img' ? (st.inside ? 0 : 1) : st.inside ? 0.35 * st.bleed : 1);

      function layer(kind) {
        let L = wxLayers[kind];
        const host = kind === 'bg' ? document.body : document.querySelector('.room-image-wrap');
        if (!host) { if (L) { L.cv.remove(); wxLayers[kind] = null; } return null; }
        if (!L) {
          const cv = document.createElement('canvas');
          cv.className = kind === 'bg' ? 'pbn-wx' : 'pbn-wx-img';
          cv.setAttribute('aria-hidden', 'true');
          L = wxLayers[kind] = { kind, cv, ctx: cv.getContext('2d'), w: 0, h: 0, parts: [], cond: null };
        }
        if (L.cv.parentElement !== host) (kind === 'bg' ? host.prepend(L.cv) : host.append(L.cv));
        const w = kind === 'bg' ? innerWidth : host.clientWidth, h = kind === 'bg' ? innerHeight : host.clientHeight;
        if (w !== L.w || h !== L.h) { L.w = L.cv.width = w; L.h = L.cv.height = h; L.parts = []; }
        return L;
      }
      function dropLayers() { for (const k of ['bg', 'img']) { wxLayers[k]?.cv.remove(); wxLayers[k] = null; } }

      // Soft white blob for fog, drawn once.
      let fogSprite = null;
      function fogBlob() {
        if (fogSprite) return fogSprite;
        const cv = document.createElement('canvas'); cv.width = cv.height = 128;
        const x = cv.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
        g.addColorStop(0, 'rgba(200,205,215,0.55)'); g.addColorStop(0.5, 'rgba(190,195,210,0.22)'); g.addColorStop(1, 'rgba(190,195,210,0)');
        x.fillStyle = g; x.fillRect(0, 0, 128, 128);
        return (fogSprite = cv);
      }
      const R = (a, b) => a + Math.random() * (b - a);
      // Per condition: how many particles, how one starts, and how they move and draw.
      function target(st, L, k) {
        const area = (L.w * L.h) / (1920 * 1080);
        switch (st.cond) {
          case 'rain': return Math.round(area * (180 + st.precip * 95) * k);
          case 'storm': return Math.round(area * (300 + Math.max(st.precip, 6) * 110) * k);
          case 'snow': return Math.round(area * (160 + st.precip * 85) * k);
          case 'fog': return Math.round(Math.max(8, area * 42) * Math.min(1, k * 1.4));
          case 'wind': return Math.round(Math.max(10, area * 46) * k);
          default: return 0;
        }
      }
      function spawn(st, L, anywhere) {
        const W = L.w, H = L.h, y0 = anywhere ? R(-H * 0.1, H) : R(-60, -10);
        switch (st.cond) {
          case 'rain': case 'storm': {
            const heavy = st.cond === 'storm';
            return { x: R(-W * 0.2, W * 1.05), y: y0, vy: R(heavy ? 20 : 15, heavy ? 30 : 23), len: R(heavy ? 16 : 11, heavy ? 30 : 22), a: R(0.18, 0.42) };
          }
          case 'snow': return { x: R(-20, W + 20), y: y0, vy: R(0.5, 1.5), r: R(0.9, 3.1), ph: R(0, 6.28), sw: R(0.3, 1.1), a: R(0.45, 0.9) };
          case 'fog': return { x: anywhere ? R(-W * 0.4, W) : -R(500, 1100), y: R(-H * 0.3, H * 0.9), vx: R(0.15, 0.45), size: R(Math.min(W, H) * 0.45, Math.min(W, H) * 1.1), a: R(0.6, 1) };
          case 'wind': return { x: anywhere ? R(-W, W) : -R(20, 400), y: R(0, H), vx: R(7, 13), vy: R(-1, 1.2), rot: R(0, 6.28), vr: R(-0.25, 0.25),
            w: R(7, 16), h: R(4, 8), col: ['#8a6a40', '#a08050', '#9a9080', '#c0b8a8', '#7a5a34'][(Math.random() * 5) | 0], ph: R(0, 6.28) };
          default: return null;
        }
      }
      function drawLayer(L, st, k) {
        const ctx = L.ctx, W = L.w, H = L.h;
        ctx.clearRect(0, 0, W, H);
        if (L.cond !== st.cond) { L.cond = st.cond; L.parts = []; }
        const want = target(st, L, k);
        // A fresh layer (new weather, resized) fills the whole area at once; afterwards they come in from the edge.
        const fresh = L.parts.length === 0;
        while (L.parts.length < want) L.parts.push(spawn(st, L, fresh));
        if (L.parts.length > want) L.parts.length = want;
        const fogDim = st.cond === 'fog' ? (1 - st.vis) : (1 - st.vis) * 0.5;
        if (st.cond === 'rain' || st.cond === 'storm') {
          const slant = st.cond === 'storm' ? 0.32 : 0.16;
          ctx.lineWidth = st.cond === 'storm' ? 1.3 : 1.1;
          ctx.lineCap = 'round';
          ctx.beginPath();
          for (const d of L.parts) {
            d.y += d.vy; d.x += d.vy * slant;
            if (d.y - d.len > H || d.x > W + 40) Object.assign(d, spawn(st, L, false));
            ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - d.len * slant, d.y - d.len);
          }
          ctx.strokeStyle = `rgba(180, 200, 235, ${0.5 * Math.min(1, 0.4 + k * 0.6)})`;
          ctx.stroke();
        } else if (st.cond === 'snow') {
          ctx.fillStyle = 'rgb(235, 240, 255)';
          for (const f of L.parts) {
            f.ph += 0.02; f.y += f.vy; f.x += Math.sin(f.ph) * f.sw + 0.25;
            if (f.y - 5 > H) Object.assign(f, spawn(st, L, false));
            ctx.globalAlpha = f.a * Math.min(1, 0.4 + k * 0.6);
            ctx.beginPath(); ctx.arc(f.x, f.y, f.r, 0, 6.283); ctx.fill();
          }
          ctx.globalAlpha = 1;
        } else if (st.cond === 'wind') {
          // gusts: long, faint streaks racing across
          const gusts = L.gusts || (L.gusts = Array.from({ length: Math.max(4, Math.round(W * H / 180000)) }, () => ({ x: R(-W, W), y: R(0, H), len: R(120, 320), v: R(22, 34) })));
          ctx.lineWidth = 1; ctx.strokeStyle = `rgba(220, 225, 235, ${0.14 * Math.min(1, k)})`; ctx.beginPath();
          for (const g of gusts) { g.x += g.v; if (g.x - g.len > W) Object.assign(g, { x: -R(50, 600), y: R(0, H), len: R(120, 320) }); ctx.moveTo(g.x, g.y); ctx.lineTo(g.x - g.len, g.y + g.len * 0.04); }
          ctx.stroke();
          for (const d of L.parts) {
            d.ph += 0.08; d.x += d.vx; d.y += d.vy + Math.sin(d.ph) * 1.4; d.rot += d.vr;
            if (d.x > W + 30 || d.y > H + 30 || d.y < -30) Object.assign(d, spawn(st, L, false));
            ctx.save(); ctx.translate(d.x, d.y); ctx.rotate(d.rot); ctx.scale(1, Math.abs(Math.sin(d.ph * 0.7)) * 0.8 + 0.2);
            ctx.globalAlpha = 0.85 * Math.min(1, 0.4 + k * 0.6); ctx.fillStyle = d.col;
            ctx.beginPath(); ctx.ellipse(0, 0, d.w, d.h, 0, 0, 6.283); ctx.fill(); ctx.restore();
          }
          ctx.globalAlpha = 1;
        }
        // Fog: drifting soft banks, thicker the worse the visibility (light haze in rain and snow too).
        if (st.cond === 'fog' || fogDim > 0.15) {
          const spr = fogBlob(), list = st.cond === 'fog' ? L.parts : (L.haze || (L.haze = Array.from({ length: Math.max(3, Math.round(W * H / 300000)) }, () => spawn({ ...st, cond: 'fog' }, L, true))));
          for (const b of list) {
            b.x += b.vx; if (b.x > W + 50) Object.assign(b, spawn({ ...st, cond: 'fog' }, L, false));
            ctx.globalAlpha = Math.min(0.95, (0.14 + fogDim * 0.9) * b.a * Math.min(1, k * 1.2));
            ctx.drawImage(spr, b.x, b.y, b.size * 1.6, b.size);
          }
          ctx.globalAlpha = 1;
        }
        // Storm: lightning lights the gaps (and the window), sometimes with a bolt.
        if (st.cond === 'storm' && flash > 0.02) {
          ctx.fillStyle = `rgba(200, 215, 255, ${0.42 * flash * Math.min(1, k)})`;
          ctx.fillRect(0, 0, W, H);
          if (boltPath && flash > 0.35 && L.kind === 'bg') {
            ctx.save();
            ctx.strokeStyle = `rgba(235, 240, 255, ${flash})`; ctx.lineWidth = 2.2; ctx.shadowColor = '#bcd3ff'; ctx.shadowBlur = 22;
            ctx.beginPath(); boltPath.forEach(([x, y], i) => (i ? ctx.lineTo(x * W, y * H) : ctx.moveTo(x * W, y * H))); ctx.stroke();
            ctx.restore();
          }
        }
      }
      function makeBolt() {
        const pts = [[R(0.1, 0.9), 0]];
        while (pts[pts.length - 1][1] < R(0.55, 0.95)) { const [x, y] = pts[pts.length - 1]; pts.push([x + R(-0.05, 0.05), y + R(0.03, 0.08)]); }
        return pts;
      }
      // Fading: each layer has its own visibility (f) that eases in when its
      // weather starts and out when it stops. A change of weather fades the old
      // one out completely before the new one fades in; a change in strength
      // (walking in or out) eases over instead of jumping.
      const FADE_STEP = 1 / 90; // about 1.5 s at 60 frames a second
      // At most ~60 drawn frames a second. requestAnimationFrame follows the
      // monitor, so a 144 or 240 Hz screen would redraw the whole layer that
      // often (GPU coil whine) and, since drops move per frame, rain falls
      // faster there. In-between frames just wait for the next one.
      let wxLast = 0;
      function wxFrame(t) {
        wxRaf = 0;
        if (wxLast && t - wxLast < 1000 / 60 - 4) { wxRaf = requestAnimationFrame(wxFrame); return; }
        wxLast = t;
        const want = wxNow();
        frameNo++;
        const storming = want?.cond === 'storm' || ['bg', 'img'].some(k => wxLayers[k]?.st?.cond === 'storm');
        // lightning timing
        if (storming) {
          const now = performance.now();
          if (now >= nextBolt) {
            flash = 1; boltPath = Math.random() < 0.6 ? makeBolt() : null;
            nextBolt = now + (wxForced ? R(1800, 3200) : R(12000, 40000));
            if (Math.random() < 0.4) setTimeout(() => { flash = Math.max(flash, 0.8); }, R(140, 260)); // a second flicker
          }
          flash *= 0.86;
        } else flash = 0;
        let alive = false;
        for (const kind of ['bg', 'img']) {
          const tk = strength(want, kind);
          if (!wxLayers[kind] && !tk) continue;
          const L = layer(kind);
          if (!L) continue; // no room picture on this page
          if (!L.st) { L.st = want; L.k = tk; L.f = 0; }
          if (tk > 0 && L.st.cond === want.cond) {
            L.st = want;
            L.k += (tk - L.k) * 0.03;
            L.f = Math.min(1, L.f + FADE_STEP);
          } else {
            L.f = Math.max(0, L.f - FADE_STEP);
            if (L.f === 0) {
              if (!tk) { L.cv.remove(); wxLayers[kind] = null; continue; }
              L.st = want; L.k = tk; L.parts = []; L.haze = null; L.gusts = null; // the new weather, faded out
            }
          }
          L.cv.style.opacity = String(L.f);
          alive = true;
          if (ACTIVE.has(L.st.cond)) drawLayer(L, L.st, Math.max(L.k, 0.05));
        }
        if (!alive) { document.documentElement.removeAttribute('data-pbn-wx'); return; }
        document.documentElement.setAttribute('data-pbn-wx', wxLayers.bg?.st?.cond || wxLayers.img?.st?.cond || '');
        wxRaf = requestAnimationFrame(wxFrame);
      }
      function wxKick() { if (!wxRaf && WX && !calm()) { frameNo = 0; wxLast = 0; wxRaf = requestAnimationFrame(wxFrame); } }
      function wxSync() {
        const st = readWeather();
        const key = st ? [st.cond, st.precip, st.vis, st.inside, st.bleed].join('|') : '';
        if (key !== (wxReal ? [wxReal.cond, wxReal.precip, wxReal.vis, wxReal.inside, wxReal.bleed].join('|') : '')) wxReal = st;
        wxKick();
      }
      let wxPreviewT = null;
      function weatherPreview() {
        clearTimeout(wxPreviewT);
        const order = ['rain', 'storm', 'snow', 'fog', 'wind'];
        let i = 0;
        const next = () => {
          if (i >= order.length) { wxForced = null; wxKick(); return; }
          wxForced = { ...WX_PRESETS[order[i++]] };
          nextBolt = 0;
          wxKick();
          wxPreviewT = setTimeout(next, 6000);
        };
        next();
      }

      // ---- Snow caps. While it snows in your area (inside or out: the room's
      // weather), snow piles up on the top edges of the tab bar, the chat, the
      // command bar, the room picture and the map, hanging over their corners
      // with the odd icicle. It melts above +1 °C, and the new night starts
      // without it (the dawn fire melts it). Each cap's shape is fixed for the
      // night; the amount survives a reload. Drawn on a layer above the panels
      // that only covers their top edges and lets clicks through.
      const CAPS = opt('touches', 'snowcaps', true);
      const CAP_KEY = 'pbn-snowcaps'; // { night, amount: 0..1, at, swept: { [cap id]: [how much was brushed off, per bin] } }
      // [id, element, how tall the pile may get]: low where something sits right above (the chat has the presence bar)
      const CAP_SPOTS = [['tabs', '.chat-tab-bar', 18], ['chat', '.chat-container', 10], ['input', '.command-bar', 14], ['image', '.room-image-wrap', 24], ['map', '.map-zone', 14]];
      const OVER = 7; // how far a cap hangs past each side
      const BINS = 64; // a cap's width is tracked in this many pieces for the broom
      const nightKey = () => {
        const now = Date.now(), d = new Date(now);
        let st0 = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + nightStart() * 60000;
        if (st0 > now) st0 -= 86400000;
        return new Date(st0).toISOString().slice(0, 10);
      };
      let caps = (() => {
        try {
          const v = JSON.parse(localStorage.getItem(CAP_KEY) || 'null');
          if (v && Number.isFinite(v.amount)) {
            const swept = v.swept && typeof v.swept === 'object' ? v.swept : {};
            for (const id of Object.keys(swept)) if (!Array.isArray(swept[id]) || swept[id].length !== BINS || !swept[id].every(Number.isFinite)) delete swept[id];
            return { ...v, swept };
          }
        } catch (e) { /* fresh */ }
        return { night: '', amount: 0, at: Date.now(), swept: {} };
      })();
      let capForce = 0, capLayer = null, capTimer = null, capSaved = 0;
      const capsSave = () => { try { localStorage.setItem(CAP_KEY, JSON.stringify(caps)); } catch (e) { /* stays in memory */ } };
      function meltCaps() { if (caps.amount > 0) { caps.amount = 0; caps.swept = {}; capsSave(); drawCaps(); } }
      function capsTick() {
        const now = Date.now();
        const dt = Math.min(60, Math.max(0, (now - (caps.at || now)) / 1000)); // a long gap (page closed) adds nothing
        caps.at = now;
        const key = nightKey();
        if (caps.night !== key) { caps.night = key; caps.amount = 0; caps.swept = {}; }
        const w = readWeather();
        if (w) {
          // moderate snow fills a cap in about 45 minutes; above +1 °C it melts in about 8
          if (w.cond === 'snow') {
            const fresh = dt * (0.3 + w.precip * 0.14) / 2700, before = caps.amount;
            caps.amount = Math.min(1, before + fresh);
            // a full pile stops growing, but a swept spot keeps filling up again
            const spill = fresh - (caps.amount - before);
            if (spill > 0) for (const b of Object.values(caps.swept)) for (let i = 0; i < BINS; i++) b[i] = Math.max(0, b[i] - spill);
          } else if (Number.isFinite(w.temp) && w.temp > 33.8) caps.amount = Math.max(0, caps.amount - dt / 480);
        }
        for (const b of Object.values(caps.swept)) for (let i = 0; i < BINS; i++) b[i] = Math.min(b[i], caps.amount);
        if (now - capSaved > 20000) { capSaved = now; capsSave(); }
        drawCaps();
      }
      // A small seeded random (the same shape for the same panel all night).
      function seeded(str) {
        let h = 2166136261;
        for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
        return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
      }
      // left(x): how much of the pile is still there at x, 0..1; null = untouched.
      function capSvg(id, width, maxH, amt, left) {
        const rnd = seeded(id + '|' + caps.night);
        const W = width + 2 * OVER, h = 2 + amt * maxH;
        const dropL = 5 + rnd() * 6, dropR = 5 + rnd() * 6;
        const n = Math.max(5, Math.round(W / 38)); // few, broad drifts
        const raw = Array.from({ length: n }, () => rnd());
        const base = h + 2;
        const pts = raw.map((v, i) => {
          const sm = (raw[Math.max(0, i - 1)] + v * 2 + raw[Math.min(n - 1, i + 1)]) / 4;
          return [OVER * 0.35 + (W - OVER * 0.7) * (i / (n - 1)), base - h * (0.25 + 0.75 * sm)];
        });
        const ice = Array.from({ length: 1 + Math.floor(rnd() * 3) }, () => ({ x: OVER + 10 + rnd() * (width - 20), len: (2 + rnd() * 7) * Math.min(1, amt * 1.4), w: 3 + rnd() * 2.5 }))
          .filter(i => i.len > 1.5).sort((a, b) => b.x - a.x);
        const f = v => v.toFixed(1);
        const H = base + Math.max(dropL, dropR, ...ice.map(i => i.len), 0) + 4;
        const gid = 'pbn-cap-g-' + id;
        const done = d => ({ W, H, top: base, html: '<defs><linearGradient id="' + gid + '" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="' + f(H - 4) + '"><stop offset="0" stop-color="#ffffff"/><stop offset="0.55" stop-color="#e8eef8"/><stop offset="1" stop-color="#a9bad3"/></linearGradient></defs>'
          + '<path d="' + d + '" fill="url(#' + gid + ')"/>' });
        if (left) return done(sweptPath());
        // Partly swept: the same outline, sampled every few pixels and pressed
        // down where the broom has been. Each stretch still standing is a piece.
        function sweptPath() {
          const top = [pts[0]];
          for (let i = 1; i < n - 1; i++) {
            const a = top[top.length - 1], q = pts[i], b = [(q[0] + pts[i + 1][0]) / 2, (q[1] + pts[i + 1][1]) / 2];
            const steps = Math.max(2, Math.ceil((b[0] - a[0]) / 4));
            for (let t = 1; t <= steps; t++) { const u = t / steps, v = 1 - u; top.push([v * v * a[0] + 2 * v * u * q[0] + u * u * b[0], v * v * a[1] + 2 * v * u * q[1] + u * u * b[1]]); }
          }
          top.push(pts[n - 1]);
          let out = '', run = null;
          const close = end => {
            if (!run) return;
            const x0 = run[0][0], x1 = run[run.length - 1][0], start = run.start;
            let p = start ? 'M0 ' + f(base + dropL * run.k0) + ' Q-1 ' + f(run[0][1]) + ' ' + f(x0) + ' ' + f(run[0][1]) : 'M' + f(x0) + ' ' + f(base) + ' L' + f(x0) + ' ' + f(run[0][1]);
            for (const [x, y] of run) p += ' L' + f(x) + ' ' + f(y);
            if (end) {
              const k = run.k1;
              p += ' Q' + f(W + 1) + ' ' + f(run[run.length - 1][1]) + ' ' + f(W) + ' ' + f(base + dropR * k) + ' Q' + f(W - OVER * 0.4) + ' ' + f(base + dropR * k + 2 * k) + ' ' + f(W - OVER) + ' ' + f(base);
            } else p += ' L' + f(x1) + ' ' + f(base);
            for (const i of ice) if (i.x - i.w / 2 > x0 && i.x + i.w / 2 < x1 && left(i.x) > 0.5) p += ' L' + f(i.x + i.w / 2) + ' ' + f(base) + ' L' + f(i.x) + ' ' + f(base + i.len) + ' L' + f(i.x - i.w / 2) + ' ' + f(base);
            if (start) p += ' L' + f(OVER) + ' ' + f(base) + ' Q' + f(OVER * 0.4) + ' ' + f(base + (dropL + 2) * run.k0) + ' 0 ' + f(base + dropL * run.k0);
            out += p + ' Z';
            run = null;
          };
          top.forEach(([x, y], i) => {
            const k = left(x);
            if (k < 0.06) { close(false); return; }
            if (!run) { run = []; run.start = i === 0; run.k0 = k; }
            run.k1 = k;
            run.push([x, base - (base - y) * k]);
          });
          close(true);
          return out;
        }
        let d = 'M0 ' + f(base + dropL) + ' Q' + f(-1) + ' ' + f(pts[0][1]) + ' ' + f(pts[0][0]) + ' ' + f(pts[0][1]);
        for (let i = 1; i < n - 1; i++) {
          const [x, y] = pts[i], [x2, y2] = pts[i + 1];
          d += ' Q' + f(x) + ' ' + f(y) + ' ' + f((x + x2) / 2) + ' ' + f((y + y2) / 2);
        }
        const last = pts[n - 1];
        d += ' L' + f(last[0]) + ' ' + f(last[1]) + ' Q' + f(W + 1) + ' ' + f(last[1]) + ' ' + f(W) + ' ' + f(base + dropR);
        d += ' Q' + f(W - OVER * 0.4) + ' ' + f(base + dropR + 2) + ' ' + f(W - OVER) + ' ' + f(base);
        for (const i of ice) d += ' L' + f(i.x + i.w / 2) + ' ' + f(base) + ' L' + f(i.x) + ' ' + f(base + i.len) + ' L' + f(i.x - i.w / 2) + ' ' + f(base);
        d += ' L' + f(OVER) + ' ' + f(base) + ' Q' + f(OVER * 0.4) + ' ' + f(base + dropL + 2) + ' 0 ' + f(base + dropL) + ' Z';
        return done(d);
      }
      // What the broom took: the night's own record, or a throwaway one while the preview runs.
      let sweptPreview = {};
      const sweptNow = () => (capForce ? sweptPreview : caps.swept);
      const capAmount = () => Math.max(capForce, caps.amount);
      function leftAt(id, W, amt) {
        const b = sweptNow()[id];
        if (!b || !b.some(v => v > 0.001)) return null;
        return x => {
          const p = Math.max(0, Math.min(BINS - 1, x / W * BINS - 0.5)), i = Math.floor(p), j = Math.min(BINS - 1, i + 1);
          return Math.max(0, 1 - (b[i] + (b[j] - b[i]) * (p - i)) / amt);
        };
      }
      function drawCaps() {
        const amt = capAmount();
        if (!CAPS || amt < 0.02 || !c.isPlay()) { capLayer?.remove(); capLayer = null; broomOff(); placeBroom(); return; }
        if (!capLayer) { capLayer = c.el('div', { className: 'pbn-caps' }); capLayer.setAttribute('aria-hidden', 'true'); document.body.append(capLayer); }
        for (const [id, sel, maxH] of CAP_SPOTS) {
          const target = document.querySelector(sel);
          let el = capLayer.querySelector('[data-cap="' + id + '"]');
          const r = target && target.getClientRects().length ? target.getBoundingClientRect() : null;
          if (!r || r.width < 30 || r.height < 6) { el?.remove(); continue; }
          const sig = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(amt * 60), caps.night, (sweptNow()[id] || []).map(v => Math.round(v * 40)).join('.')].join('|');
          if (el && el.dataset.sig === sig) continue;
          const cap = capSvg(id, r.width, maxH, amt, leftAt(id, r.width + 2 * OVER, amt));
          if (!el) { el = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); el.dataset.cap = id; capLayer.append(el); }
          el.dataset.sig = sig;
          el.setAttribute('width', cap.W); el.setAttribute('height', cap.H); el.setAttribute('viewBox', '0 0 ' + cap.W + ' ' + cap.H);
          el.style.left = (r.left - OVER) + 'px'; el.style.top = (r.top - cap.top) + 'px';
          el.innerHTML = cap.html;
        }
        placeBroom();
      }

      // ---- The broom. A small one stands in the snow on the room picture (or
      // the next panel there is). Click it and it follows the pointer, brushing
      // snow off wherever it passes; the page works as usual meanwhile, and the
      // real cursor stays. Click its spot again or press Escape to put it back;
      // it never goes by itself while there is snow tonight, even with every
      // panel clean. Swept spots fill up again while it keeps snowing.
      const BROOM_AT = ['image', 'map', 'chat'];
      const BROOM_SVG = '<path d="M31 3 L17.5 21.5" stroke="#8a5a2c" stroke-width="2.6" stroke-linecap="round"/><path d="M31 3 L17.5 21.5" stroke="#c08a4e" stroke-width="1" stroke-linecap="round"/>'
        + '<path d="M14.5 18.8 L20.6 23.2 L16.6 33 Q9 35.5 2.6 28.6 Z" fill="#d6a94c"/><path d="M15.6 21.5 L6.4 30.4 M17.2 22.6 L11 32.6 M18.8 23.4 L15.2 33" stroke="#94692a" stroke-width="1" fill="none"/>'
        + '<path d="M13.9 18.2 L21.2 23.5" stroke="#8d1f24" stroke-width="3" stroke-linecap="round"/>';
      let broomBtn = null, broom = null; // broom: { el, x, y, seen, drawQ } while in hand
      const capBoxes = () => CAP_SPOTS.map(([id, sel, maxH]) => {
        const t = capLayer?.querySelector('[data-cap="' + id + '"]') && document.querySelector(sel);
        return t ? { id, maxH, r: t.getBoundingClientRect() } : null;
      }).filter(Boolean);
      function placeBroom() {
        const spots = CAPS && capLayer && (broom || capAmount() >= 0.15) ? capBoxes() : [];
        const at = BROOM_AT.map(id => spots.find(b => b.id === id)).find(Boolean);
        if (!at) { broomBtn?.remove(); broomBtn = null; return; }
        if (!broomBtn) {
          broomBtn = c.el('button', { type: 'button', className: 'pbn-broom-btn' });
          broomBtn.append(svg('0 0 34 36', 26, 28, BROOM_SVG));
          broomBtn.addEventListener('mousedown', e => e.preventDefault()); // the command box keeps the focus
          broomBtn.addEventListener('click', e => { if (broom) broomOff(); else broomOn(e); });
          document.body.append(broomBtn);
        }
        const label = broom ? 'Put the broom back (Esc)' : 'Sweep off the snow';
        if (broomBtn.title !== label) { broomBtn.title = label; broomBtn.setAttribute('aria-label', label); broomBtn.setAttribute('aria-pressed', String(!!broom)); }
        broomBtn.classList.toggle('pbn-broom-btn--out', !!broom);
        broomBtn.style.left = (at.r.right - 40) + 'px';
        broomBtn.style.top = Math.max(0, at.r.top - 23) + 'px';
      }
      function broomOn(e) {
        const el = c.el('div', { className: 'pbn-broom' });
        el.setAttribute('aria-hidden', 'true');
        el.append(svg('0 0 34 36', 44, 47, BROOM_SVG));
        document.body.append(el);
        broom = { el, x: null, y: null, seen: Date.now(), drawQ: 0 };
        window.addEventListener('pointermove', onSweep, { passive: true });
        window.addEventListener('pointerdown', onSweep, { passive: true });
        window.addEventListener('keydown', onBroomKey, true);
        if (e.clientX || e.clientY) moveBroom(e.clientX, e.clientY, 0); else el.style.opacity = '0'; // from the keyboard: shows at the first move
        placeBroom();
      }
      function broomOff() {
        if (!broom) return;
        const { el, drawQ } = broom;
        broom = null;
        cancelAnimationFrame(drawQ);
        window.removeEventListener('pointermove', onSweep);
        window.removeEventListener('pointerdown', onSweep);
        window.removeEventListener('keydown', onBroomKey, true);
        el.remove();
        if (!capForce) capsSave();
        if (capLayer) drawCaps();
      }
      function onBroomKey(e) {
        if (e.key !== 'Escape') return;
        e.preventDefault(); e.stopPropagation();
        broomOff();
      }
      function moveBroom(x, y, dx) {
        broom.el.style.opacity = '';
        broom.el.style.transform = 'translate(' + (x - 13) + 'px,' + (y - 32) + 'px)'; // the bristles sit on the pointer
        if (!calm()) broom.el.firstChild.style.transform = 'rotate(' + Math.max(-28, Math.min(28, dx * 1.6)) + 'deg)';
      }
      function onSweep(e) {
        if (!broom) return;
        const x = e.clientX, y = e.clientY;
        // A tap or a pen/finger landing elsewhere starts a new stroke instead of drawing a line there.
        const jump = broom.x === null || e.type === 'pointerdown' || Date.now() - broom.seen > 400;
        const x0 = jump ? x : broom.x, y0 = jump ? y : broom.y;
        broom.x = x; broom.y = y; broom.seen = Date.now();
        moveBroom(x, y, x - x0);
        const amt = capAmount(), boxes = capBoxes(), sw = sweptNow();
        const steps = Math.max(1, Math.ceil(Math.hypot(x - x0, y - y0) / 6)); // fast moves skip pixels: walk the line between
        let took = false;
        for (const { id, maxH, r } of boxes) {
          const W = r.width + 2 * OVER, tall = 2 + amt * maxH;
          let bins = sw[id], n = 0, sum = 0;
          for (let s = 1; s <= steps; s++) {
            const px = x0 + (x - x0) * s / steps, py = y0 + (y - y0) * s / steps;
            if (py < r.top - tall - 12 || py > r.top + 16 || px < r.left - OVER - 14 || px > r.right + OVER + 14) continue;
            bins = bins || (sw[id] = Array(BINS).fill(0));
            for (let i = 0; i < BINS; i++) {
              const dist = Math.abs(r.left - OVER + (i + 0.5) * W / BINS - px), reach = Math.max(13, W / BINS); // always at least one piece wide
              if (dist > reach + 9) continue;
              const want = amt * (dist <= reach ? 1 : 1 - (dist - reach) / 9);
              if (want > bins[i] + 0.004) { sum += (want - bins[i]) / amt; n++; bins[i] = want; }
            }
          }
          if (!n) continue;
          took = true;
          flurry(Math.max(r.left, Math.min(r.right, x)), r.top - tall * 0.4, x - x0, Math.min(6, 1 + sum * W / BINS * tall / 40));
        }
        if (!took) return;
        if (!broom.drawQ) broom.drawQ = requestAnimationFrame(() => {
          if (!broom) return;
          broom.drawQ = 0;
          drawCaps();
        });
      }
      // Powder off the bristles: thrown the way the broom goes, then it falls.
      let flecks = 0;
      function flurry(x, y, dx, count) {
        if (calm() || document.hidden) return;
        for (let i = 0; i < count && flecks < 90; i++) {
          const size = 1.5 + Math.random() * 3.5;
          const el = c.el('i', { className: 'pbn-fleck' });
          el.style.cssText = 'left:' + (x + (Math.random() - 0.5) * 26) + 'px;top:' + (y + (Math.random() - 0.5) * 8) + 'px;width:' + size + 'px;height:' + size + 'px';
          document.body.append(el);
          flecks++;
          const vx = Math.max(-70, Math.min(70, dx * 2.2)) * (0.4 + Math.random()) + (Math.random() - 0.5) * 34, up = 6 + Math.random() * 20, fall = 50 + Math.random() * 90;
          const a = el.animate([
            { transform: 'translate(0,0)', opacity: 1, easing: 'cubic-bezier(.2,.7,.5,1)' },
            { transform: 'translate(' + vx * 0.55 + 'px,' + -up + 'px)', opacity: 1, offset: 0.3, easing: 'cubic-bezier(.5,0,.9,.6)' },
            { transform: 'translate(' + vx + 'px,' + fall + 'px)', opacity: 0 },
          ], { duration: 650 + Math.random() * 600 });
          a.onfinish = a.oncancel = () => { el.remove(); flecks--; };
        }
      }
      let capPreviewT = null;
      function capsPreview() {
        clearTimeout(capPreviewT);
        broomOff();
        sweptPreview = {};
        capForce = 1; drawCaps();
        const end = () => {
          if (broom) { capPreviewT = setTimeout(end, 2000); return; } // still sweeping
          capForce = 0; drawCaps();
        };
        capPreviewT = setTimeout(end, 15000);
      }

      touchesApi = { bat, flinch, bleed, dawnPreview, burn, weatherPreview, capsPreview };

      // ---- Triggers
      let lastGm = null, timer = null;
      function tick() {
        const gm = gameMin();
        if (BAT && lastGm !== null && lastGm >= 1380 && gm < 60 && !document.hidden) bat(); // just struck midnight
        // 6 AM: the night ends (the clock jumps to 6 PM), and the page burns.
        if (DAWN && lastGm !== null && lastGm >= 350 && lastGm < 360 && (gm < 350 || gm >= 360) && !document.hidden && !preview) burn();
        lastGm = gm;
        if (!preview && !burning) setGlow(DAWN ? dawnLevel(gm) : 0);
      }
      const onRoll = e => {
        if (!ROLLS || document.hidden) return;
        const d = e.detail || {};
        if (d.botch) flinch();
        else if (d.tens >= 3) bleed();
      };

      c.addStyle(String.raw`
        .pbn-bat-fly { position: fixed; z-index: 2400; pointer-events: none; }
        .pbn-bat { position: relative; width: 56px; height: 30px; }
        .pbn-bat svg { display: block; fill: #33191f; filter: drop-shadow(0 0 1px #f3e6cfcc) drop-shadow(0 0 6px #e0b84a66); }
        .pbn-drip { position: fixed; z-index: 2400; pointer-events: none; width: 0; }
        .pbn-drip__trail { position: absolute; left: -1.5px; top: 0; width: 3px; border-radius: 0 0 2px 2px; background: linear-gradient(#4a0306, #7d0a0e); }
        .pbn-drip svg { position: absolute; left: 0; top: 0; display: block; filter: drop-shadow(0 1px 1px #000a); }
        .pbn-burn { position: fixed; inset: 0; width: 100%; height: 100%; z-index: 2450; pointer-events: none; }
        /* Weather sits under everything (the panels cover it); header and footer let some of it through. */
        .pbn-wx { position: fixed; inset: 0; width: 100%; height: 100%; z-index: -1; pointer-events: none; }
        .pbn-wx-img { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; }
        .pbn-caps { position: fixed; inset: 0; z-index: 1900; pointer-events: none; overflow: hidden; }
        .pbn-caps svg { position: absolute; overflow: visible; filter: drop-shadow(0 1px 1px #0009); }
        .pbn-broom-btn { position: fixed; z-index: 1901; width: 30px; height: 30px; padding: 1px 2px; border: 0; background: none; cursor: pointer; opacity: .55; transition: opacity .2s; }
        .pbn-broom-btn svg { display: block; filter: drop-shadow(0 1px 1px #000a); }
        .pbn-broom-btn:hover, .pbn-broom-btn:focus-visible { opacity: 1; }
        .pbn-broom-btn--out, .pbn-broom-btn--out:hover { opacity: .25; }
        .pbn-broom { position: fixed; left: 0; top: 0; z-index: 2400; pointer-events: none; }
        .pbn-broom svg { display: block; transform-origin: 80% 15%; transition: transform .14s ease-out; filter: drop-shadow(0 2px 2px #0008); }
        .pbn-fleck { position: fixed; z-index: 2399; pointer-events: none; border-radius: 50%; background: #f4f8ff; box-shadow: 0 0 2px #dfe9ff; }
        html[data-pbn-wx] .pbn-header { background: linear-gradient(#12101aa8, #1a1420a8) !important; }
        html[data-pbn-wx] .pbn-footer { background: #0c090d9e !important; }
        .pbn-dawn {
          position: fixed; inset: 0; z-index: 2300; pointer-events: none; transition: box-shadow 2s linear;
          box-shadow: inset 0 0 calc(40px + 90px * var(--pbn-dawn, 0)) calc(4px + 26px * var(--pbn-dawn, 0)) rgba(255, 128, 40, calc(0.08 + 0.32 * var(--pbn-dawn, 0)));
        }
      `);

      c.onRoute(c.isPlay, () => {
        lastGm = null;
        tick();
        timer = setInterval(tick, 10000);
        window.addEventListener('pbn-roll', onRoll);
        if (WX) { wxSync(); wxTimer = setInterval(wxSync, 2000); }
        if (CAPS) { capsTick(); capTimer = setInterval(capsTick, 2000); window.addEventListener('resize', drawCaps); }
      }, () => {
        clearInterval(timer);
        window.removeEventListener('pbn-roll', onRoll);
        setGlow(0);
        clearInterval(wxTimer); clearTimeout(wxPreviewT);
        cancelAnimationFrame(wxRaf); wxRaf = 0; wxForced = null; wxReal = null;
        dropLayers(); document.documentElement.removeAttribute('data-pbn-wx');
        clearInterval(capTimer); clearTimeout(capPreviewT); capForce = 0;
        window.removeEventListener('resize', drawCaps);
        if (CAPS) capsSave();
        broomOff();
        capLayer?.remove(); capLayer = null;
        placeBroom();
      });
    },
  });

  // ==========================================================================
  // MODULE: Moon Phase
  // ==========================================================================

  defineModule({
    id: 'moon',
    name: 'Moon Phase',
    description: 'A small moon in the room panel, next to the weather. Hover it for the phase, click it for the next new and full moon.',
    note: 'Worked out from the date, since the game follows the real moon but doesn\'t show it while you play. Around a change it can be a day off; "Ask the game" in the moon\'s window checks.',
    settings: [
      { key: 'lunacy', label: 'Show the frenzy difficulty for the Lunacy flaw (+0 to +3)', type: 'toggle', default: false },
    ],
    start(c) {
      const LUNACY = opt('moon', 'lunacy', false);
      const DAY = 86400000, SYNODIC = 29.530588853 * DAY;
      const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14); // a known new moon to count from
      const NAMES = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent'];
      // Lunacy, from the flaw's own text: crescent +1, half and gibbous +2, full
      // +3. The new moon isn't in it, so nothing is added. Same order as NAMES.
      const FRENZY = [0, 1, 2, 2, 3, 2, 2, 1];
      // How far through the cycle: 0 new, 0.25 first quarter, 0.5 full, 0.75 last quarter.
      const cycle = (t = Date.now()) => ((t - NEW_MOON) % SYNODIC + SYNODIC) % SYNODIC / SYNODIC;
      const indexOf = a => Math.round(a * 8) % 8;
      const nameOf = a => NAMES[indexOf(a)];
      const lit = a => Math.round((1 - Math.cos(2 * Math.PI * a)) / 2 * 100);
      const until = (target, now) => ((target - cycle(now)) % 1 + 1) % 1 * SYNODIC;
      const dayText = ms => { const d = Math.round(ms / DAY); return d < 1 ? 'today' : d === 1 ? 'in 1 day' : `in ${d} days`; };

      // When the frenzy difficulty changes next, and to what.
      function nextFrenzy(now) {
        const from = indexOf(cycle(now));
        for (let i = 1; i <= 8; i++) {
          const v = FRENZY[(from + i) % 8];
          if (v !== FRENZY[from]) return { v, ms: until(((from + i - 0.5) / 8) % 1, now) };
        }
        return null;
      }

      // The moon as seen from Philadelphia: the lit side is on the right while it grows.
      function moonSvg(a, size) {
        const wax = a < 0.5, k = Math.cos(2 * Math.PI * a), rx = Math.abs(k * 10).toFixed(2);
        const sweep = k > 0 ? 0 : 1; // crescent: the edge of the light curves the same way as the rim
        const box = c.el('span', { className: 'pbn-moon__pic' });
        box.innerHTML = `<svg viewBox="-12 -12 24 24" width="${size}" height="${size}" aria-hidden="true"><circle r="10" fill="#2b2424" stroke="#6b5f52" stroke-width="1"/>`
          + `<path d="M0 -10 A10 10 0 0 1 0 10 A${rx} 10 0 0 ${sweep} 0 -10 Z" fill="#efe6cf"${wax ? '' : ' transform="scale(-1 1)"'}/></svg>`;
        return box;
      }

      const dateText = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
      function lunacyLine(a, now) {
        const next = nextFrenzy(now);
        return c.el('div', { className: 'pbn-moon-menu__lunacy' }, 'Lunacy: frenzy difficulty ', c.el('b', { textContent: '+' + FRENZY[indexOf(a)] }),
          c.el('div', { className: 'pbn-moon-menu__lit', textContent: `+${next.v} from about ${dateText(now + next.ms)}` }));
      }

      function buildMenu() {
        const now = Date.now(), a = cycle(now);
        const menu = c.el('div', { className: 'pbn-tk-menu pbn-moon-menu' });
        menu.setAttribute('role', 'dialog');
        menu.setAttribute('aria-label', 'Moon phase');
        const next = [['New Moon', 0], ['First Quarter', 0.25], ['Full Moon', 0.5], ['Last Quarter', 0.75]]
          .map(([name, at]) => ({ name, ms: until(at, now) })).sort((x, y) => x.ms - y.ms);
        const ask = c.el('button', { type: 'button', className: 'pbn-tk-btn', textContent: 'Ask the game', title: 'Reads the phase the game shows on its homepage' });
        const says = c.el('div', { className: 'pbn-moon-menu__says' });
        says.setAttribute('aria-live', 'polite');
        // The homepage's public summary. Only ever read on this click.
        ask.addEventListener('click', async () => {
          ask.disabled = true;
          says.textContent = 'Asking…';
          let label = '';
          try {
            const r = await fetch('/api/public/night', { headers: { Accept: 'application/json' }, credentials: 'omit' });
            if (r.ok) label = String((await r.json())?.moon?.label || '').slice(0, 40);
          } catch (e) { /* said below */ }
          ask.disabled = false;
          says.replaceChildren(...(label ? ['The game says: ', c.el('b', { textContent: label })] : ["The game didn't answer. Try again later."]));
        });
        menu.append(
          c.el('div', { className: 'pbn-moon-menu__now' }, moonSvg(a, 46),
            c.el('div', {}, c.el('div', { className: 'pbn-moon-menu__name', textContent: nameOf(a) }), c.el('div', { className: 'pbn-moon-menu__lit', textContent: lit(a) + '% lit' }))),
          LUNACY ? lunacyLine(a, now) : '',
          c.el('table', { className: 'pbn-moon-menu__next' }, c.el('tbody', {}, ...next.map(n => c.el('tr', { className: /New|Full/.test(n.name) ? 'pbn-moon-menu__main' : '' },
            c.el('td', { textContent: n.name }), c.el('td', { textContent: dateText(now + n.ms) }), c.el('td', { textContent: dayText(n.ms) }))))),
          c.el('div', { className: 'pbn-moon-menu__note', textContent: 'Worked out from the date. The game may change phase a day earlier or later.' }),
          c.el('div', { className: 'pbn-moon-menu__ask' }, ask, says));
        return menu;
      }

      let btn = null, drawn = '';
      function sync() {
        const row = document.querySelector('.weather-time-row');
        if (!row) return;
        if (!btn) {
          btn = c.el('button', { type: 'button', className: 'pbn-moon' });
          btn.setAttribute('aria-haspopup', 'dialog');
          btn.addEventListener('mousedown', e => e.preventDefault()); // the command box keeps the focus
          btn.addEventListener('click', () => c.togglePopover(btn, buildMenu, { closeOnScroll: true }));
        }
        if (btn.parentElement !== row) row.append(btn);
        const now = Date.now(), a = cycle(now);
        const nw = until(0, now), fu = until(0.5, now);
        const [first, second] = nw < fu ? [['New moon', nw], ['full moon', fu]] : [['Full moon', fu], ['new moon', nw]];
        const title = `${nameOf(a)}, ${lit(a)}% lit\n${first[0]} ${dayText(first[1])}, ${second[0]} ${dayText(second[1])}`
          + (LUNACY ? `\nLunacy: frenzy difficulty +${FRENZY[indexOf(a)]}` : '');
        if (title === drawn) return;
        drawn = title;
        btn.title = title;
        btn.setAttribute('aria-label', 'Moon: ' + nameOf(a) + (LUNACY ? ', frenzy difficulty +' + FRENZY[indexOf(a)] : ''));
        btn.replaceChildren(moonSvg(a, 30), ...(LUNACY ? [c.el('span', { className: 'pbn-moon__frenzy', textContent: '+' + FRENZY[indexOf(a)] })] : []));
      }

      c.addStyle(`
        .pbn-moon { flex: none; align-self: center; margin-left: auto; padding: 3px; border: 0; border-radius: 50%; background: none; cursor: pointer; line-height: 0; }
        .pbn-moon__frenzy { display: block; margin-top: 3px; color: #f3e6cf; font: 1rem/1.1 Georgia, 'Times New Roman', serif; text-align: center; }
        .pbn-moon:has(.pbn-moon__frenzy) { border-radius: 6px; }
        .pbn-moon-menu__lunacy { margin-top: 10px; }
        .pbn-moon-menu__lunacy b { color: #e0b84a; font-size: 1.2rem; }
        .pbn-moon svg { filter: drop-shadow(0 0 3px #efe6cf40); }
        .pbn-moon:hover svg, .pbn-moon:focus-visible svg { filter: drop-shadow(0 0 5px #efe6cfa0); }
        .pbn-moon:focus-visible { outline: 2px solid #e0b84a; }
        .pbn-moon-menu { min-width: 290px; padding: 14px 16px; color: #c4b49a; font-size: 1.05rem; line-height: 1.45; }
        .pbn-moon-menu__now { display: flex; align-items: center; gap: 14px; }
        .pbn-moon-menu__now .pbn-moon__pic { line-height: 0; }
        .pbn-moon-menu__name { color: #f3e6cf; font-size: 1.3rem; }
        .pbn-moon-menu__lit { color: #9a8a7a; }
        .pbn-moon-menu__next { width: 100%; margin: 12px 0 8px; border-collapse: collapse; }
        .pbn-moon-menu__next td { padding: 4px 0; border-top: 1px solid #5a121266; }
        .pbn-moon-menu__next td + td { padding-left: 14px; }
        .pbn-moon-menu__next td:last-child { text-align: right; color: #9a8a7a; }
        .pbn-moon-menu__main td:not(:last-child) { color: #f3e6cf; }
        .pbn-moon-menu__note { color: #9a8a7a; font-size: .95rem; font-style: italic; }
        .pbn-moon-menu__ask { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 12px; margin-top: 12px; }
        .pbn-moon-menu__ask .pbn-tk-btn { font-size: 1rem; }
        .pbn-moon-menu__says b { color: #f3e6cf; font-weight: normal; }
      `);

      let timer = null;
      c.onRoute(c.isPlay, () => { sync(); timer = setInterval(sync, 1000); }, () => { clearInterval(timer); btn?.remove(); btn = null; drawn = ''; });
    },
  });

  // ==========================================================================
  // MODULE: Playtime
  // ==========================================================================

  let playtimeApi = null;

  defineModule({
    id: 'playtime',
    name: 'Playtime',
    description: "Counts your time on the play page, per character. A quiet stretch without clicks, typing or scrolling counts if you're back within 30 minutes. Longer than that, none of it counts.",
    note: 'It shows in the toolkit\'s part of the Settings tab. Hover it to see every character.',
    actions: [{ label: 'Reset playtime…', run: () => playtimeApi?.reset() }],
    start(c) {
      const KEY = 'pbn-playtime'; // { until: ms timestamp counted up to (any tab), chars: { [character]: ms } }
      const IDLE = 30 * 60 * 1000;
      const TICK = 10 * 1000;
      const load = () => {
        try { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); if (v && typeof v === 'object' && v.chars && typeof v.chars === 'object') return v; } catch (e) { /* fresh */ }
        return { until: 0, chars: {} };
      };
      // Time counts only up to your last input. A gap between two inputs
      // counts if it was 30 minutes or less (reading along); a longer one
      // counts not at all, not even its first 30 minutes.
      let lastInput = Date.now(); // loading the page counts as being here
      let countFrom = lastInput;  // nothing before this counts (page load, or the end of an away gap)
      let timer = null;
      // Being there means clicking, typing or scrolling (wheel, touch;
      // dragging the scrollbar is a click). Just moving the mouse doesn't
      // count: nobody plays by only moving it, and it fires whenever the
      // pointer crosses the window on its way somewhere else. Not "scroll"
      // either: the chat scrolls itself whenever a message arrives. Nor
      // script-made events (isTrusted is false, e.g. the toolkit pressing
      // Enter for a command button).
      const touch = e => {
        if (!e.isTrusted) return;
        const now = Date.now();
        if (now - lastInput > IDLE) countFrom = now;
        lastInput = now;
      };
      const INPUT = ['pointerdown', 'keydown', 'wheel', 'touchstart'];

      // Counted: from where this tab (or another one) stopped counting, up to
      // the last input.
      function tick() {
        const who = c.getCharName();
        if (!who) return;
        const data = load();
        const start = Math.max(countFrom, Number(data.until) || 0);
        const end = lastInput;
        if (end <= start) return;
        data.chars[who] = (Number(data.chars[who]) || 0) + (end - start);
        data.until = end;
        try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) { return; }
        show();
      }
      const fmt = ms => { const m = Math.floor(ms / 60000); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm'; };
      function show() {
        const out = document.querySelector('.pbn-tk-playtime');
        if (!out) return;
        const { chars } = load();
        const who = c.getCharName();
        const total = Object.values(chars).reduce((a, b) => a + (Number(b) || 0), 0);
        const text = 'Playtime: ' + (who ? who + ' ' + fmt(Number(chars[who]) || 0) + ' · ' : '') + 'all characters ' + fmt(total);
        if (out.textContent !== text) out.textContent = text;
        out.title = Object.entries(chars).sort((a, b) => b[1] - a[1]).map(([n, ms]) => n + ': ' + fmt(ms)).join('\n')
          + '\n\nCounts while the play page is open. Time without touching it counts only if you were back within 30 minutes.';
      }
      playtimeApi = {
        show,
        reset() {
          if (!confirm('Reset the playtime of every character to zero? This can\'t be undone.')) return;
          try { localStorage.setItem(KEY, JSON.stringify({ until: Date.now(), chars: {} })); } catch (e) { /* nothing to reset */ }
          show();
        },
      };
      c.onRoute(c.isPlay, () => {
        lastInput = countFrom = Date.now();
        INPUT.forEach(t => window.addEventListener(t, touch, { capture: true, passive: true }));
        timer = setInterval(tick, TICK);
      }, () => {
        tick();
        clearInterval(timer);
        INPUT.forEach(t => window.removeEventListener(t, touch, { capture: true }));
      });
    },
  });

  // ==========================================================================
  // MODULE: Type Anywhere
  // ==========================================================================

  defineModule({
    id: 'typeanywhere',
    name: 'Type Anywhere',
    description: 'Start typing anywhere on the play page and it goes into the command box, as long as no other text field is selected.',
    note: 'Shortcuts with Ctrl, Alt or Cmd, the arrow keys, Space, Enter and Esc keep doing what they did.',
    defaultOff: true,
    start(c) {
      // A typed character with nothing editable focused goes to the end of
      // the command box, which keeps the focus for the rest. Skipped while a
      // dialog is open (the game's or the toolkit's), so it never types into
      // the box behind one.
      const editable = el => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
      const dialogOpen = () => !!document.querySelector('.q-dialog, [aria-modal="true"]');
      function onKey(e) {
        if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
        if (e.key.length !== 1 || e.key === ' ') return; // only visible characters; Space keeps scrolling
        if (editable(document.activeElement) || dialogOpen()) return;
        const input = c.findCommandInput();
        if (!input || input.disabled || input.readOnly) return;
        e.preventDefault();
        input.focus();
        c.setNativeValue(input, input.value + e.key);
        input.setSelectionRange(input.value.length, input.value.length);
      }
      c.onRoute(c.isPlay, () => document.addEventListener('keydown', onKey), () => document.removeEventListener('keydown', onKey));
    },
  });

  // ==========================================================================
  // MODULE: Retainer Line
  // ==========================================================================

  defineModule({
    id: 'retainer',
    name: 'Retainer Line',
    description: 'A second line above the command box for playing your retainer. Type and press Enter to pose them; the buttons send heel, follow and home.',
    note: "Open the game's /retainer window once so it learns who your retainers are. It opens by itself when one is in the room with you and folds into a small tab when none is. Start with / for any other order: /tend, /guard, /errand silver stock 3.",
    settings: [
      { key: 'auto', label: 'Open when a retainer is in the room with you', type: 'toggle', default: true },
    ],
    start(c) {
      // Never asks the server anything. The names come from the game's own
      // /retainer window: whenever it loads your household, the answer
      // ("retainer:state") is listened to and the names are kept per
      // character. Whether one is with you comes from the room's occupant
      // list, the same one Who's Here uses, matched by name.
      const AUTO = opt('retainer', 'auto', true);
      const KEY = 'pbn-retainer'; // { [character]: { names: [..], pick: name } }
      const ORDERS = [['heel', 'Come to you'], ['follow', 'Follow you as you move'], ['home', 'Go home']];
      const keyOf = s => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();

      let sock = null, tickT = null, wasHere = null, open = false, hereSet = new Set();
      let box = null, tab = null, line = null, who = null, stat = null, input = null;

      const charKey = () => keyOf(c.getCharName());
      function loadAll() { try { const m = JSON.parse(localStorage.getItem(KEY) || '{}'); return m && typeof m === 'object' ? m : {}; } catch (e) { return {}; } }
      function mine() {
        const v = loadAll()[charKey()];
        return v && typeof v === 'object' && Array.isArray(v.names) ? v : { names: [], pick: null };
      }
      function saveMine(v) {
        const k = charKey();
        if (!k) return;
        try { const m = loadAll(); m[k] = v; localStorage.setItem(KEY, JSON.stringify(m)); } catch (e) { /* session only */ }
      }
      const list = () => mine().names.filter(n => typeof n === 'string' && n.trim()).map(n => n.trim());
      const withYou = n => hereSet.has(keyOf(n));
      function current() {
        const all = list(), pick = mine().pick;
        return all.find(n => keyOf(n) === keyOf(pick)) || all.find(withYou) || all[0] || null;
      }
      function setPicked(name) { const v = mine(); v.pick = name; saveMine(v); }

      // Only the names are kept; the rest of the answer is left alone.
      function onState(d) {
        if (!d || typeof d !== 'object' || !Array.isArray(d.retainers) || !charKey()) return;
        const names = d.retainers.map(r => (r && typeof r.name === 'string' ? r.name.trim() : '')).filter(Boolean);
        const v = mine();
        v.names = names;
        if (v.pick && !names.some(n => keyOf(n) === keyOf(v.pick))) v.pick = null;
        saveMine(v);
        render();
      }
      function attach() {
        const s = c.findSocket();
        if (s === sock) return;
        sock?.off('retainer:state', onState);
        sock = s;
        sock?.on('retainer:state', onState);
      }

      function send(rest) {
        const name = current();
        if (!name || !rest) return;
        c.sendCommand(`/retainer ${name} ${rest}`).then(() => {
          // sendCommand puts the focus in the command box; hand it back.
          if (open && input?.isConnected) input.focus();
        });
      }

      function build() {
        tab = c.el('button', { type: 'button', className: 'pbn-ret__tab' });
        tab.addEventListener('click', () => { open = !open; render(); if (open) input.focus(); });
        who = c.el('select', { className: 'pbn-ret__who', title: 'Which retainer' });
        who.addEventListener('change', () => { setPicked(who.value); render(); input.focus(); });
        stat = c.el('span', { className: 'pbn-ret__stat' });
        input = c.el('input', { type: 'text', className: 'pbn-ret__in', autocomplete: 'off', spellcheck: true, maxLength: 2000 });
        input.setAttribute('aria-label', 'Pose your retainer');
        input.addEventListener('keydown', e => {
          e.stopPropagation(); // the game's own key handlers stay out of this box
          if (e.key === 'Escape') { input.blur(); return; }
          if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
          e.preventDefault();
          const t = input.value.trim();
          if (!t) return;
          const order = t.match(/^[\/!]\s*(.+)$/);
          send(order ? order[1] : 'pose ' + t);
          input.value = '';
        });
        const btns = ORDERS.map(([o, title]) => {
          const b = c.el('button', { type: 'button', className: 'pbn-ret__btn', textContent: o, title });
          b.addEventListener('click', () => send(o));
          return b;
        });
        const close = c.el('button', { type: 'button', className: 'pbn-ret__btn pbn-ret__close', textContent: '▾', title: 'Fold away' });
        close.addEventListener('click', () => { open = false; render(); });
        // The game's own household window; opening it also refreshes the names.
        const house = c.el('button', { type: 'button', className: 'pbn-ret__btn pbn-ret__house', textContent: 'household', title: 'Open your household (/retainer)' });
        house.addEventListener('click', () => c.sendCommand('/retainer'));
        line = c.el('div', { className: 'pbn-ret__line' }, who, stat, input, ...btns, house, close);
        box = c.el('div', { className: 'pbn-ret' }, tab, line);
      }

      function render() {
        const all = list();
        if (!all.length) { box?.remove(); return; }
        const cmd = document.querySelector('.command-bar');
        if (!cmd) return;
        if (!box) build();
        if (box.nextElementSibling !== cmd) cmd.before(box);
        const anyHere = all.some(withYou);
        if (wasHere !== anyHere) {
          // Opens when a retainer comes into the room, folds when the last one
          // goes; in between, the tab and ▾ decide.
          if (AUTO) open = anyHere;
          // A retainer turning up becomes the one the line speaks for, unless
          // the one picked is here too.
          if (anyHere) {
            const p = withYou(current()) ? current() : all.find(withYou);
            if (keyOf(mine().pick) !== keyOf(p)) setPicked(p);
          }
          wasHere = anyHere;
        }
        const name = current();
        const here = withYou(name);
        const opts = all.map(n => n + (withYou(n) ? ' ●' : ''));
        if (who.options.length !== all.length || [...who.options].some((o, i) => o.value !== all[i] || o.text !== opts[i])) {
          who.replaceChildren(...all.map((n, i) => c.el('option', { value: n, textContent: opts[i] })));
        }
        who.value = name;
        who.hidden = all.length < 2;
        stat.hidden = all.length > 1; // the picker's ● says it already
        const st = here ? 'Here with you' : 'Not in this room';
        const t = (all.length < 2 ? name + ' · ' : '') + st;
        if (stat.textContent !== t) stat.textContent = t;
        stat.title = t;
        input.placeholder = here ? `What ${name} does…  (/order for anything else)` : 'Not with you. heel calls them; /order for anything else';
        const tabText = (here ? '● ' : '') + name + (all.length > 1 ? ' +' + (all.length - 1) : '') + (open ? ' ▾' : ' ▴');
        if (tab.textContent !== tabText) tab.textContent = tabText;
        tab.title = (open ? 'Fold the retainer line away' : 'Open the retainer line') + '\n' + name + ': ' + st;
        tab.classList.toggle('pbn-ret__tab--here', here);
        tab.hidden = open;
        line.hidden = !open;
        tab.setAttribute('aria-expanded', String(open));
      }

      function tick() {
        attach();
        const r = c.roomPeople();
        if (r) hereSet = new Set(r.people.map(p => keyOf(p.name)));
        render();
      }

      c.addStyle(String.raw`
        .pbn-ret { position: relative; }
        .pbn-ret__tab {
          position: absolute; right: 14px; top: 0; transform: translateY(-50%); z-index: 2;
          padding: 0 10px; cursor: pointer; background: #140a0a; color: #9a8a7a;
          border: 1px solid #5a1212aa; border-radius: 999px; font: inherit; font-size: .9rem; line-height: 1.5;
          max-width: 60%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .pbn-ret__tab[hidden], .pbn-ret__line[hidden], .pbn-ret__who[hidden], .pbn-ret__stat[hidden] { display: none; }
        .pbn-ret__tab:hover, .pbn-ret__tab:focus-visible { color: #f3e6cf; border-color: #e0b84a; outline: none; }
        .pbn-ret__tab--here { color: #e8ddd0; border-color: #6b5836; }
        .pbn-ret__line {
          display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-bottom: 8px; padding: 5px 6px;
          background: #140a0a; border: 1px solid #5a121299; border-radius: 6px; font-size: 1rem;
        }
        .pbn-ret__who, .pbn-ret__in {
          font: inherit; font-size: 1rem; color: #e8ddd0; background: #0d0608; border: 1px solid #3a2020; border-radius: 4px; padding: 4px 8px;
        }
        .pbn-ret__who { flex: none; max-width: 14em; }
        .pbn-ret__stat { flex: 0 1 auto; max-width: 20em; color: #9a8a7a; font-size: .92rem; padding: 0 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .pbn-ret__in { flex: 1 1 10em; min-width: 8em; }
        .pbn-ret__in:focus, .pbn-ret__who:focus { outline: none; border-color: #e0b84a; }
        .pbn-ret__btn {
          flex: none; cursor: pointer; font: inherit; font-size: .95rem; line-height: 1.5; padding: 2px 10px;
          background: none; color: #c4b49a; border: 1px solid #6b5836; border-radius: 999px;
        }
        .pbn-ret__btn:hover, .pbn-ret__btn:focus-visible { color: #f3e6cf; border-color: #e0b84a; outline: none; }
        .pbn-ret__close { padding: 2px 8px; }
        .pbn-ret__house { margin-left: 8px; color: #9a8a7a; border-style: dashed; }
      `);

      c.onRoute(c.isPlay, () => { tick(); tickT = setInterval(tick, 1000); }, () => {
        clearInterval(tickT);
        sock?.off('retainer:state', onState);
        sock = null; wasHere = null; hereSet = new Set();
        box?.remove(); box = null;
      });
    },
  });

  // ==========================================================================
  // MODULE: Ambiance Mix
  // ==========================================================================

  defineModule({
    id: 'mix',
    name: 'Ambiance Mix',
    description: "Separate volumes for the parts of the game's ambiance, on top of its Ambiance slider. Turn the music off and keep the rain.",
    note: "100% plays it as the game does, 0% silences it. The game's Ambiance switch has to be on.",
    settings: [
      { key: 'roomIn', label: 'Room sound indoors: music, voices (%)', type: 'number', default: 100, min: 0, max: 100 },
      { key: 'roomOut', label: 'Room sound outdoors: street noise (%)', type: 'number', default: 100, min: 0, max: 100 },
      { key: 'weather', label: 'Weather: rain, storm, wind, snow (%)', type: 'number', default: 100, min: 0, max: 100 },
      { key: 'oneshot', label: 'Occasional sounds: sirens and such (%)', type: 'number', default: 100, min: 0, max: 100 },
    ],
    start(c) {
      // The game plays its ambiance with Howler (window.Howler / window.Howl):
      // a room track from audio/ambiance/ (music or voices indoors, street
      // noise outside), a weather track from audio/weather/ and occasional
      // sounds from audio/oneshots/. Each track's Web Audio node is rewired
      // through one gain per group before the game's master volume, so the
      // game's own volumes and fades stay untouched. Anything else (the ping)
      // is left alone. A room track keeps the group it started in (indoors or
      // outdoors), so music fading out as you step outside stays silent.
      const pct = (k, d) => Math.min(100, Math.max(0, Number(opt('mix', k, d)))) / 100;
      const LEVEL = { roomIn: pct('roomIn', 100), roomOut: pct('roomOut', 100), weather: pct('weather', 100), oneshot: pct('oneshot', 100) };
      if (Object.values(LEVEL).every(v => v === 1)) return; // nothing to change
      let gains = null, ctxRef = null, timer = null, patched = false;
      const indoors = () => { try { return !!c.findPlayInstance()?.proxy?.roomStore?.currentRoom?.indoor; } catch (e) { return false; } };
      function groupOf(howl) {
        const src = String(Array.isArray(howl?._src) ? howl._src[0] : howl?._src || '');
        if (src.includes('/audio/weather/')) return 'weather';
        if (src.includes('/audio/oneshots/')) return 'oneshot';
        if (src.includes('/audio/ambiance/')) return howl.__pbnIn ?? (howl.__pbnIn = indoors() ? 'roomIn' : 'roomOut');
        return null;
      }
      function ensureGains() {
        const H = window.Howler;
        if (!H?.ctx || !H.masterGain || !H.usingWebAudio) return null;
        if (gains && ctxRef === H.ctx) return gains;
        ctxRef = H.ctx;
        gains = {};
        for (const [k, v] of Object.entries(LEVEL)) { const g = H.ctx.createGain(); g.gain.value = v; g.connect(H.masterGain); gains[k] = g; }
        return gains;
      }
      function route(howl) {
        const grp = groupOf(howl);
        if (!grp) return;
        const G = ensureGains();
        if (!G) return;
        for (const snd of howl._sounds || []) {
          const node = snd?._node;
          if (!node || typeof node.connect !== 'function' || node.__pbnGrp === grp) continue;
          try { node.disconnect(); node.connect(G[grp]); node.__pbnGrp = grp; } catch (e) { /* not a Web Audio node */ }
        }
      }
      function sweep() {
        const H = window.Howler, Howl = window.Howl;
        if (!H || !Howl) return;
        if (!patched && Howl.prototype?.play) {
          // Route a track the moment it starts, not on the next sweep.
          const play = Howl.prototype.play;
          Howl.prototype.play = function (...args) { const r = play.apply(this, args); try { route(this); } catch (e) { /* leave it */ } return r; };
          patched = true;
        }
        (H._howls || []).forEach(route);
      }
      c.onRoute(c.isPlay, () => { sweep(); timer = setInterval(sweep, 1000); }, () => clearInterval(timer));
    },
  });

  // ==========================================================================
  // MODULE: Timers & Stats
  // ==========================================================================

  let timersApi = null;

  defineModule({
    id: 'timers',
    name: 'Timers & Stats',
    description: 'Your next income, when you can learn or teach again, and how long since you last drank from each blood bond. An XP tracker that records your AP and shows when you can earn again, with a plain explanation of how XP works. Plus playtime per character.',
    note: 'The XP tab only knows the AP earned while the play page is open with the toolkit on. To fill in the past week, import the JSON file from the game\'s "download your data" there.',
    actions: [{ label: 'Open timers & stats…', run: () => timersApi?.open() }],
    start(c) {
      // Read from the play page's own copy of your character (the game's
      // characterInfo). Only these fields, nothing else from it:
      //   last_income_at, last_learned_at, last_taught_at,
      //   blood_bonds[].{bonded_to, bond_level, bond_cap, last_bonded_at},
      //   and for the AP log: character_id, name, cur_xp, spent_xp, xp_ap_balance.
      // Never any "…_until" field: the game deliberately keeps those vague.
      // The weekly XP row is the server's own answer (see loadXp); the XP tab
      // is the toolkit's own count (see the AP log).
      const DAY = 86400000, WEEK = 7 * DAY;
      const char = () => { try { return c.findPlayInstance()?.proxy?.character || null; } catch (e) { return null; } };
      const ms = v => { const t = typeof v === 'number' ? v : Date.parse(v); return Number.isFinite(t) ? t : null; };
      const when = t => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      const date = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: new Date(t).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
      function until(t) {
        const m = Math.round((t - Date.now()) / 60000);
        if (m <= 0) return 'now';
        if (m < 60) return `in ${m} min`;
        const h = Math.floor(m / 60);
        if (h < 24) return `in ${h} h ${m % 60} min`;
        return `in ${Math.floor(h / 24)} day${h >= 48 ? 's' : ''} ${h % 24} h`;
      }
      function ago(t) {
        const d = Math.floor((Date.now() - t) / DAY);
        const n = (v, u) => `${v} ${u}${v === 1 ? '' : 's'} ago`;
        if (d < 1) return 'today';
        if (d < 14) return n(d, 'day');
        if (d < 60) return n(Math.floor(d / 7), 'week');
        if (d < 730) return n(Math.floor(d / 30.44), 'month');
        return n(Math.floor(d / 365.25), 'year');
      }
      const fmtTime = msv => { const m = Math.floor(msv / 60000); return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm'; };
      const clock = t => {
        const d = new Date(t), today = new Date().toDateString() === d.toDateString();
        return d.toLocaleString([], today ? { hour: '2-digit', minute: '2-digit' } : { weekday: 'short', hour: '2-digit', minute: '2-digit' });
      };

      let panel = null, tab = 'timers', timer = null;

      // ---- AP log. The game turns every 100 AP (activity points) into 1 XP,
      // but only lets a character earn 100 AP in any 24 hours and 500 AP in
      // any 7 days, both rolling. It never says when room comes back, so the
      // toolkit keeps its own list of awards, per character, by watching the
      // play page's own copy of the character: the game updates cur_xp and
      // xp_ap_balance there on every award (socket "xp-update"). Nothing is
      // asked of the server. The total ever earned in AP, (cur_xp + spent_xp)
      // * 100 + xp_ap_balance, only goes up by awards (spending moves XP from
      // cur to spent), so a rise of 1–20 AP is one award. Bigger jumps (XP
      // handed out by staff, hunts) aren't AP and are left out.
      // { [character_id]: { name, total, seen, since, imp, awards: [[ms, ap, how]] } }
      //   how: 0 seen live, 1 earned while the toolkit wasn't watching (time is a guess), 2 from a GDPR export.
      const AP_KEY = 'pbn-ap-log', CAP_DAY = 100, CAP_WEEK = 500;
      const apAll = () => { try { const v = JSON.parse(localStorage.getItem(AP_KEY) || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (e) { return {}; } };
      const fin = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
      function apRec(r, now = Date.now()) {
        const o = r && typeof r === 'object' && !Array.isArray(r) ? r : {};
        const awards = (Array.isArray(o.awards) ? o.awards : [])
          .filter(a => Array.isArray(a) && fin(a[0]) && a[0] > now - WEEK - DAY && a[0] <= now + 60000
            && Number.isInteger(a[1]) && a[1] > 0 && a[1] <= CAP_WEEK && [0, 1, 2].includes(a[2]))
          .map(a => [a[0], a[1], a[2]]).sort((a, b) => a[0] - b[0]).slice(-3000);
        return { name: typeof o.name === 'string' ? o.name.slice(0, 120) : '', total: fin(o.total), seen: fin(o.seen), since: fin(o.since), imp: fin(o.imp), awards };
      }
      function apSave(id, rec) {
        const all = apAll();
        all[id] = rec;
        try { localStorage.setItem(AP_KEY, JSON.stringify(all)); } catch (e) { /* storage full */ }
      }
      const watched = new Set(); // characters already checked once since this page loaded
      function apSync() {
        const ch = char(), id = ch?.character_id;
        if (id == null || !/^\d+$/.test(String(id))) return;
        const [cur, spent, bal] = ['cur_xp', 'spent_xp', 'xp_ap_balance'].map(k => (ch[k] === null || ch[k] === '' ? NaN : Number(ch[k])));
        if (![cur, spent, bal].every(Number.isFinite)) return;
        const total = (cur + spent) * 100 + bal, now = Date.now(), key = String(id);
        const first = !watched.has(key);
        watched.add(key);
        const r = apRec(apAll()[key], now);
        if (r.total === total && !first) return;
        const d = r.total == null ? 0 : total - r.total;
        // Seen live: one award. On first look after a break: whatever was earned
        // meanwhile, timed now. Up to 20 AP is the login award, given the moment
        // the character logs in (just before this first look), so that time is
        // right; only more than that means play elsewhere, with a guessed time.
        if (d > 0 && (first ? d <= CAP_WEEK : d <= 20)) r.awards.push([now, d, first && d > 20 ? 1 : 0]);
        r.name = String(ch.name || r.name || '').slice(0, 120);
        r.total = total; r.seen = now;
        if (r.since == null) r.since = now;
        apSave(key, r);
        if (panel && tab === 'xp') render();
      }
      let apT = null;
      c.onRoute(c.isPlay, () => { apSync(); apT = setInterval(apSync, 2000); }, () => clearInterval(apT));

      // Window maths. awards: [[ms, ap], …]. AP earned in (T - span, T]:
      const apUsed = (aw, T, span) => aw.reduce((s, a) => (a[0] > T - span && a[0] <= T ? s + a[1] : s), 0);
      const apRoom = (aw, T) => Math.max(0, Math.min(CAP_DAY - apUsed(aw, T, DAY), CAP_WEEK - apUsed(aw, T, WEEK)));
      // The moments after T when an award leaves one of the windows.
      function apBreaks(aw, T, until = T + WEEK) {
        const out = new Set();
        for (const [t] of aw) for (const e of [t + DAY, t + WEEK]) if (e > T && e <= until) out.add(e);
        return [...out].sort((a, b) => a - b);
      }
      // Earning as fast as the windows let you from `now`: when are `need` AP in?
      // (Really 15 per post, 90 s apart at least, so this is the earliest.)
      function apPlan(aw, now, need) {
        const list = aw.filter(a => a[0] > now - WEEK).map(a => [a[0], a[1]]);
        let left = need, T = now;
        for (let guard = 0; left > 0 && guard < 400; guard++) {
          const r = apRoom(list, T);
          if (r > 0) { const x = Math.min(r, left); list.push([T, x]); left -= x; if (!left) return T; }
          const nx = apBreaks(list, T, T + 2 * WEEK)[0];
          if (nx == null) return null;
          T = nx;
        }
        return left > 0 ? null : T;
      }
      // Earning nothing more: when room grows, and by how much.
      function apFrees(aw, now, until) {
        const out = [];
        let prev = apRoom(aw, now);
        for (const T of apBreaks(aw, now, until)) {
          const r = apRoom(aw, T);
          if (r > prev) out.push([T, r - prev]);
          prev = r;
        }
        return out;
      }

      // ---- GDPR export (Account → download your data). Its XP table lists
      // every AP award, but not whose: the rows come grouped by character
      // (the time runs backwards where the next one starts), and an award
      // for a line in a scene happened the very second that line was said,
      // which the message log names. Only the last 8 days are kept, as
      // [time, AP]; nothing else is taken from the file, and it never leaves
      // the browser.
      function apFromExport(doc, now = Date.now()) {
        const T = doc && typeof doc === 'object' ? doc.tables : null;
        const rows = v => (Array.isArray(v) ? v : []);
        const firstList = o => (o && typeof o === 'object' ? Object.values(o).find(Array.isArray) || [] : []);
        if (!T || !T.character_xp_events) throw new Error("this file has no XP table (character_xp_events)");
        const exportedAt = Date.parse(doc.exported_at) || null;
        const chars = rows(firstList(T.characters)).filter(x => x && Number.isInteger(x.character_id) && typeof x.name === 'string');
        const idOf = new Map(chars.map(x => [x.name.trim().toLowerCase(), x]));
        const said = new Map();
        for (const list of Object.values(T.message_logs || {})) for (const m of rows(list)) {
          if (m && typeof m.character_name === 'string' && typeof m.created_at === 'string') {
            const s = said.get(m.created_at) || new Set();
            s.add(m.character_name.trim().toLowerCase());
            said.set(m.created_at, s);
          }
        }
        const runs = [];
        let last = '';
        for (const e of rows(firstList(T.character_xp_events))) {
          if (!e || typeof e.created_at !== 'string') continue;
          if (!runs.length || e.created_at < last) runs.push([]);
          runs[runs.length - 1].push(e);
          last = e.created_at;
        }
        const from = now - WEEK - DAY, out = {};
        for (const run of runs) {
          // Name each award for a line by who said it; the rest of the run
          // (logins, lines not found) gets the next named one's character,
          // or the last one's at the end of the run.
          const label = run.map(e => {
            const s = e.source === 'social' ? said.get(e.created_at) : null;
            return s && s.size === 1 ? [...s][0] : null;
          });
          for (let i = label.length - 2; i >= 0; i--) if (!label[i]) label[i] = label[i + 1];
          for (let i = 1; i < label.length; i++) if (!label[i]) label[i] = label[i - 1];
          run.forEach((e, i) => {
            const ap = e.ap_awarded, t = Date.parse(e.created_at), who = label[i] && idOf.get(label[i]);
            if (!who || !(e.source === 'social' || e.source === 'login') || !Number.isInteger(ap) || ap <= 0 || ap > 20 || !(t > from)) return;
            (out[who.character_id] ||= { name: who.name, awards: [] }).awards.push([t, ap]);
          });
        }
        return { exportedAt, chars: out };
      }
      function importExport() {
        const input = el('input', { type: 'file', accept: '.json,application/json' });
        input.addEventListener('change', async () => {
          const file = input.files?.[0];
          if (!file) return;
          let res;
          try { res = apFromExport(JSON.parse(await file.text())); } catch (e) { alert(`That file couldn't be read as a PbN data export: ${e.message}`); return; }
          const all = apAll(), now = Date.now(), lines = [];
          for (const [id, o] of Object.entries(res.chars)) {
            const r = apRec(all[id], now);
            // What the toolkit saw itself wins; the export fills in the time before.
            const upTo = r.since ?? Infinity;
            r.awards = r.awards.filter(a => a[2] !== 2).concat(o.awards.filter(a => a[0] < upTo).map(a => [a[0], a[1], 2]));
            r.awards.sort((a, b) => a[0] - b[0]);
            r.name ||= o.name;
            r.imp = res.exportedAt;
            all[id] = apRec(r, now);
            lines.push(`${o.name}: ${o.awards.length} award${o.awards.length === 1 ? '' : 's'}`);
          }
          try { localStorage.setItem(AP_KEY, JSON.stringify(all)); } catch (e) { alert('Not enough room in this browser to keep it.'); return; }
          const age = res.exportedAt ? Math.round((now - res.exportedAt) / 3600000) : null;
          alert(lines.length
            ? `From the last 8 days:\n${lines.join('\n')}` + (age > 12 ? `\n\nThe export is ${age} hours old. AP earned after it and before the toolkit started recording isn't in it.` : '')
            : 'No awards from the last 8 days in this export.');
          render();
        });
        input.click();
      }

      // ---- XP: the weekly cap rolls in a way only the server knows, so the
      // window asks it, exactly as the character sheet does (GET
      // /api/vtm/xp/status/<your character>), while it's open: on opening,
      // and again once a time it gave has passed. Read-only.
      let xp = null, xpFor = null, xpErr = false, xpBusy = false;
      const num = v => (Number.isFinite(Number(v)) ? Number(v) : null);
      async function loadXp() {
        const id = char()?.character_id;
        if (xpBusy || id == null || !/^\d+$/.test(String(id))) return;
        xpBusy = true;
        try {
          const r = await fetch('/api/vtm/xp/status/' + id, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
          if (!r.ok) throw new Error(String(r.status));
          const d = await r.json();
          xp = {
            usedAp: num(d?.weekUsedAp) ?? 0, capAp: num(d?.weeklyCapAp) ?? 500, remainingAp: num(d?.weeklyRemainingAp),
            canEarnNow: !!d?.canEarnNow, nextEarnAt: num(d?.nextEarnAtMs), claimed: !!d?.loginXpClaimedToday, nextLoginAt: num(d?.nextLoginXpAtMs),
          };
          xpFor = String(id); xpErr = false;
        } catch (e) { xpErr = true; }
        xpBusy = false;
        render();
      }
      const xpStale = () => !xp || xpFor !== String(char()?.character_id ?? '')
        || (xp.nextEarnAt && Date.now() >= xp.nextEarnAt) || (xp.nextLoginAt && Date.now() >= xp.nextLoginAt);
      // Shown the way the character sheet shows it ("3.4 of 5").
      const apText = ap => { const n = Math.floor(ap / 10) / 10; return n === 0 && ap > 0 ? (ap / 100).toFixed(2) : Number.isInteger(n) ? String(n) : n.toFixed(1); };
      const el = c.el;
      const row = (label, value, note, cls = '') => el('tr', { className: cls }, el('td', { textContent: label }), el('td', { textContent: value }), el('td', { className: 'pbn-ts__note', textContent: note || '' }));
      const section = (title, ...rows) => [el('tr', { className: 'pbn-ts__sec' }, el('th', { colSpan: 3, textContent: title })), ...rows];

      function timersTab() {
        const ch = char();
        if (!ch) return [el('div', { className: 'pbn-ts__empty', textContent: 'Open the play page with your character to see their timers.' })];
        const rows = [];
        // Money
        const inc = ms(ch.last_income_at);
        rows.push(...section('Money',
          inc ? row('Weekly income', when(inc + WEEK), inc + WEEK > Date.now() ? until(inc + WEEK) : 'due now') : row('Weekly income', 'unknown', 'no income recorded yet')));
        // Experience, as the server reports it
        if (xpStale() && !xpBusy) loadXp();
        if (xp && !xpStale()) {
          const used = Math.min(xp.usedAp, xp.capAp);
          const full = (xp.remainingAp ?? (xp.capAp - used)) <= 0;
          rows.push(...section('Experience',
            // Named after what the fields are, not the character sheet's labels: canEarnNow/nextEarnAtMs is
            // earning XP by playing (held back by the rolling weekly cap); loginXpClaimedToday/nextLoginXpAtMs is
            // the small amount for logging in, which the sheet calls "Nightly XP".
            row('XP from playing', apText(used) + ' of ' + xp.capAp / 100 + ' this week', !xp.canEarnNow && xp.nextEarnAt && xp.nextEarnAt > Date.now() ? 'you can earn more ' + until(xp.nextEarnAt) : 'you can earn XP now'),
            row('Login XP', !xp.claimed ? 'not received yet' : full ? 'weekly cap reached' : 'received', xp.claimed && !full && xp.nextLoginAt && xp.nextLoginAt > Date.now() ? 'next ' + until(xp.nextLoginAt) : !xp.claimed ? 'comes when you log in' : '')));
        } else {
          rows.push(...section('Experience', row('XP', xpErr ? "couldn't be loaded" : 'loading…', xpErr ? 'your character sheet shows it too' : '')));
        }
        // Disciplines: learning and teaching (7 days in between)
        const lt = (label, v) => {
          const t = ms(v);
          if (!t) return row(label, 'never', 'can do it now');
          return row(label, 'last ' + date(t) + ' (' + ago(t) + ')', t + WEEK > Date.now() ? 'again ' + until(t + WEEK) : 'can do it again now');
        };
        rows.push(...section('Disciplines', lt('Learned from someone', ch.last_learned_at), lt('Taught someone', ch.last_taught_at)));
        // Blood bonds
        const bonds = Array.isArray(ch.blood_bonds) ? ch.blood_bonds.filter(b => b && typeof b.bonded_to === 'string') : [];
        rows.push(...section('Blood bonds',
          ...(bonds.length ? bonds.map(b => {
            const t = ms(b.last_bonded_at);
            const step = Number.isFinite(b.bond_level) ? `step ${b.bond_level}${Number.isFinite(b.bond_cap) ? ' of ' + b.bond_cap : ''}` : '';
            return row(b.bonded_to, step, t ? 'last drink ' + ago(t) + ' (' + date(t) + ')' : '');
          }) : [row('None', '', '')])));
        return [el('table', {}, el('tbody', {}, ...rows)),
          el('div', { className: 'pbn-ts__foot', textContent: 'Income comes every 7 days. Experience is what the game itself reports; the XP tab has the details. Learning and teaching are assumed to need 7 days in between.' })];
      }

      function statsTab() {
        let chars = {};
        try { chars = JSON.parse(localStorage.getItem('pbn-playtime') || '{}')?.chars || {}; } catch (e) { /* none */ }
        let rolls = {};
        try { rolls = JSON.parse(localStorage.getItem('pbn-roll-log') || '{}') || {}; } catch (e) { /* none */ }
        const rollCount = n => Object.values(rolls[n] || {}).reduce((a, e) => a + (Number.isInteger(e?.n) ? e.n : 0), 0);
        const names = [...new Set([...Object.keys(chars), ...Object.keys(rolls)])]
          .sort((a, b) => (Number(chars[b]) || 0) - (Number(chars[a]) || 0) || a.localeCompare(b));
        if (!names.length) return [el('div', { className: 'pbn-ts__empty', textContent: 'Nothing counted yet. Playtime and rolls show up here once you\'ve played with the toolkit on.' })];
        const me = c.getCharName();
        const total = names.reduce((a, n) => a + (Number(chars[n]) || 0), 0);
        const rowsEl = names.map(n => el('tr', { className: n === me ? 'pbn-ts__me' : '' },
          el('td', { textContent: n }), el('td', { textContent: chars[n] ? fmtTime(Number(chars[n])) : '–' }), el('td', { textContent: String(rollCount(n) || '–') })));
        return [el('table', {}, el('tbody', {},
          el('tr', { className: 'pbn-ts__sec' }, el('th', { textContent: 'Character' }), el('th', { textContent: 'Playtime' }), el('th', { textContent: 'Rolls' })),
          ...rowsEl,
          el('tr', { className: 'pbn-ts__total' }, el('td', { textContent: 'All characters' }), el('td', { textContent: fmtTime(total) }), el('td', { textContent: String(names.reduce((a, n) => a + rollCount(n), 0) || '–') })))),
          el('div', { className: 'pbn-ts__foot', textContent: 'Playtime counts while the play page is open and you\'re active (see Playtime). Rolls are your own, counted by the Roll Log.' })];
      }

      function xpTab() {
        const ch = char();
        if (!ch) return [el('div', { className: 'pbn-ts__empty', textContent: 'Open the play page with your character to see their XP.' })];
        const bal = Number(ch.xp_ap_balance);
        if (ch.xp_ap_balance == null || !Number.isFinite(bal)) return [el('div', { className: 'pbn-ts__empty', textContent: "The game didn't send this character's AP, so there's nothing to track." })];
        const now = Date.now();
        const r = apRec(apAll()[String(ch.character_id)], now);
        const aw = r.awards.map(a => [a[0], a[1]]);
        const room = apRoom(aw, now), u24 = apUsed(aw, now, DAY), u7 = apUsed(aw, now, WEEK);
        const need = Math.max(1, 100 - bal);
        const nextXp = apPlan(aw, now, need);
        const frees = apFrees(aw, now, now + WEEK);
        const fullAt = room >= CAP_DAY ? now : [now, ...apBreaks(aw, now, now + 2 * WEEK)].find(T => apRoom(aw, T) >= CAP_DAY);
        const posts = n => `about ${Math.ceil(n / 15)} post${Math.ceil(n / 15) === 1 ? '' : 's'}`;
        const at = t => `${clock(t)} (${until(t)})`;
        if (xpStale() && !xpBusy) loadXp();
        const rows = [];
        rows.push(...section('Right now',
          row('Room to earn', room ? `${room} AP` : 'none', room ? posts(room) : frees[0] ? `+${frees[0][1]} AP at ${at(frees[0][0])}` : ''),
          row('Toward the next XP', `${bal} of 100 AP`, `${100 - bal} AP to go`),
          row('Next XP, at the earliest', nextXp == null ? 'unknown' : nextXp <= now ? 'within reach now' : clock(nextXp),
            nextXp == null ? '' : nextXp <= now ? posts(need) : `${until(nextXp)}, if you post whenever room opens`),
          row('All 100 AP free again', fullAt == null ? 'unknown' : fullAt <= now ? 'now' : clock(fullAt), fullAt > now ? until(fullAt) : '')));
        const game = xp && !xpStale() ? `the game counts ${Math.min(xp.usedAp, xp.capAp)}` : '';
        rows.push(...section('The two limits',
          row('Last 24 hours', `${u24} of ${CAP_DAY} AP`, u24 >= CAP_DAY ? 'full' : `${CAP_DAY - u24} left`),
          row('Last 7 days', `${u7} of ${CAP_WEEK} AP`, [u7 >= CAP_WEEK ? 'full' : `${CAP_WEEK - u7} left`, game].filter(Boolean).join('; '))));
        // Pieces coming back within the same minute are shown as one.
        const soon = [];
        for (const f of frees) {
          if (f[0] > now + DAY) break;
          const prev = soon[soon.length - 1];
          if (prev && Math.floor(prev[0] / 60000) === Math.floor(f[0] / 60000)) prev[1] += f[1];
          else soon.push([f[0], f[1]]);
        }
        if (soon.length) {
          rows.push(...section('Room coming back (next 24 hours)',
            ...soon.slice(0, 14).map(([t, n]) => row(clock(t), `+${n} AP`,
              aw.some(a => a[0] + DAY === t) ? 'earned 24 hours before' : 'earned 7 days before')),
            ...(soon.length > 14 ? [row('', `…and ${soon.length - 14} more`, '')] : [])));
        }
        // How much of the last 7 days the toolkit actually knows.
        const notes = [];
        const since = r.since, imp = r.imp;
        if (imp != null && since != null && imp < since - 60000) notes.push(`Your data export ends ${clock(imp)} and recording started ${clock(since)}: AP earned in between is missing.`);
        else if (imp == null && (since == null || since > now - WEEK)) notes.push(`Recorded since ${since ? clock(since) : 'now'}, so AP from before that is missing${since && since > now - DAY ? ' from both limits' : ' from the 7-day limit'}. Importing your data export fills it in.`);
        if (r.awards.some(a => a[2] === 1 && a[1] > 20 && a[0] > now - WEEK)) notes.push('Some AP was earned while the toolkit wasn\'t watching (another device or browser); its time is a guess.');
        const imBtn = el('button', { type: 'button', className: 'pbn-ts__btn', textContent: 'Import data export…', title: 'Read the JSON file from the game\'s "download your data" (only award times and AP are kept, in this browser)' });
        imBtn.addEventListener('click', importExport);
        const howBtn = el('button', { type: 'button', className: 'pbn-ts__btn', textContent: 'How XP works' });
        howBtn.addEventListener('click', () => { tab = 'how'; render(); });
        return [el('table', { className: 'pbn-ts__xp' }, el('tbody', {}, ...rows)),
          ...notes.map(n => el('div', { className: 'pbn-ts__warn', textContent: n })),
          el('div', { className: 'pbn-ts__btns' }, imBtn, howBtn),
          el('div', { className: 'pbn-ts__get' }, 'Get your data export on your ',
            el('a', { href: 'https://philadelphiabynight.net/account', target: '_blank', rel: 'noopener', textContent: 'account page' }), '.'),
          el('div', { className: 'pbn-ts__foot', textContent: 'Counted by the toolkit from the AP your character gains while the play page is open. The game only says when you are blocked, never when room comes back.' })];
      }

      function howTab() {
        const H = t => el('h3', { textContent: t });
        const P = t => el('p', { textContent: t });
        const L = (...items) => el('ul', {}, ...items.map(t => el('li', { textContent: t })));
        return [el('div', { className: 'pbn-ts__how' },
          P('Worked out from real award logs (the game\'s own data export). The game doesn\'t publish these rules, and it may change them.'),
          H('XP is made of AP'),
          P('You don\'t earn XP directly. You earn AP (activity points), and every 100 AP becomes 1 XP. Whatever is left over carries on to the next one. The thin bar under XP on your character sheet is exactly this: 45% means 45 of the 100 AP.'),
          H('What earns AP'),
          L('A line in a scene (emote, say, pose, whisper, greet): 15 AP. At most one every 90 seconds; lines in between earn nothing but cost nothing either.',
            'Logging in for the night: 20 AP.',
            'OOC talk and dice rolls: nothing.'),
          H('The two limits'),
          L('At most 100 AP in any 24 hours. That is 1 XP a day: the login plus five or six lines.',
            'At most 500 AP in any 7 days. That is 5 XP a week, so five full days in a row fill it.',
            'Both count per character. When an award would go over, you get only what still fits; that is why you sometimes see 5 or 10 AP instead of 15.'),
          H('Rolling, not resetting'),
          P('There is no reset at midnight or on Monday. Every award counts against you for exactly 24 hours (and 7 days), and then drops out on its own. Room comes back in the same pieces and at the same times you earned it.'),
          P('Example: you log in at 18:00 (20 AP) and post five times until 18:35. The next evening, nothing is free before 18:00. At 18:00 your login frees 20 AP, at 18:10 the first post frees 15, and so on until 18:35.'),
          H('Why it feels unfair sometimes'),
          L('A slow night repeats itself. If yesterday\'s 100 AP took five hours, then starting at the same time today, the room comes back over the same five hours, no matter how fast you post.',
            'Late starts stick. Starting later than yesterday is free on the night, but the next night can\'t start earlier: your earning hours creep later and later until they run past your bedtime.',
            'The week repeats too. After five full days the 7-day limit blocks two days, and after that room returns at the times of last week\'s first day, then its second, and so on.'),
          H('How to reset it'),
          L('Take a full day off from earning. 24 hours without AP empties the daily limit, and you can start whenever you like.',
            'If you play every day: after five full days, take three days off instead of the two the week forces on you. The third day frees the week as well, at no cost: you still get 5 XP per stretch.',
            'Earn right away when you log in. The login counts too, so logging in early and posting late spreads one night\'s AP over a long time.'),
          H('What the game shows'),
          P('The weekly row on the character sheet shows the 7-day count. When you can\'t earn at all, it shows "more XP in …": the moment the next piece of room comes back, which can be as small as 5 AP. It never shows the 24-hour limit. The XP tab here does, from what the toolkit has recorded.'),
          H('Outside the limits'),
          P('XP from staff and from hunts (3 XP for each hunter when the quarry falls) doesn\'t count toward these limits.'))];
      }

      function render() {
        if (!panel) return;
        panel.querySelectorAll('.pbn-ts__tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
        const body = panel.querySelector('.pbn-ts__body');
        body.textContent = '';
        body.append(...(tab === 'timers' ? timersTab() : tab === 'xp' ? xpTab() : tab === 'how' ? howTab() : statsTab()));
        panel.querySelector('.pbn-ts__sub').textContent = c.getCharName() || '';
      }
      function close() {
        if (!panel) return;
        document.removeEventListener('keydown', onKey, true);
        clearInterval(timer);
        panel.remove();
        panel = null;
      }
      const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
      function open() {
        if (panel) return;
        const tabBtn = (id, label) => {
          const b = el('button', { type: 'button', className: 'pbn-ts__tab', textContent: label });
          b.dataset.tab = id;
          b.setAttribute('role', 'tab');
          b.addEventListener('click', () => { tab = id; render(); });
          return b;
        };
        const x = el('button', { type: 'button', className: 'pbn-ts__x', textContent: '×', title: 'Close (Esc)' });
        x.addEventListener('click', close);
        const box = el('div', { className: 'pbn-ts__box' },
          el('div', { className: 'pbn-ts__head' }, el('span', { className: 'pbn-ts__title', textContent: 'Timers & Stats' }), el('span', { className: 'pbn-ts__sub' }), x),
          el('div', { className: 'pbn-ts__tabs' }, tabBtn('timers', 'Timers'), tabBtn('xp', 'XP'), tabBtn('how', 'How XP works'), tabBtn('stats', 'Stats')),
          el('div', { className: 'pbn-ts__body' }));
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-label', 'Timers and stats');
        panel = el('div', { id: 'pbn-ts-panel' }, box);
        panel.addEventListener('mousedown', e => { if (e.target === panel) close(); });
        document.addEventListener('keydown', onKey, true);
        document.body.append(panel);
        render();
        timer = setInterval(render, 30000); // "in 3 h 12 min" stays current
      }
      timersApi = { open };

      c.addStyle(`
        #pbn-ts-panel {
          position: fixed; inset: 0; z-index: 2147483400; display: flex; align-items: center; justify-content: center;
          background: rgba(0,0,0,.6); font: 17px/1.45 system-ui, 'Segoe UI', sans-serif; color: #e8ddd0;
        }
        .pbn-ts__box {
          width: min(720px, 96vw); max-height: 88vh; display: flex; flex-direction: column; box-sizing: border-box;
          background: #120a0a; border: 1px solid #5a1212; border-radius: 6px; box-shadow: 0 8px 40px #000a;
        }
        .pbn-ts__head { display: flex; align-items: baseline; gap: 12px; padding: 16px 20px 4px; }
        .pbn-ts__title { font-family: TMUnicorn, Georgia, serif; font-size: 1.55rem; color: #f3e6cf; }
        .pbn-ts__sub { color: #9a8a7a; font-size: 1rem; }
        .pbn-ts__x { margin-left: auto; background: none; border: 0; color: #9a8a7a; font-size: 1.5rem; cursor: pointer; }
        .pbn-ts__x:hover { color: #e8ddd0; }
        .pbn-ts__tabs { display: flex; gap: 4px; padding: 6px 20px 0; border-bottom: 1px solid #5a1212; }
        .pbn-ts__tab {
          padding: 7px 16px; cursor: pointer; background: none; color: #9a8a7a; border: 0; border-bottom: 2px solid transparent;
          font: inherit; font-size: 1.02rem;
        }
        .pbn-ts__tab[aria-selected="true"] { color: #f3e6cf; border-bottom-color: #9e2b2b; }
        .pbn-ts__tab:hover { color: #e8ddd0; }
        .pbn-ts__body { overflow: auto; padding: 6px 20px 16px; }
        .pbn-ts__body table { width: 100%; border-collapse: collapse; }
        .pbn-ts__body td { padding: 7px 8px; border-bottom: 1px solid #5a121233; vertical-align: top; }
        .pbn-ts__body td:first-child { color: #c4b49a; width: 34%; }
        .pbn-ts__body td:nth-child(2) { color: #f3e6cf; }
        .pbn-ts__note { color: #9a8a7a; }
        .pbn-ts__sec th {
          padding: 16px 8px 6px; text-align: left; color: #e0b84a; font-weight: 600; font-size: .82rem; letter-spacing: .08em;
          text-transform: uppercase; border-bottom: 1px solid #5a1212;
        }
        .pbn-ts__me td { background: #e0b84a12; }
        .pbn-ts__total td { font-weight: 600; border-top: 1px solid #5a1212; }
        .pbn-ts__empty { padding: 22px 4px; color: #9a8a7a; font-style: italic; }
        .pbn-ts__foot { margin-top: 12px; color: #9a8a7a; font-size: .9rem; font-style: italic; }
        .pbn-ts__warn { margin-top: 10px; padding: 8px 12px; border-left: 3px solid #e0b84a; background: #e0b84a10; color: #e8ddd0; font-size: .95rem; }
        .pbn-ts__get { margin-top: 8px; color: #9a8a7a; font-size: .95rem; }
        .pbn-ts__get a, .pbn-rc__get a {
          color: #e0b84a !important; text-decoration: underline !important; text-underline-offset: 3px; font-weight: 600; cursor: pointer;
        }
        .pbn-ts__get a::after, .pbn-rc__get a::after { content: ' ↗'; text-decoration: none; display: inline-block; }
        .pbn-ts__get a:hover, .pbn-rc__get a:hover, .pbn-ts__get a:focus-visible, .pbn-rc__get a:focus-visible { color: #f3e6cf !important; }
        .pbn-ts__btns { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
        .pbn-ts__btn {
          padding: 6px 14px; cursor: pointer; background: #1d0f0f; color: #e8ddd0; border: 1px solid #5a1212; border-radius: 4px; font: inherit; font-size: .98rem;
        }
        .pbn-ts__btn:hover, .pbn-ts__btn:focus-visible { border-color: #e0b84a; color: #f3e6cf; outline: none; }
        .pbn-ts__xp td:nth-child(2) { white-space: nowrap; }
        .pbn-ts__how { max-width: 62ch; padding-bottom: 8px; }
        .pbn-ts__how h3 { margin: 18px 0 6px; color: #e0b84a; font-size: 1.1rem; font-weight: 600; }
        .pbn-ts__how p, .pbn-ts__how li { margin: 6px 0; color: #e8ddd0; }
        .pbn-ts__how ul { margin: 4px 0; padding-left: 22px; }
        .pbn-ts__how > p:first-child { color: #9a8a7a; font-style: italic; }
      `);
    },
  });

  // ==========================================================================
  // MODULE: Year in Recap
  // ==========================================================================

  let recapApi = null;

  defineModule({
    id: 'recap',
    name: 'Year in Recap',
    description: 'A year-end review in December and January: your year in Philadelphia in numbers, from nights played and XP to words written, letters, money and crafting. Made from the game\'s "download your data" export.',
    note: 'In December and January, open it with Year in recap in the toolkit\'s part of the Settings tab and choose the JSON file. December shows the year so far; January shows the year just ended, up to 31 December. It\'s read in your browser and nothing from it is kept. Only numbers are shown, never your writing or other people\'s names.',
    actions: [{ label: 'Open year in recap…', run: () => recapApi?.open() }],
    start(c) {
      const el = c.el;
      const DAY = 86400000;
      const arr = v => (Array.isArray(v) ? v : []);
      const str = v => (typeof v === 'string' ? v : '');
      const int = v => (Number.isFinite(Number(v)) ? Number(v) : 0);
      const when = r => r && Date.parse(r.created_at || r.createdAt || r.sent_at || r.started_at || r.acquired_at || r.issued_at || r.published_at || '');
      const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
      const words = s => (str(s).match(/\S+/g) || []).length;
      const fmt = n => Math.round(n).toLocaleString();
      const pretty = s => str(s).split(':')[0].replace(/_/g, ' ');
      // A year-end review: in December the year so far, in January the year
      // just ended (to 31 December). No recap the rest of the year.
      const recapYear = (d = new Date()) => (d.getMonth() === 11 ? d.getFullYear() : d.getMonth() === 0 ? d.getFullYear() - 1 : null);

      // Everything worked out from the export; only counts and the player's
      // own character names come out of here.
      function compute(doc) {
        const T = doc && typeof doc === 'object' && !Array.isArray(doc) ? doc.tables : null;
        if (!T || typeof T !== 'object') throw new Error('no tables in it');
        // A table's rows, by role ("sender", "recipient", …) or its only list.
        const rows = (name, role) => {
          const t = T[name];
          if (!t || typeof t !== 'object') return [];
          if (role) { const k = Object.keys(t).find(x => x.toLowerCase().startsWith(role)); return arr(k && t[k]).filter(r => r && typeof r === 'object'); }
          return arr(Object.values(t).find(Array.isArray)).filter(r => r && typeof r === 'object');
        };
        const exported = Date.parse(doc.exported_at) || Date.now();
        const Y = recapYear() ?? new Date(exported).getFullYear();
        if (exported < new Date(Y, 0, 1).getTime()) throw new Error(`it was made ${new Date(exported).toLocaleDateString()}, before ${Y} began; download a fresh one`);
        const inY = r => { const t = when(r); return Number.isFinite(t) && new Date(t).getFullYear() === Y; };
        const S = { year: Y, since: Date.parse(doc.account?.created_at) || null, upTo: exported < new Date(Y + 1, 0, 1).getTime() ? exported : null };

        // Nights and hours, from the XP table (it goes back to the start).
        const xpEv = rows('character_xp_events').filter(inY);
        const loginDays = [...new Set(xpEv.filter(e => e.source === 'login').map(e => dayKey(when(e))))]
          .map(k => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m, d).getTime(); }).sort((a, b) => a - b);
        let streak = loginDays.length ? 1 : 0, run = 1;
        for (let i = 1; i < loginDays.length; i++) { run = Math.round((loginDays[i] - loginDays[i - 1]) / DAY) === 1 ? run + 1 : 1; streak = Math.max(streak, run); }
        S.nights = loginDays.length; S.streak = streak;
        S.firstNight = loginDays[0] || null;
        S.hours = Array(24).fill(0); S.days = Array(7).fill(0);
        for (const e of xpEv) if (e.source === 'social') { const d = new Date(when(e)); S.hours[d.getHours()]++; S.days[d.getDay()]++; }
        S.xpEarned = xpEv.reduce((s, e) => s + Math.max(0, int(e.xp_awarded)), 0);
        S.xpSpent = xpEv.reduce((s, e) => s - Math.min(0, int(e.xp_awarded)), 0);
        const spentOn = {};
        for (const e of xpEv) if (int(e.xp_awarded) < 0 && e.subtype) spentOn[pretty(e.subtype)] = (spentOn[pretty(e.subtype)] || 0) - int(e.xp_awarded);
        S.spentOn = Object.entries(spentOn).sort((a, b) => b[1] - a[1]);

        // Characters (yours: the only names shown).
        const chars = rows('characters');
        const alive = ch => !(ch.deleted?.data?.[0] === 1 || ch.deleted === true || ch.deleted === 1);
        const living = chars.filter(alive);
        S.chars = living.length; S.newChars = living.filter(inY).length; S.deleted = chars.length - living.length;
        S.types = {};
        for (const ch of living) S.types[str(ch.character_type) || 'other'] = (S.types[str(ch.character_type) || 'other'] || 0) + 1;
        S.topChars = living.map(ch => [str(ch.name), int(ch.cur_xp) + int(ch.spent_xp)]).filter(x => x[0]).sort((a, b) => b[1] - a[1]).slice(0, 3);

        // Words: the message log only keeps the last weeks.
        const said = rows('message_logs', 'sender').filter(inY);
        const IC = ['emote', 'say', 'pose', 'whisper', 'shout'];
        if (said.length) {
          const ts = said.map(when).filter(Number.isFinite);
          S.logFrom = Math.min(...ts); S.logTo = Math.max(...ts);
          const ic = said.filter(m => IC.includes(m.message_type));
          S.lines = ic.length; S.words = ic.reduce((s, m) => s + words(m.content), 0);
          S.looc = said.filter(m => m.message_type === 'looc').length;
          const rolls = said.filter(m => m.message_type === 'roll');
          S.rolls = rolls.length; S.botches = rolls.filter(m => /\bBOTCH\b/.test(str(m.content))).length;
          S.longest = ic.reduce((s, m) => Math.max(s, words(m.content)), 0);
          const per = {};
          for (const m of ic) if (m.character_name) per[m.character_name] = (per[m.character_name] || 0) + 1;
          S.lineChars = Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 3);
        }

        // Post.
        const sent = rows('letters', 'sender').filter(inY), got = rows('letters', 'recipient').filter(inY);
        S.lettersSent = sent.length; S.lettersGot = got.length; S.letterWords = sent.reduce((s, l) => s + words(l.body), 0);
        S.pagesSent = rows('page_messages', 'sender').filter(inY).length; S.pagesGot = rows('page_messages', 'recipient').filter(inY).length;
        S.zinesGot = rows('zine_deliveries').filter(inY).length; S.zinesWritten = rows('zine_issues').filter(inY).length;

        // Money (transfers left out: the export doesn't say which way they went).
        const eco = rows('economy_events').filter(inY);
        S.income = eco.filter(e => e.type === 'income').reduce((s, e) => s + Math.abs(int(e.amount)), 0);
        const debits = eco.filter(e => e.type === 'debit');
        S.spent = debits.reduce((s, e) => s + Math.abs(int(e.amount)), 0);
        const by = {};
        for (const e of debits) by[pretty(e.reason)] = (by[pretty(e.reason)] || 0) + Math.abs(int(e.amount));
        S.spentBy = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 3);

        // Hands and streets.
        const proj = rows('crafting_projects').filter(inY);
        S.crafted = proj.filter(p => p.status === 'complete').length; S.craftFailed = proj.filter(p => p.status === 'failed').length;
        S.recipes = rows('character_recipes').length;
        const scav = rows('scavenge_attempts').filter(inY);
        S.scav = scav.length; S.scavOk = scav.filter(s => s.outcome === 'success').length; S.scavBotch = scav.filter(s => s.outcome === 'botch').length;
        const inf = rows('influence_actions').filter(inY);
        S.influence = inf.length; S.influenceBest = inf.reduce((s, a) => Math.max(s, int(a.successes)), 0);
        S.exits = rows('discovered_exits').filter(inY).length;
        S.havens = rows('havens').length; S.vehicles = rows('vehicles').length; S.retainers = rows('retainers').length;
        S.notes = rows('player_notes').filter(inY).length; S.bugs = rows('bug_reports').filter(inY).length;
        S.boonsOwed = rows('boons', 'debtor').length; S.boonsHeld = rows('boons', 'creditor').length;
        return S;
      }

      // ---- Drawing
      const card = (title, big, label, ...lines) => el('section', { className: 'pbn-rc__card' },
        el('h3', { textContent: title }),
        big != null ? el('div', { className: 'pbn-rc__big', textContent: big }) : null,
        label ? el('div', { className: 'pbn-rc__label', textContent: label }) : null,
        ...lines.filter(Boolean).map(l => (typeof l === 'string' ? el('div', { className: 'pbn-rc__line', textContent: l }) : l)));
      const date = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'long' });
      const plural = (n, one, many = one + 's') => `${fmt(n)} ${n === 1 ? one : many}`;
      function bars(values, labels, mark) {
        const max = Math.max(1, ...values);
        return el('div', { className: 'pbn-rc__bars' }, ...values.map((v, i) => {
          const b = el('div', { className: 'pbn-rc__bar' + (i === mark ? ' pbn-rc__bar--top' : ''), title: `${labels[i]}: ${v}` },
            el('div', { className: 'pbn-rc__fill' }), el('span', { textContent: labels[i] }));
          b.firstChild.style.height = `${Math.round((v / max) * 100)}%`;
          return b;
        }));
      }

      function draw(S) {
        const out = [];
        const hr = h => `${String(h).padStart(2, '0')}:00`;
        const topHour = S.hours.indexOf(Math.max(...S.hours));
        const dayNames = [...Array(7)].map((_, i) => new Date(2024, 0, 7 + i).toLocaleDateString([], { weekday: 'short' }));
        const dayLong = i => new Date(2024, 0, 7 + i).toLocaleDateString([], { weekday: 'long' });
        const topDay = S.days.indexOf(Math.max(...S.days));
        out.push(card('Nights', fmt(S.nights), `night${S.nights === 1 ? '' : 's'} you rose in ${S.year}`,
          S.streak > 1 ? `Longest run: ${S.streak} nights in a row` : '',
          S.firstNight ? `First night: ${date(S.firstNight)}` : ''));
        if (S.hours.some(Boolean)) {
          const hourCard = card('Your hours', hr(topHour), 'the hour you played most', `Busiest night of the week: ${dayLong(topDay)}`);
          hourCard.append(bars(S.hours, S.hours.map((_, h) => (h % 6 ? '' : String(h))), topHour), bars(S.days, dayNames, topDay));
          hourCard.classList.add('pbn-rc__card--wide');
          out.push(hourCard);
        }
        out.push(card('Experience', fmt(S.xpEarned), `XP earned in ${S.year}`,
          S.xpSpent ? `${fmt(S.xpSpent)} spent` + (S.spentOn.length ? `: most on ${S.spentOn.slice(0, 3).map(([k, v]) => `${k} (${v})`).join(', ')}` : '') : '',
          S.nights ? `That's about ${(S.xpEarned / Math.max(1, S.nights)).toFixed(2)} XP per night` : ''));
        out.push(card('Characters', fmt(S.chars), `character${S.chars === 1 ? '' : 's'} in the city`,
          Object.entries(S.types).map(([k, v]) => `${v} ${k}${v === 1 ? '' : 's'}`).join(', '),
          S.newChars ? `${S.newChars} new this year` + (S.deleted ? `, ${S.deleted} let go` : '') : '',
          S.topChars.length ? `Most experienced now: ${S.topChars.map(([n, x]) => `${n} (${x} XP)`).join(', ')}` : ''));
        if (S.lines != null) {
          out.push(card('Words', fmt(S.words), `words in scenes, ${date(S.logFrom)} to ${date(S.logTo)}`,
            `${plural(S.lines, 'line')}, ${fmt(S.lines ? S.words / S.lines : 0)} words each on average`,
            S.longest ? `Longest single line: ${plural(S.longest, 'word')}` : '',
            S.looc ? `${plural(S.looc, 'LOOC line')} on the side` : '',
            S.lineChars.length > 1 ? `Most lines: ${S.lineChars.map(([n, v]) => `${n} (${fmt(v)})`).join(', ')}` : '',
            el('div', { className: 'pbn-rc__fine', textContent: 'The game only keeps the last couple of months of chat.' })));
          if (S.rolls) out.push(card('Dice', fmt(S.rolls), `rolls, ${date(S.logFrom)} to ${date(S.logTo)}`, S.botches ? `${plural(S.botches, 'botch', 'botches')} (${((S.botches / S.rolls) * 100).toFixed(1)}%)` : 'Not a single botch'));
        }
        out.push(card('Post', fmt(S.lettersSent), `letter${S.lettersSent === 1 ? '' : 's'} sent`,
          S.letterWords ? `${fmt(S.letterWords)} words of ink` : '',
          `${plural(S.lettersGot, 'letter')} received`,
          S.pagesSent || S.pagesGot ? `Pager: ${fmt(S.pagesSent)} sent, ${fmt(S.pagesGot)} received` : '',
          S.zinesGot || S.zinesWritten ? `Zines: ${fmt(S.zinesGot)} delivered to you` + (S.zinesWritten ? `, ${fmt(S.zinesWritten)} written` : '') : ''));
        if (S.income || S.spent) out.push(card('Money', `$${fmt(S.income)}`, 'came in',
          `$${fmt(S.spent)} went out` + (S.spentBy.length ? `, most on ${S.spentBy.map(([k, v]) => `${k} ($${fmt(v)})`).join(', ')}` : '')));
        const hands = [
          S.craftFailed ? `${fmt(S.craftFailed)} ruined along the way` : '',
          S.recipes ? `${plural(S.recipes, 'recipe')} known now` : '',
          S.scav ? `${plural(S.scav, 'scavenge')}, ${fmt(S.scavOk)} found something` + (S.scavBotch ? `, ${plural(S.scavBotch, 'botch', 'botches')}` : '') : '',
        ].filter(Boolean);
        if (hands.length || S.crafted) out.push(S.crafted ? card('Hands', fmt(S.crafted), `thing${S.crafted === 1 ? '' : 's'} crafted`, ...hands) : card('Hands', null, '', ...hands));
        const city = [
                    S.influence ? `${plural(S.influence, 'influence action')}` + (S.influenceBest ? `, best roll ${plural(S.influenceBest, 'success', 'successes')}` : '') : '',
          [S.havens ? plural(S.havens, 'haven') : '', S.vehicles ? plural(S.vehicles, 'vehicle') : '', S.retainers ? plural(S.retainers, 'retainer') : ''].filter(Boolean).join(', ') + (S.havens || S.vehicles || S.retainers ? ' now' : ''),
          S.boonsHeld || S.boonsOwed ? `Boons now: ${fmt(S.boonsHeld)} held, ${fmt(S.boonsOwed)} owed` : '',
          S.notes ? `${plural(S.notes, 'journal note')} written` : '',
          S.bugs ? `${plural(S.bugs, 'bug')} reported, thank you` : '',
        ].filter(Boolean);
        if (city.length || S.exits) out.push(S.exits ? card('The city', fmt(S.exits), `way${S.exits === 1 ? '' : 's'} discovered`, ...city) : card('The city', null, '', ...city));
        return out;
      }

      let panel = null;
      const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
      function close() {
        if (!panel) return;
        document.removeEventListener('keydown', onKey, true);
        panel.remove();
        panel = null;
      }
      function pick() {
        const input = el('input', { type: 'file', accept: '.json,application/json' });
        input.addEventListener('change', async () => {
          const file = input.files?.[0];
          if (!file || !panel) return;
          const body = panel.querySelector('.pbn-rc__body');
          body.textContent = '';
          body.append(el('div', { className: 'pbn-rc__intro', textContent: 'Reading…' }));
          let S;
          try { S = compute(JSON.parse(await file.text())); } catch (e) {
            body.textContent = '';
            body.append(el('div', { className: 'pbn-rc__intro', textContent: `That file couldn't be read as a PbN data export (${e.message}).` }), pickBtn());
            return;
          }
          panel.querySelector('.pbn-rc__year').textContent = String(S.year);
          body.textContent = '';
          if (S.upTo) body.append(el('div', { className: 'pbn-rc__upto', textContent: `Up to ${date(S.upTo)}, when your export was made.` }));
          body.append(el('div', { className: 'pbn-rc__grid' }, ...draw(S)));
        });
        input.click();
      }
      const pickBtn = () => { const b = el('button', { type: 'button', className: 'pbn-rc__btn', textContent: 'Choose your data export…' }); b.addEventListener('click', pick); return b; };
      function open() {
        if (panel) return;
        const x = el('button', { type: 'button', className: 'pbn-rc__x', textContent: '×', title: 'Close (Esc)' });
        x.addEventListener('click', close);
        const box = el('div', { className: 'pbn-rc__box' },
          el('div', { className: 'pbn-rc__head' },
            el('div', {}, el('div', { className: 'pbn-rc__kicker', textContent: 'Philadelphia by Night' }),
              el('div', { className: 'pbn-rc__title' }, 'Your year in the city ', el('span', { className: 'pbn-rc__year', textContent: String(recapYear() ?? '') }))), x),
          el('div', { className: 'pbn-rc__body' },
            ...(recapYear() == null
              ? [el('div', { className: 'pbn-rc__intro', textContent: 'The year in recap is a year-end review: it opens in December and January.' })]
              : [el('div', { className: 'pbn-rc__intro', textContent: `Your ${recapYear()}${new Date().getMonth() === 11 ? ' so far' : ''}. Choose the JSON file from the game's "download your data" (on your account page, linked below). It's read here in your browser; nothing from it is kept or sent anywhere. Only numbers are shown: none of your writing, and no one else's names.` }),
                pickBtn(),
                el('div', { className: 'pbn-rc__get' }, 'No export yet? Download it on your ',
                  el('a', { href: 'https://philadelphiabynight.net/account', target: '_blank', rel: 'noopener', textContent: 'account page' }), '.')])));
        box.setAttribute('role', 'dialog');
        box.setAttribute('aria-modal', 'true');
        box.setAttribute('aria-label', 'Year in recap');
        panel = el('div', { id: 'pbn-rc-panel' }, box);
        panel.addEventListener('mousedown', e => { if (e.target === panel) close(); });
        document.addEventListener('keydown', onKey, true);
        document.body.append(panel);
      }
      recapApi = { open, available: () => recapYear() != null };

      c.addStyle(`
        #pbn-rc-panel {
          position: fixed; inset: 0; z-index: 2147483400; display: flex; align-items: center; justify-content: center;
          background: rgba(0,0,0,.72); font: 17px/1.45 system-ui, 'Segoe UI', sans-serif; color: #e8ddd0;
        }
        .pbn-rc__box {
          width: min(1080px, 96vw); max-height: 92vh; display: flex; flex-direction: column; box-sizing: border-box;
          background: radial-gradient(ellipse at top, #2a0d0d, #0e0707 70%); border: 1px solid #5a1212; border-radius: 8px; box-shadow: 0 10px 50px #000c;
        }
        .pbn-rc__head { display: flex; align-items: flex-start; gap: 12px; padding: 20px 26px 10px; }
        .pbn-rc__kicker { color: #9a8a7a; letter-spacing: .14em; text-transform: uppercase; font-size: .85rem; }
        .pbn-rc__title { font-family: TMUnicorn, Georgia, serif; font-size: 2.2rem; color: #f3e6cf; line-height: 1.15; }
        .pbn-rc__year { color: #e0b84a; }
        .pbn-rc__x { margin-left: auto; background: none; border: 0; color: #9a8a7a; font-size: 1.7rem; cursor: pointer; }
        .pbn-rc__x:hover { color: #e8ddd0; }
        .pbn-rc__body { overflow: auto; padding: 8px 26px 26px; }
        .pbn-rc__get { margin-top: 14px; color: #9a8a7a; }
        .pbn-rc__upto { margin: 0 0 12px; color: #9a8a7a; font-style: italic; }
        .pbn-rc__intro { max-width: 60ch; margin: 10px 0 18px; color: #c4b49a; font-size: 1.05rem; }
        .pbn-rc__btn { padding: 10px 22px; cursor: pointer; background: #5a1212; color: #f3e6cf; border: 1px solid #9e2b2b; border-radius: 5px; font: inherit; font-size: 1.05rem; }
        .pbn-rc__btn:hover, .pbn-rc__btn:focus-visible { background: #7a1a1a; outline: none; }
        .pbn-rc__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(290px, 1fr)); gap: 14px; }
        .pbn-rc__card { background: #160b0bd9; border: 1px solid #5a121299; border-radius: 6px; padding: 16px 18px; }
        .pbn-rc__card--wide { grid-column: span 2; }
        @media (max-width: 700px) { .pbn-rc__card--wide { grid-column: auto; } }
        .pbn-rc__card h3 { margin: 0 0 6px; color: #e0b84a; font-size: .85rem; font-weight: 600; letter-spacing: .12em; text-transform: uppercase; }
        .pbn-rc__big { font-family: TMUnicorn, Georgia, serif; font-size: 2.9rem; line-height: 1.05; color: #f3e6cf; }
        .pbn-rc__label { color: #c4b49a; margin-bottom: 8px; }
        .pbn-rc__line { color: #e8ddd0; margin: 3px 0; font-size: .98rem; }
        .pbn-rc__fine { color: #9a8a7a; font-size: .85rem; font-style: italic; margin-top: 8px; }
        .pbn-rc__bars { display: flex; align-items: flex-end; gap: 3px; height: 92px; margin-top: 14px; }
        .pbn-rc__bar { flex: 1; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; }
        .pbn-rc__fill { width: 100%; min-height: 2px; background: #7a1a1a; border-radius: 2px 2px 0 0; }
        .pbn-rc__bar--top .pbn-rc__fill { background: #e0b84a; }
        .pbn-rc__bar span { height: 18px; font-size: .75rem; color: #9a8a7a; }
      `);
    },
  });

  // ==========================================================================
  // MODULE: Roll Log
  // ==========================================================================

  let rollLogApi = null;

  defineModule({
    id: 'roll-log',
    name: 'Roll Log',
    description: 'Statistics on your own rolls, per character: successes, botches, 1s and 10s for each kind of roll, next to the exact odds. No dates or single dice are kept.',
    note: 'Open it with Roll log in the toolkit\'s part of the Settings tab. Only rolls made while the page is open count.',
    actions: [{ label: 'Open roll log…', run: () => rollLogApi?.open() }],
    start(c) {
      // { [character]: { [labels|pool|diff]: { labels, pool, diff, n, dice, ones, tens, sux, botches, fails, hist: { [net]: count } } } }
      const KEY = 'pbn-roll-log';
      const norm = s => String(s || '').replace(/\s+/g, ' ').trim();
      const loadAll = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { return {}; } };
      const charName = () => c.getCharName() || 'default';

      // A roll card of yours: private ones read "You Roll...", public ones
      // "<your name> Rolls...". Others' rolls in the room are ignored, also
      // ones by a character whose longer name merely starts with yours.
      function parseCard(html) {
        if (!/roll-card/.test(html)) return null;
        const tpl = document.createElement('template');
        tpl.innerHTML = html;
        const card = tpl.content.querySelector('.roll-card');
        if (!card) return null;
        const from = norm(card.querySelector('.roll-card-from')?.textContent);
        const me = c.getCharName();
        if (!/^You Roll\b/i.test(from)) {
          const roller = from.match(/^(.+?)\s+Rolls\b/i);
          if (!me || !roller || roller[1].toLowerCase() !== norm(me).toLowerCase()) return null;
        }
        const meta = norm(card.querySelector('.roll-card-pool-meta')?.textContent).match(/Pool\s+(\d+)\s+vs\s+Diff\s+(\d+)/i);
        const faces = Array.from(card.querySelectorAll('.roll-chip')).map(ch => Number(norm(ch.textContent))).filter(n => n >= 1 && n <= 10);
        const res = norm(card.querySelector('.roll-card-result')?.textContent);
        let m, net = 0, botch = false;
        if ((m = res.match(/(\d+)\s+success/i))) net = Number(m[1]);
        else if (/botch/i.test(res)) botch = true;
        else if (!/fail/i.test(res)) return null;
        return {
          labels: norm(card.querySelector('.roll-card-pool-labels')?.textContent) || 'Custom pool',
          pool: meta ? Number(meta[1]) : faces.length, diff: meta ? Number(meta[2]) : 0,
          dice: faces.length, ones: faces.filter(f => f === 1).length, tens: faces.filter(f => f === 10).length, net, botch,
        };
      }
      // Stored entries are re-checked on every read: an imported backup or a
      // hand-edited value must never reach the table as anything but plain
      // bounded numbers and text. Returns null for an entry not worth keeping.
      const COUNT_MAX = 1e9;
      const int = (v, max = COUNT_MAX) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);
      function cleanEntry(e) {
        if (!e || typeof e !== 'object' || Array.isArray(e)) return null;
        const out = {
          labels: typeof e.labels === 'string' ? e.labels.slice(0, 200) : 'Custom pool',
          pool: int(e.pool, 100), diff: int(e.diff, 10),
          n: int(e.n), dice: int(e.dice), ones: int(e.ones), tens: int(e.tens),
          sux: int(e.sux), botches: int(e.botches), fails: int(e.fails), hist: {},
        };
        if (Object.values(out).some(v => v === null) || !out.n) return null;
        if (e.hist && typeof e.hist === 'object' && !Array.isArray(e.hist)) {
          for (const [k, v] of Object.entries(e.hist)) {
            if (/^\d{1,3}$/.test(k) && int(v) !== null) out.hist[k] = v;
          }
        }
        return out;
      }
      function cleanBook(book) {
        const out = {};
        if (!book || typeof book !== 'object' || Array.isArray(book)) return out;
        for (const [k, e] of Object.entries(book)) { const ce = cleanEntry(e); if (ce) out[k] = ce; }
        return out;
      }
      function record(r) {
        if (document.documentElement.dataset.pbnRsRunning) return; // Roll Sampler at work
        const all = loadAll();
        const book = all[charName()] = cleanBook(all[charName()]);
        const k = `${r.labels}|${r.pool}|${r.diff}`;
        const e = book[k] || (book[k] = { labels: r.labels, pool: r.pool, diff: r.diff, n: 0, dice: 0, ones: 0, tens: 0, sux: 0, botches: 0, fails: 0, hist: {} });
        e.n++; e.dice += r.dice; e.ones += r.ones; e.tens += r.tens; e.sux += r.net;
        if (r.botch) e.botches++; else if (!r.net) e.fails++;
        if (!r.botch) e.hist[r.net] = (e.hist[r.net] || 0) + 1;
        localStorage.setItem(KEY, JSON.stringify(all));
        if (panel) renderPanel();
      }

      // Messages from the play page's own lists (RP and Activity). Whatever is
      // there when we hook in is skipped, and so are history replays.
      const seen = new WeakSet();
      function drain(list) {
        let i = list.length;
        while (i > 0 && !seen.has(list[i - 1].__v_raw || list[i - 1])) i--;
        for (; i < list.length; i++) {
          const m = list[i];
          seen.add(m.__v_raw || m);
          if (m.isHistory) continue;
          const r = parseCard(m.html || '');
          if (r) {
            record(r);
            // For Night Touches: a live roll of yours (never history, never the Roll Sampler's).
            if (!document.documentElement.dataset.pbnRsRunning) window.dispatchEvent(new CustomEvent('pbn-roll', { detail: { botch: r.botch, tens: r.tens, dice: r.dice } }));
          }
        }
      }
      let hooked = null;
      function syncHook() {
        if (hooked && hooked.inst.isUnmounted) { hooked.stops.forEach(s => s()); hooked = null; }
        if (hooked) return;
        const inst = c.findPlayInstance();
        if (!inst) return;
        const p = inst.proxy;
        const stops = ['messages', 'activityMessages'].map(k => {
          p[k].forEach(m => seen.add(m.__v_raw || m));
          return p.$watch(() => { const a = p[k]; return a.length ? a[a.length - 1] : null; }, () => drain(p[k]), { flush: 'sync' });
        });
        hooked = { inst, stops };
      }

      // Exact V20 odds (no specialty, no Willpower): 1s cancel successes; no
      // successes rolled and a 1 among the dice is a botch.
      const oddsCache = new Map();
      function odds(n, diff) {
        const key = n + '|' + diff;
        if (oddsCache.has(key)) return oddsCache.get(key);
        const pHit = Math.max(0, (11 - diff) / 10);
        let dist = new Map([['0,0', 1]]);
        for (let i = 0; i < n; i++) {
          const next = new Map();
          const add = (s, o, p) => next.set(s + ',' + o, (next.get(s + ',' + o) || 0) + p);
          for (const [k, p] of dist) {
            const [s, o] = k.split(',').map(Number);
            add(s, o + 1, p * 0.1);
            add(s + 1, o, p * pHit);
            add(s, o, p * (0.9 - pHit));
          }
          dist = next;
        }
        let botch = 0, fail = 0, mean = 0;
        for (const [k, p] of dist) {
          const [s, o] = k.split(',').map(Number);
          if (s === 0 && o > 0) botch += p;
          else if (s - o <= 0) fail += p;
          else mean += p * (s - o);
        }
        const out = { botch, fail, mean };
        oddsCache.set(key, out);
        return out;
      }

      // ---- the table
      const pct = x => (x > 0 && x < 0.0005 ? '<0.1' : (100 * x).toFixed(1)) + '%';
      let panel = null;
      c.addStyle(`
        #pbn-rl-panel {
          position: fixed; inset: 0; z-index: 2147483400; display: flex; align-items: center; justify-content: center;
          background: rgba(0,0,0,.6); font: 16px/1.45 system-ui, 'Segoe UI', sans-serif; color: #e8ddd0;
        }
        .pbn-rl__box {
          width: min(1100px, 96vw); max-height: 88vh; display: flex; flex-direction: column; box-sizing: border-box;
          background: #120a0a; border: 1px solid #5a1212; border-radius: 6px; box-shadow: 0 8px 40px #000a;
        }
        .pbn-rl__head { display: flex; align-items: baseline; gap: 12px; padding: 16px 20px 6px; }
        .pbn-rl__title { font-family: TMUnicorn, Georgia, serif; font-size: 1.5rem; color: #f3e6cf; }
        .pbn-rl__sub { color: #9a8a7a; font-size: .95rem; }
        .pbn-rl__x { margin-left: auto; background: none; border: 0; color: #9a8a7a; font-size: 1.4rem; cursor: pointer; }
        .pbn-rl__x:hover { color: #e8ddd0; }
        .pbn-rl__body { overflow: auto; padding: 4px 20px 8px; }
        .pbn-rl__body table { width: 100%; border-collapse: collapse; font-size: .95rem; }
        .pbn-rl__body th { position: sticky; top: 0; background: #120a0a; color: #9a8a7a; font-weight: 600; font-size: .85rem; text-align: right; padding: 6px 8px; border-bottom: 1px solid #5a1212; white-space: nowrap; }
        .pbn-rl__body td { text-align: right; padding: 6px 8px; border-bottom: 1px solid #5a121244; white-space: nowrap; }
        .pbn-rl__body th:first-child, .pbn-rl__body td:first-child { text-align: left; white-space: normal; }
        .pbn-rl__body td small { color: #9a8a7a; font-size: .85em; }
        .pbn-rl__hot { color: #f0906a; }
        .pbn-rl__cool { color: #8fc48f; }
        .pbn-rl__empty { padding: 20px 0; color: #9a8a7a; font-style: italic; }
        .pbn-rl__foot { display: flex; align-items: center; gap: 8px; padding: 10px 20px 14px; border-top: 1px solid #5a1212; }
        .pbn-rl__foot span { flex: 1; color: #9a8a7a; font-size: .9rem; }
        .pbn-rl__btn { padding: 5px 14px; border-radius: 4px; border: 1px solid #9e2b2b80; background: #120a0a; color: #c4b49a; font: inherit; font-size: .95rem; cursor: pointer; }
        .pbn-rl__btn:hover { color: #e8ddd0; background: #5a121233; }
      `);
      // Observed vs expected, coloured when it's clearly off (bad luck red).
      function vs(obs, exp, n, higherIsBad) {
        const diff = obs - exp;
        const sd = Math.sqrt(Math.max(exp * (1 - exp), 1e-9) / Math.max(n, 1));
        const cls = n >= 10 && Math.abs(diff) > 2 * sd ? ((diff > 0) === higherIsBad ? 'pbn-rl__hot' : 'pbn-rl__cool') : '';
        return `<span class="${cls}">${pct(obs)}</span> <small>(${pct(exp)})</small>`;
      }
      function renderPanel() {
        const who = charName();
        const book = cleanBook(loadAll()[who]);
        const rows = Object.values(book).sort((a, b) => b.n - a.n);
        panel.querySelector('.pbn-rl__sub').textContent = `${who} · ${rows.reduce((a, e) => a + e.n, 0)} rolls`;
        const body = panel.querySelector('.pbn-rl__body');
        if (!rows.length) { body.innerHTML = '<div class="pbn-rl__empty">No rolls recorded for this character yet. Roll something (/roll) and it shows up here.</div>'; return; }
        const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
        body.innerHTML = `<table><tr><th>Roll</th><th>Dice</th><th>Diff</th><th>Rolls</th><th>Avg successes <small>(exp.)</small></th><th>Botches <small>(exp.)</small></th><th>Failures <small>(exp.)</small></th><th>1s per die</th><th>10s per die</th><th>Results</th></tr>${
          rows.map(e => {
            const o = e.diff ? odds(e.pool, e.diff) : null;
            const avg = (e.sux / e.n).toFixed(2);
            const hist = Object.entries(e.hist).sort((a, b) => a[0] - b[0]).map(([k, v]) => `${k}:${v}`).join(' ');
            return `<tr><td>${esc(e.labels)}</td><td>${esc(e.pool)}</td><td>${e.diff ? esc(e.diff) : '–'}</td><td>${esc(e.n)}</td>
              <td>${avg}${o ? ` <small>(${o.mean.toFixed(2)})</small>` : ''}</td>
              <td>${esc(e.botches)} · ${o ? vs(e.botches / e.n, o.botch, e.n, true) : pct(e.botches / e.n)}</td>
              <td>${esc(e.fails)} · ${o ? vs(e.fails / e.n, o.fail, e.n, true) : pct(e.fails / e.n)}</td>
              <td>${e.dice ? vs(e.ones / e.dice, 0.1, e.dice, true) : '–'}</td>
              <td>${e.dice ? vs(e.tens / e.dice, 0.1, e.dice, false) : '–'}</td>
              <td><small>${esc(hist || '–')}${e.botches ? ` · botch:${esc(e.botches)}` : ''}</small></td></tr>`;
          }).join('')}</table>`;
      }
      function open() {
        if (panel) return;
        panel = c.el('div', { id: 'pbn-rl-panel' });
        panel.innerHTML = `<div class="pbn-rl__box" role="dialog" aria-modal="true" aria-label="Roll log">
          <div class="pbn-rl__head"><span class="pbn-rl__title">Roll Log</span><span class="pbn-rl__sub"></span><button type="button" class="pbn-rl__x" title="Close (Esc)" aria-label="Close">×</button></div>
          <div class="pbn-rl__body"></div>
          <div class="pbn-rl__foot"><span>Expected values in brackets are the exact V20 odds without specialty or Willpower; red/green means clearly worse/better than that (after 10+ rolls). Results: successes:times.</span>
          <button type="button" class="pbn-rl__btn pbn-rl__reset">Reset this character</button><button type="button" class="pbn-rl__btn pbn-rl__close">Close</button></div></div>`;
        const close = () => { document.removeEventListener('keydown', onKey, true); panel.remove(); panel = null; };
        const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
        panel.querySelector('.pbn-rl__x').addEventListener('click', close);
        panel.querySelector('.pbn-rl__close').addEventListener('click', close);
        panel.addEventListener('mousedown', e => { if (e.target === panel) close(); });
        panel.querySelector('.pbn-rl__reset').addEventListener('click', () => {
          if (!confirm(`Delete the roll log for ${charName()}? This can't be undone.`)) return;
          const all = loadAll();
          delete all[charName()];
          localStorage.setItem(KEY, JSON.stringify(all));
          renderPanel();
        });
        document.addEventListener('keydown', onKey, true);
        document.body.append(panel);
        renderPanel();
      }
      rollLogApi = { open };

      let tick = null;
      c.onRoute(c.isPlay, () => {
        const run = () => syncHook();
        run();
        tick = setInterval(run, 1000);
      }, () => {
        clearInterval(tick);
        if (hooked) { hooked.stops.forEach(s => s()); hooked = null; }
      });
    },
  });

  // ==========================================================================
  // MODULE: Reminders
  // ==========================================================================

  let remindersApi = null;

  defineModule({
    id: 'reminders',
    name: 'Reminders',
    description: 'For what the game won\'t remind you of, like feeding a ghoul: in X hours, at a time of day (yours or the game\'s), or X days after you last did it.',
    note: 'Open it with Reminders in the toolkit\'s part of the Settings tab. They only go off while a PbN page is open; anything that came due meanwhile shows when you open one.',
    actions: [{ label: 'Open reminders…', run: () => remindersApi?.open() }],
    start(c) {
      // [{ id, char, text, kind: 'once'|'daily'|'every', due,
      //    clock?: 'game'|'mine', min?: minutes into the day (daily, every-at),
      //    n?, unit?: 'hours'|'days', last? (every) }]
      const KEY = 'pbn-reminders';
      const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
      const load = () => { try { const v = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; } };
      const save = list => { localStorage.setItem(KEY, JSON.stringify(list)); refresh(); };
      const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
      const pad = n => String(n).padStart(2, '0');

      // ---- Game clock. The game skips daytime: 6:00 PM to 6:00 AM runs over
      // one real day at half speed, then snaps back to 6:00 PM. When the night
      // starts is learned from the game itself (see sampleClock); until then
      // it's assumed to be 16:00 CET.
      const CLOCK_KEY = 'pbn-game-clock'; // { start: minutes past midnight UTC, at: when it was learned }
      let NIGHT_START_UTC = (() => {
        try { const v = JSON.parse(localStorage.getItem(CLOCK_KEY) || 'null'); if (Number.isFinite(v?.start)) return v.start; } catch (e) { /* default */ }
        return 15 * 60;
      })();
      const DUSK = 18 * 60;            // 6:00 PM
      const utcMin = ms => Math.floor(ms / MIN) % 1440;
      // The room panel's "Local Time" comes with each room update (connecting,
      // moving) and then sits unchanged, so it's only fresh at the moment it
      // changes. That moment re-anchors the clock. One game minute is two real
      // minutes, so the start is rounded to 5 real minutes.
      let lastShown = null;
      function sampleClock() {
        const m = document.querySelector('.users-here')?.textContent.match(/Local Time:\s*(\d{1,2}):(\d{2})(?:\s*([AaPp])\.?\s*[Mm]\.?)?/);
        if (!m) return;
        let h = Number(m[1]);
        if (m[3]) h = h % 12 + (/p/i.test(m[3]) ? 12 : 0); // 4:55 AM, or 04:55 after the 24-hour clock
        const shown = h * 60 + Number(m[2]);
        if (shown === lastShown) return;
        const first = lastShown === null;
        lastShown = shown;
        if (first && performance.now() > 60000) return; // drawn again from old data, not a fresh update
        const sinceDusk = ((shown - DUSK) % 1440 + 1440) % 1440;
        if (sinceDusk >= 720) return;
        const nowMin = (Date.now() / MIN) % 1440;
        const start = (Math.round(((nowMin - 2 * sinceDusk - 1) % 1440 + 1440) % 1440 / 5) * 5) % 1440;
        if (start === NIGHT_START_UTC) return;
        NIGHT_START_UTC = start;
        localStorage.setItem(CLOCK_KEY, JSON.stringify({ start, at: Date.now() }));
        LOG(`reminders: game night now starts at ${pad(Math.floor(start / 60))}:${pad(start % 60)} UTC`);
        refresh();
      }
      const gameMinAt = ms => (DUSK + Math.floor((((utcMin(ms) - NIGHT_START_UTC) % 1440 + 1440) % 1440) / 2)) % 1440;
      const fmtGame = m => `${(Math.floor(m / 60) + 11) % 12 + 1}:${pad(m % 60)} ${m >= 720 ? 'PM' : 'AM'}`;
      // Next real moment after `after` that the game clock shows game minute m.
      function nextGame(m, after) {
        const at = (NIGHT_START_UTC + 2 * (((m - DUSK) % 1440 + 1440) % 1440)) % 1440;
        let t = Math.floor(after / DAY) * DAY + at * MIN;
        while (t <= after) t += DAY;
        return t;
      }
      function nextMine(m, after) {
        const d = new Date(after);
        d.setHours(Math.floor(m / 60), m % 60, 0, 0);
        if (d.getTime() <= after) d.setDate(d.getDate() + 1);
        return d.getTime();
      }
      const nextAt = (r, after) => (r.clock === 'game' ? nextGame(r.min, after) : nextMine(r.min, after));
      const span = r => r.n * (r.unit === 'hours' ? HOUR : DAY);
      // "every N days since last done", optionally at a time of day: the
      // occurrence of that time closest to last + N days.
      const everyDue = r => (r.min == null ? r.last + span(r) : nextAt(r, r.last + span(r) - DAY / 2));

      // ---- formatting
      const fmtMine = ms => new Date(ms).toLocaleString([], {
        weekday: 'short', hour: '2-digit', minute: '2-digit',
        ...(Math.abs(ms - Date.now()) > 6 * DAY ? { day: 'numeric', month: 'short' } : {}),
      });
      function rel(ms) {
        const d = Math.abs(ms - Date.now());
        const parts = d >= DAY ? [`${Math.floor(d / DAY)}d`, `${Math.floor(d % DAY / HOUR)}h`]
          : d >= HOUR ? [`${Math.floor(d / HOUR)}h`, `${Math.floor(d % HOUR / MIN)}m`] : [`${Math.max(1, Math.round(d / MIN))}m`];
        const s = parts.filter(p => !/^0[hm]$/.test(p)).join(' ');
        return ms > Date.now() ? `in ${s}` : `${s} ago`;
      }
      const clockText = r => (r.clock === 'game' ? `${fmtGame(r.min)} game time` : `${pad(Math.floor(r.min / 60))}:${pad(r.min % 60)} your time`);
      function schedule(r) {
        if (r.kind === 'once') return r.min != null ? `once, at ${clockText(r)}` : 'once';
        if (r.kind === 'daily') return `every day at ${clockText(r)}`;
        const unit = r.n === 1 ? r.unit.slice(0, -1) : r.unit;
        return `every ${r.n} ${unit} since last done${r.min != null ? `, at ${clockText(r)}` : ''} · last done ${rel(r.last)}`;
      }
      // When it's due, in both clocks.
      const dueText = r => `${fmtMine(r.due)} your time · ${fmtGame(gameMinAt(r.due))} game · ${rel(r.due)}`;

      // ---- acting on one
      function done(id) {
        const now = Date.now();
        const list = load().flatMap(r => {
          if (r.id !== id) return [r];
          if (r.kind === 'once') return [];
          if (r.kind === 'daily') return [{ ...r, due: nextAt(r, now) }];
          const n = { ...r, last: now };
          return [{ ...n, due: everyDue(n) }];
        });
        save(list);
      }
      const snooze = id => save(load().map(r => (r.id === id ? { ...r, due: Date.now() + HOUR } : r)));
      const remove = id => save(load().filter(r => r.id !== id));

      c.addStyle(`
        #pbn-rm-banners {
          position: fixed; top: 10px; left: 50%; transform: translateX(-50%); z-index: 2147483300;
          display: flex; flex-direction: column; gap: 8px; width: min(560px, 94vw);
          font: 16px/1.4 system-ui, 'Segoe UI', sans-serif;
        }
        .pbn-rm-banner {
          display: flex; align-items: center; gap: 12px; padding: 12px 14px; box-sizing: border-box;
          background: #1c0d0d; color: #f3e6cf; border: 1px solid #e0b84a; border-radius: 6px; box-shadow: 0 8px 28px #000c;
        }
        .pbn-rm-banner__text { flex: 1; min-width: 0; }
        .pbn-rm-banner__what { font-size: 1.1rem; overflow-wrap: anywhere; }
        .pbn-rm-banner__who { color: #e0b84a; }
        .pbn-rm-banner__when { color: #9a8a7a; font-size: .9rem; margin-top: 2px; }
        .pbn-rm-btn { padding: 5px 12px; border-radius: 4px; border: 1px solid #9e2b2b80; background: #120a0a; color: #c4b49a; font: inherit; font-size: .95rem; cursor: pointer; white-space: nowrap; }
        .pbn-rm-btn:hover { color: #e8ddd0; background: #5a121233; }
        .pbn-rm-btn--primary { color: #f3e6cf; background: #9e2b2b; border-color: #9e2b2b; }
        .pbn-rm-btn--primary:hover { background: #b33434; }
        #pbn-rm-panel {
          position: fixed; inset: 0; z-index: 2147483400; display: flex; align-items: center; justify-content: center;
          background: rgba(0,0,0,.6); font: 16px/1.45 system-ui, 'Segoe UI', sans-serif; color: #e8ddd0;
        }
        .pbn-rm__box {
          width: min(760px, 96vw); max-height: 90vh; display: flex; flex-direction: column; box-sizing: border-box;
          background: #120a0a; border: 1px solid #5a1212; border-radius: 6px; box-shadow: 0 8px 40px #000a;
        }
        .pbn-rm__head { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 12px; padding: 16px 20px 6px; }
        .pbn-rm__title { font-family: TMUnicorn, Georgia, serif; font-size: 1.5rem; color: #f3e6cf; }
        .pbn-rm__now { color: #9a8a7a; font-size: .95rem; }
        .pbn-rm__x { margin-left: auto; background: none; border: 0; color: #9a8a7a; font-size: 1.4rem; cursor: pointer; }
        .pbn-rm__x:hover { color: #e8ddd0; }
        .pbn-rm__body { overflow: auto; padding: 4px 20px 12px; }
        .pbn-rm__char { margin: 14px 0 4px; color: #e0b84a; font-size: .85rem; text-transform: uppercase; letter-spacing: .8px; }
        .pbn-rm__row { display: flex; align-items: center; gap: 10px; padding: 8px 0; border-bottom: 1px solid #5a121244; }
        .pbn-rm__row > div { flex: 1; min-width: 0; }
        .pbn-rm__what { font-size: 1.05rem; color: #f3e6cf; overflow-wrap: anywhere; }
        .pbn-rm__sched, .pbn-rm__due { color: #9a8a7a; font-size: .9rem; }
        .pbn-rm__due--late { color: #f0906a; }
        .pbn-rm__empty { padding: 14px 0; color: #9a8a7a; font-style: italic; }
        .pbn-rm__form { border-top: 1px solid #5a1212; padding: 12px 20px 16px; display: flex; flex-direction: column; gap: 10px; }
        .pbn-rm__form h3 { margin: 0; font: inherit; font-size: .85rem; color: #9a8a7a; text-transform: uppercase; letter-spacing: .8px; }
        .pbn-rm__line { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
        .pbn-rm__line[hidden] { display: none; }
        .pbn-rm__form input, .pbn-rm__form select {
          padding: 5px 8px; background: #0d0707; color: #e8dcc0; border: 1px solid #5a1212; border-radius: 4px; font: inherit; font-size: .95rem;
          color-scheme: dark;
        }
        .pbn-rm__form input:focus, .pbn-rm__form select:focus { outline: none; border-color: #9e2b2b; }
        .pbn-rm__form input[type=number] { width: 5em; }
        .pbn-rm__form :disabled { opacity: .45; }
        .pbn-rm__text { flex: 1; min-width: 200px; }
        .pbn-rm__preview { color: #9a8a7a; font-size: .9rem; min-height: 1.3em; }
        .pbn-rm__preview--bad { color: #f0906a; }
      `);

      // ---- banners for what's due
      let bannerBox = null;
      function renderBanners() {
        const now = Date.now();
        const due = load().filter(r => r.due <= now).sort((a, b) => a.due - b.due);
        if (!due.length) { bannerBox?.remove(); bannerBox = null; return; }
        if (!bannerBox || !bannerBox.isConnected) { bannerBox = c.el('div', { id: 'pbn-rm-banners' }); document.body.append(bannerBox); }
        bannerBox.replaceChildren(...due.map(r => {
          const b = c.el('div', { className: 'pbn-rm-banner', role: 'alert' });
          b.innerHTML = `<span aria-hidden="true">⏰</span><div class="pbn-rm-banner__text">
            <div class="pbn-rm-banner__what">${r.char ? `<span class="pbn-rm-banner__who">${esc(r.char)}</span> — ` : ''}${esc(r.text)}</div>
            <div class="pbn-rm-banner__when">due ${rel(r.due)}${r.kind === 'every' ? ` · last done ${rel(r.last)}` : ''}</div></div>`;
          const btn = (t, fn, primary) => { const x = c.el('button', { type: 'button', className: 'pbn-rm-btn' + (primary ? ' pbn-rm-btn--primary' : ''), textContent: t }); x.addEventListener('click', fn); return x; };
          b.append(btn('Snooze 1h', () => snooze(r.id)), btn(r.kind === 'every' ? 'Done now' : 'Done', () => done(r.id), true));
          return b;
        }));
      }
      // ⏰ in the tab title while something is due, for a background tab.
      function renderTitle() {
        const base = document.title.replace(/^⏰\s*/, '');
        const want = load().some(r => r.due <= Date.now()) ? `⏰ ${base}`.trim() : base;
        if (document.title !== want) document.title = want;
      }

      // ---- the window
      let panel = null;
      function renderList() {
        const now = Date.now();
        const me = c.getCharName();
        panel.querySelector('.pbn-rm__now').textContent = `Game time now: ${fmtGame(gameMinAt(now))}`;
        const list = load().sort((a, b) => a.due - b.due);
        const body = panel.querySelector('.pbn-rm__body');
        if (!list.length) { body.innerHTML = '<div class="pbn-rm__empty">No reminders yet. Add one below.</div>'; return; }
        const chars = [...new Set(list.map(r => r.char || ''))].sort((a, b) => (b === me) - (a === me) || a.localeCompare(b));
        body.replaceChildren(...chars.flatMap(ch => [
          c.el('div', { className: 'pbn-rm__char', textContent: ch || 'No character' }),
          ...list.filter(r => (r.char || '') === ch).map(r => {
            const row = c.el('div', { className: 'pbn-rm__row' });
            row.innerHTML = `<div><div class="pbn-rm__what">${esc(r.text)}</div>
              <div class="pbn-rm__sched">${esc(schedule(r))}</div>
              <div class="pbn-rm__due${r.due <= now ? ' pbn-rm__due--late' : ''}">${r.due <= now ? 'due since' : 'next:'} ${esc(dueText(r))}</div></div>`;
            const btn = (t, title, fn) => { const x = c.el('button', { type: 'button', className: 'pbn-rm-btn', textContent: t, title }); x.addEventListener('click', fn); return x; };
            row.append(
              btn(r.kind === 'every' ? 'Done now' : 'Done', r.kind === 'once' ? 'Done: removes it' : 'Done: counts from now / moves to the next time', () => done(r.id)),
              btn('Delete', 'Delete this reminder', () => { if (confirm(`Delete "${r.text}"?`)) remove(r.id); }));
            return row;
          }),
        ]));
      }

      // A time of day in either clock: game time 6:00 PM–6:00 AM in quarter
      // hours (daytime doesn't exist in the game), or a time in your own zone.
      function timePicker() {
        const clock = c.el('select', {}, c.el('option', { value: 'game', textContent: 'game time' }), c.el('option', { value: 'mine', textContent: 'my time' }));
        const game = c.el('select', {});
        for (let m = DUSK; m !== 6 * 60 + 15; m = (m + 15) % 1440) game.append(c.el('option', { value: String(m), textContent: fmtGame(m) }));
        game.value = String(21 * 60);
        const mine = c.el('input', { type: 'time', value: '20:00' });
        const sync = () => { game.hidden = clock.value !== 'game'; mine.hidden = clock.value === 'game'; };
        clock.addEventListener('change', sync); sync();
        return {
          els: [game, mine, clock],
          get() {
            if (clock.value === 'game') return { clock: 'game', min: Number(game.value) };
            const m = mine.value.match(/^(\d\d):(\d\d)/);
            return m ? { clock: 'mine', min: Number(m[1]) * 60 + Number(m[2]) } : null;
          },
          onChange(fn) { [clock, game, mine].forEach(x => x.addEventListener('input', fn)); },
        };
      }

      function buildForm() {
        const me = c.getCharName() || '';
        const form = c.el('form', { className: 'pbn-rm__form' });
        const chars = [...new Set([me, ...load().map(r => r.char)].filter(Boolean))];
        const dl = c.el('datalist', { id: 'pbn-rm-chars' }, ...chars.map(n => c.el('option', { value: n })));
        const who = c.el('input', { type: 'text', value: me, placeholder: 'Character', title: 'Whose reminder this is. It goes off whoever you are playing.' });
        who.setAttribute('list', 'pbn-rm-chars');
        who.style.width = '11em';
        const text = c.el('input', { type: 'text', className: 'pbn-rm__text', placeholder: 'What, e.g. Feed the ghoul', required: true });
        const kind = c.el('select', {},
          c.el('option', { value: 'in', textContent: 'Once, in…' }),
          c.el('option', { value: 'at', textContent: 'At a time of day' }),
          c.el('option', { value: 'every', textContent: 'Every … since last done' }));
        const num = (v, min = 1) => c.el('input', { type: 'number', min: String(min), step: 'any', value: String(v) });
        const unit = (v) => { const s = c.el('select', {}, c.el('option', { value: 'hours', textContent: 'hours' }), c.el('option', { value: 'days', textContent: 'days' })); s.value = v; return s; };

        const inN = num(3), inUnit = unit('hours');
        const lineIn = c.el('div', { className: 'pbn-rm__line' }, 'In', inN, inUnit);

        const atTime = timePicker();
        const atRepeat = c.el('select', {}, c.el('option', { value: 'daily', textContent: 'every day' }), c.el('option', { value: 'once', textContent: 'once' }));
        const lineAt = c.el('div', { className: 'pbn-rm__line' }, 'At', ...atTime.els, atRepeat);

        const evN = num(7), evUnit = unit('days');
        const evUseTime = c.el('input', { type: 'checkbox' });
        const evTime = timePicker();
        const evAgo = num(0, 0), evAgoUnit = unit('days');
        const lineEvery = c.el('div', { className: 'pbn-rm__line' }, 'Every', evN, evUnit,
          c.el('label', { className: 'pbn-rm__line' }, evUseTime, 'at'), ...evTime.els);
        const lineAgo = c.el('div', { className: 'pbn-rm__line' }, 'Last done', evAgo, evAgoUnit, 'ago (0 = just now)');

        const preview = c.el('div', { className: 'pbn-rm__preview' });
        const add = c.el('button', { type: 'submit', className: 'pbn-rm-btn pbn-rm-btn--primary', textContent: 'Add reminder' });

        // The reminder the form describes right now, or a reason it can't be made.
        function current() {
          const now = Date.now();
          const base = { char: who.value.trim(), text: text.value.trim() };
          if (kind.value === 'in') {
            const n = Number(inN.value);
            if (!(n > 0)) return 'Enter how long from now.';
            return { ...base, kind: 'once', due: now + n * (inUnit.value === 'hours' ? HOUR : DAY) };
          }
          if (kind.value === 'at') {
            const t = atTime.get();
            if (!t) return 'Pick a time.';
            const r = { ...base, ...t, kind: atRepeat.value };
            return { ...r, due: nextAt(r, now) };
          }
          const n = Number(evN.value), ago = Number(evAgo.value);
          if (!(n > 0)) return 'Enter how often.';
          if (!(ago >= 0)) return 'Enter when it was last done.';
          const t = evUseTime.checked ? evTime.get() : null;
          if (evUseTime.checked && !t) return 'Pick a time.';
          if (t && evUnit.value === 'hours') return 'A time of day only works with days.';
          const r = { ...base, kind: 'every', n, unit: evUnit.value, last: now - ago * (evAgoUnit.value === 'hours' ? HOUR : DAY), ...(t || {}) };
          return { ...r, due: everyDue(r) };
        }
        function update() {
          lineIn.hidden = kind.value !== 'in';
          lineAt.hidden = kind.value !== 'at';
          lineEvery.hidden = lineAgo.hidden = kind.value !== 'every';
          evTime.els.forEach(x => { x.disabled = !evUseTime.checked; });
          const r = current();
          preview.classList.toggle('pbn-rm__preview--bad', typeof r === 'string');
          preview.textContent = typeof r === 'string' ? r : `First due ${dueText(r)}`;
        }
        [kind, inN, inUnit, atRepeat, evN, evUnit, evUseTime, evAgo, evAgoUnit].forEach(x => x.addEventListener('input', update));
        atTime.onChange(update); evTime.onChange(update);
        form.addEventListener('submit', e => {
          e.preventDefault();
          const r = current();
          if (typeof r === 'string') { preview.textContent = r; return; }
          if (!r.text) { text.focus(); return; }
          save([...load(), { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ...r }]);
          text.value = '';
          update();
        });
        form.append(c.el('h3', { textContent: 'New reminder' }),
          c.el('div', { className: 'pbn-rm__line' }, who, dl, text),
          c.el('div', { className: 'pbn-rm__line' }, kind), lineIn, lineAt, lineEvery, lineAgo,
          c.el('div', { className: 'pbn-rm__line' }, add, preview));
        update();
        return { form, update, focus: () => text.focus() };
      }

      let formApi = null;
      function open() {
        if (panel) return;
        panel = c.el('div', { id: 'pbn-rm-panel' });
        panel.innerHTML = `<div class="pbn-rm__box" role="dialog" aria-modal="true" aria-label="Reminders">
          <div class="pbn-rm__head"><span class="pbn-rm__title">Reminders</span><span class="pbn-rm__now"></span><button type="button" class="pbn-rm__x" title="Close (Esc)" aria-label="Close">×</button></div>
          <div class="pbn-rm__body"></div></div>`;
        formApi = buildForm();
        panel.querySelector('.pbn-rm__box').append(formApi.form);
        const close = () => { document.removeEventListener('keydown', onKey, true); panel.remove(); panel = null; formApi = null; };
        const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } };
        panel.querySelector('.pbn-rm__x').addEventListener('click', close);
        panel.addEventListener('mousedown', e => { if (e.target === panel) close(); });
        document.addEventListener('keydown', onKey, true);
        document.body.append(panel);
        renderList();
        formApi.focus();
      }
      remindersApi = { open };

      function refresh() {
        renderBanners();
        renderTitle();
        if (panel) { renderList(); formApi?.update(); }
      }
      // Timers are slowed down in background tabs, so this compares against
      // the clock rather than waiting for one long timeout. Other tabs'
      // changes arrive through the storage event.
      window.addEventListener('storage', e => { if (e.key === KEY) refresh(); });
      setInterval(refresh, 20000);
      setInterval(() => { if (c.isPlay()) sampleClock(); }, 5000);
      refresh();
    },
  });

  // ==========================================================================
  // SHARED MENU STYLE (popovers used by Hide, presets and languages)
  // ==========================================================================

  const SHARED_CSS = `
    .pbn-tk-menu {
      position: fixed; z-index: 9000; display: flex; flex-direction: column; min-width: 230px; max-width: 360px; padding: 4px 0; box-sizing: border-box;
      scrollbar-width: thin; scrollbar-color: #5a1212 #120a0a;
      background: #120a0a; border: 1px solid #5a1212; border-radius: 6px; box-shadow: 0 8px 28px #000a;
      font-family: Georgia, 'Times New Roman', serif;
    }
    .pbn-tk-menu__head { padding: 6px 16px 4px; color: #9a8a7a; font-size: .8rem; text-transform: uppercase; letter-spacing: .8px; }
    .pbn-tk-menu__item, .pbn-tk-menu__check {
      display: flex; align-items: center; gap: 10px; width: 100%; box-sizing: border-box; padding: 9px 16px; text-align: left;
      border: 0; background: none; cursor: pointer; font: inherit; font-size: 1rem; color: #c4b49a;
    }
    .pbn-tk-menu__item:hover:not(:disabled), .pbn-tk-menu__check:hover { color: #e8ddd0; background: #5a121233; }
    .pbn-tk-menu__item:focus-visible { outline: 2px solid #e0b84a; outline-offset: -2px; }
    .pbn-tk-menu__item:disabled { opacity: .45; cursor: default; }
    .pbn-tk-menu__item--current { color: #f3e6cf; }
    span.pbn-tk-menu__check { width: 1em; padding: 0; color: #e0b84a; flex: 0 0 auto; background: none !important; }
    .pbn-tk-menu__check input { accent-color: #9e2b2b; width: 16px; height: 16px; margin: 0; }
    .pbn-tk-menu__sep { height: 1px; margin: 4px 0; background: #5a121299; }
    .pbn-tk-menu__note { padding: 6px 16px 8px; color: #9a8a7a; font-size: .95rem; font-style: italic; line-height: 1.4; }
  `;

  // ==========================================================================
  // SETTINGS PANEL
  // ==========================================================================

  const PANEL_ID = 'pbn-tk-panel';
  const PANEL_CSS = `
    #${PANEL_ID} {
      position: fixed; inset: 0; z-index: 2147483500; display: flex; align-items: center; justify-content: center;
      background: rgba(0,0,0,.65); font: 15px/1.5 Georgia, 'Times New Roman', serif; color: #e8ddd0;
    }
    .pbn-tk__panel {
      width: min(720px, 94vw); max-height: 88vh; display: flex; flex-direction: column; box-sizing: border-box;
      background: #120a0a; border: 1px solid #5a1212; border-radius: 6px; box-shadow: 0 8px 40px rgba(0,0,0,.6);
    }
    .pbn-tk__head { padding: 18px 24px 10px; display: flex; align-items: baseline; gap: 12px; }
    .pbn-tk__title { font-family: TMUnicorn, serif; font-size: 1.6rem; letter-spacing: .5px; }
    .pbn-tk__version { color: #9a8a7a; font-size: .9rem; }
    .pbn-tk__x { margin-left: auto; background: none; border: 0; color: #9a8a7a; font-size: 1.4rem; cursor: pointer; padding: 0 4px; }
    .pbn-tk__x:hover { color: #e8ddd0; }
    .pbn-tk__intro { padding: 0 24px 10px; color: #c4b49a; font-size: .95rem; }
    .pbn-tk__dirty {
      margin: 0 24px 10px; padding: 8px 12px; display: none; align-items: center; gap: 12px;
      border: 1px solid #e0b84a66; border-radius: 4px; background: #e0b84a14; color: #e0b84a; font-size: .95rem;
    }
    .pbn-tk__dirty--on { display: flex; }
    .pbn-tk-blocked { margin: 0 24px 10px; padding: 10px 14px; border: 1px solid #e0b84a66; border-radius: 4px; background: #e0b84a14; color: #e8ddd0; font-size: 1.05rem; line-height: 1.45; }
    .pbn-tk-blocked b, .pbn-tk-blocked a { color: #e0b84a; }
    .pbn-tk-blocked a { text-decoration: underline; }
    .pbn-tk-blocked--float {
      position: fixed; left: 50%; top: 72px; transform: translateX(-50%); z-index: 9500; box-sizing: border-box; width: min(660px, calc(100vw - 24px)); margin: 0;
      display: flex; align-items: center; gap: 16px; background: #120a0af7; border-color: #e0b84a; box-shadow: 0 6px 24px #000c; font-family: Georgia, 'Times New Roman', serif; font-size: 1.1rem;
    }
    .pbn-tk-blocked--float .pbn-tk-btn { flex: none; font-size: 1.05rem; }
    .pbn-tk__body { overflow-y: auto; padding: 0 24px; }
    .pbn-tk-mod { display: grid; grid-template-columns: auto 1fr; gap: 4px 14px; padding: 14px 0; border-top: 1px solid #5a121266; }
    .pbn-tk-mod__name { font-size: 1.1rem; color: #f3e6cf; }
    .pbn-tk-mod__desc { color: #c4b49a; font-size: .95rem; }
    .pbn-tk-mod__note { color: #9a8a7a; font-size: .9rem; font-style: italic; }
    .pbn-tk-mod__status { font-size: .9rem; font-style: italic; color: #9a8a7a; }
    .pbn-tk-mod__status--legacy { color: #e0b84a; }
    .pbn-tk-mod__status--error { color: #f0906a; }
    .pbn-tk-mod__opts { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
    .pbn-tk-mod__opt { display: flex; align-items: center; gap: 10px; font-size: .95rem; color: #c4b49a; flex-wrap: wrap; }
    .pbn-tk-mod__opt input[type=text] { flex: 1 1 14em; min-width: 0; }
    .pbn-tk-mod__opt select, .pbn-tk-mod__opt input[type=number], .pbn-tk-mod__opt input[type=text] {
      background: #0d0707; color: #e8ddd0; border: 1px solid #5a1212; border-radius: 4px; padding: 3px 6px; font: inherit; font-size: .95rem;
    }
    .pbn-tk-mod__opt input[type=number] { width: 5em; }
    .pbn-tk-mod__peek {
      margin-left: -4px; padding: 0 6px; border: 0; background: none; cursor: pointer;
      color: #9a8a7a; font: inherit; font-size: .9rem; line-height: 1; opacity: .3;
    }
    .pbn-tk-mod__opt:hover .pbn-tk-mod__peek, .pbn-tk-mod__peek:focus-visible { opacity: .75; }
    .pbn-tk-mod__peek:hover { opacity: 1; color: #e0b84a; }
    .pbn-tk-mod__opt input[type=checkbox] { accent-color: #9e2b2b; width: 16px; height: 16px; margin: 0; }
    .pbn-tk-mod__opts .pbn-tk-btn { align-self: flex-start; }
    .pbn-tk-mod--off .pbn-tk-mod__opts { opacity: .5; }
    .pbn-tk-switch { position: relative; width: 40px; height: 22px; margin-top: 2px; }
    .pbn-tk-switch input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; z-index: 1; }
    .pbn-tk-switch span {
      position: absolute; inset: 0; border-radius: 11px; background: #2a1515; border: 1px solid #5a1212; transition: background .15s;
    }
    .pbn-tk-switch span::after {
      content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%;
      background: #9a8a7a; transition: transform .15s, background .15s;
    }
    .pbn-tk-switch input:checked + span { background: #9e2b2b; }
    .pbn-tk-switch input:checked + span::after { transform: translateX(18px); background: #f3e6cf; }
    .pbn-tk-switch input:focus-visible + span { outline: 2px solid #e0b84a; outline-offset: 2px; }
    .pbn-tk__foot { padding: 12px 24px 16px; display: flex; gap: 8px; align-items: center; border-top: 1px solid #5a1212; flex-wrap: wrap; }
    .pbn-tk__foot-note { color: #9a8a7a; font-size: .85rem; margin-right: auto; }
    .pbn-tk-btn {
      cursor: pointer; padding: 5px 14px; border-radius: 4px; font: inherit; font-size: .95rem;
      background: #120a0a; color: #c4b49a; border: 1px solid #9e2b2b80;
    }
    .pbn-tk-btn:hover { color: #e8dcc0; background: #5a121233; }
    .pbn-tk-btn:focus-visible { outline: 2px solid #e0b84a; outline-offset: -2px; }
    .pbn-tk-btn--primary { background: #9e2b2b; color: #f3e6cf; border-color: #9e2b2b; }
    .pbn-tk-btn--primary:hover { background: #b33434; color: #fff; }
    .pbn-tk-section .pbn-tk-row { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 4px; }
    .pbn-tk-section .pbn-tk-playtime { margin: 6px 0 4px; color: #c4b49a; font-size: 1rem; cursor: help; }
  `;

  function legacyState(id) { return document.documentElement.getAttribute(`data-pbn-legacy-${id}`); }

  function statusLine(m) {
    const legacy = legacyState(m.id);
    if (!isEnabled(m.id)) return ['Off.', ''];
    switch (status[m.id]) {
      case 'legacy':
        return [`Your separate "PbN ${m.name}" script is handling this. Uninstall it to let the toolkit take over.`, 'legacy'];
      case 'error':
        return [`Couldn't start: ${errors[m.id]}`, 'error'];
      case 'on':
        return legacy === 'deferred'
          ? [`On. Your separate "PbN ${m.name}" script is still installed and stepping aside; you can uninstall it.`, 'legacy']
          : ['On.', ''];
      default:
        return ['On after the next reload.', ''];
    }
  }

  // ---- Can the toolkit read the game's data at all? Greasemonkey 4 runs every
  // script in a sandbox, where what the page's own code puts on its elements
  // (Vue's _vnode, which findPlayInstance starts from) can't be seen. Checked
  // by looking, not by the manager's name, so there's no notice if it works.
  // Said once on the play page; the panel keeps saying it.

  const BLOCKED_KEY = 'pbn-notice-blocked'; // the reason whose notice was closed
  const BLOCKED_AFTER = 10000; // the game is on screen this long and still unreadable
  let blockedSince = 0, blocked = null, blockedNote = null; // blocked: null | 'greasemonkey' | 'sandbox' | 'unknown'

  function checkBlocked() {
    const app = document.querySelector('#q-app');
    if (!app?.childElementCount || app._vnode) { blockedSince = 0; if (app?._vnode) blocked = null; }
    else if (!blockedSince) blockedSince = Date.now();
    else if (!blocked && Date.now() - blockedSince >= BLOCKED_AFTER) {
      let manager = '';
      try { manager = String(GM.info.scriptHandler || ''); } catch (e) { /* not offered */ }
      blocked = /^greasemonkey$/i.test(manager) ? 'greasemonkey' : window.wrappedJSObject ? 'sandbox' : 'unknown';
      LOG("can't read the game's data (" + blocked + ')');
    }
    let closed = null;
    try { closed = localStorage.getItem(BLOCKED_KEY); } catch (e) { /* show it */ }
    if (!blocked || !isPlay() || closed === blocked) { blockedNote?.remove(); blockedNote = null; return; }
    if (blockedNote) return;
    const ok = el('button', { type: 'button', className: 'pbn-tk-btn', textContent: 'Got it' });
    ok.addEventListener('click', () => {
      try { localStorage.setItem(BLOCKED_KEY, blocked); } catch (e) { /* comes back after a reload */ }
      blockedNote?.remove(); blockedNote = null;
      clearInterval(blockedTimer);
    });
    blockedNote = el('div', { className: 'pbn-tk-blocked pbn-tk-blocked--float' }, blockedText(), ok);
    blockedNote.setAttribute('role', 'status');
    document.body.append(blockedNote);
  }
  let blockedTimer = null;

  function blockedText() {
    const what = "so Who's Here, the weather and other features that need it won't work.";
    if (blocked === 'unknown') {
      return el('div', {}, el('b', { textContent: "PbN Toolkit can't read the game's data" }), ', ' + what + ' Try reloading the page. If that changes nothing, the game may have been updated and the toolkit needs an update too.');
    }
    return el('div', {},
      el('b', { textContent: blocked === 'greasemonkey' ? "PbN Toolkit doesn't support Greasemonkey." : "Your userscript manager isn't supported by PbN Toolkit." }),
      " It keeps scripts away from the game's data, " + what + ' Install the toolkit in ',
      el('a', { href: 'https://violentmonkey.github.io/', target: '_blank', rel: 'noopener', textContent: 'Violentmonkey' }),
      ' instead and remove it here. Your settings, names and presets stay.');
  }

  function openPanel() {
    if (document.getElementById(PANEL_ID)) return;
    const s = loadSettings();
    let dirty = false;

    const dirtyBar = el('div', { className: 'pbn-tk__dirty' }, 'Changes apply after reloading the page.');
    const reloadBtn = el('button', { type: 'button', className: 'pbn-tk-btn pbn-tk-btn--primary', textContent: 'Reload now' });
    reloadBtn.addEventListener('click', () => location.reload());
    dirtyBar.append(reloadBtn);
    const markDirty = () => { dirty = true; dirtyBar.classList.add('pbn-tk__dirty--on'); saveSettings(s); };

    const body = el('div', { className: 'pbn-tk__body' });
    MODULES.forEach(m => {
      const on = s.enabled[m.id] ?? !m.defaultOff;
      const row = el('div', { className: 'pbn-tk-mod' + (on ? '' : ' pbn-tk-mod--off') });
      const sw = el('label', { className: 'pbn-tk-switch', title: on ? 'Turn off' : 'Turn on' });
      const box = el('input', { type: 'checkbox', checked: on });
      box.setAttribute('aria-label', `${m.name} on/off`);
      sw.append(box, el('span'));
      const [statusText, statusKind] = statusLine(m);
      const info = el('div', {},
        el('div', { className: 'pbn-tk-mod__name', textContent: m.name }),
        el('div', { className: 'pbn-tk-mod__desc', textContent: m.description }),
        m.note ? el('div', { className: 'pbn-tk-mod__note', textContent: m.note }) : null,
        el('div', { className: 'pbn-tk-mod__status' + (statusKind ? ` pbn-tk-mod__status--${statusKind}` : ''), textContent: statusText }));
      box.addEventListener('change', () => {
        s.enabled[m.id] = box.checked;
        row.classList.toggle('pbn-tk-mod--off', !box.checked);
        markDirty();
      });

      if (m.settings?.length || m.actions?.length) {
        const opts = el('div', { className: 'pbn-tk-mod__opts' });
        (m.settings || []).forEach(def => {
          const cur = s.opts[m.id]?.[def.key] ?? def.default;
          const setOpt = v => { (s.opts[m.id] || (s.opts[m.id] = {}))[def.key] = v; markDirty(); };
          let control;
          if (def.type === 'toggle') {
            control = el('input', { type: 'checkbox', checked: !!cur });
            control.addEventListener('change', () => setOpt(control.checked));
            // A toggle can bring a quiet preview: a faint ▸ at the end of its line.
            let peek = null;
            if (def.preview && status[m.id] === 'on') {
              peek = el('button', { type: 'button', className: 'pbn-tk-mod__peek', textContent: '▸', title: 'Preview' });
              peek.setAttribute('aria-label', 'Preview: ' + def.label);
              peek.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); close(); def.preview(); });
            }
            opts.append(el('label', { className: 'pbn-tk-mod__opt' }, control, def.label, peek));
            return;
          }
          if (def.type === 'select') {
            control = el('select', {}, ...def.options.map(([v, t]) => el('option', { value: v, textContent: t, selected: v === cur })));
            control.addEventListener('change', () => setOpt(control.value));
          } else if (def.type === 'text') {
            control = el('input', { type: 'text', value: cur, placeholder: def.placeholder || '', spellcheck: false });
            control.addEventListener('change', () => setOpt(control.value.trim()));
          } else {
            control = el('input', { type: 'number', value: cur, min: def.min ?? '', max: def.max ?? '' });
            control.addEventListener('change', () => {
              let v = Number(control.value);
              if (Number.isNaN(v)) v = def.default;
              if (def.min != null) v = Math.max(def.min, v);
              if (def.max != null) v = Math.min(def.max, v);
              control.value = v;
              setOpt(v);
            });
          }
          opts.append(el('label', { className: 'pbn-tk-mod__opt' }, def.label, control));
        });
        (m.actions || []).forEach(a => {
          const b = el('button', { type: 'button', className: 'pbn-tk-btn', textContent: a.label });
          const available = status[m.id] === 'on';
          b.disabled = !available;
          if (!available) b.title = 'Works once this feature is on (after a reload)';
          b.addEventListener('click', () => { close(); a.run(); });
          opts.append(b);
        });
        info.append(opts);
      }
      row.append(sw, info);
      body.append(row);
    });

    const exportBtn = el('button', { type: 'button', className: 'pbn-tk-btn', textContent: 'Export settings' });
    const importBtn = el('button', { type: 'button', className: 'pbn-tk-btn', textContent: 'Import…' });
    const closeBtn = el('button', { type: 'button', className: 'pbn-tk-btn pbn-tk-btn--primary', textContent: 'Close' });
    exportBtn.addEventListener('click', exportSettings);
    importBtn.addEventListener('click', importSettings);
    closeBtn.addEventListener('click', () => close());

    const x = el('button', { type: 'button', className: 'pbn-tk__x', textContent: '×', title: 'Close (Esc)' });
    x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', () => close());

    const panel = el('div', { className: 'pbn-tk__panel' },
      el('div', { className: 'pbn-tk__head' },
        el('span', { className: 'pbn-tk__title', textContent: 'PbN Toolkit' }),
        el('span', { className: 'pbn-tk__version', textContent: `v${TK_VERSION}` }), x),
      el('div', { className: 'pbn-tk__intro', textContent: 'Turn features on or off and change how they work. Everything is saved in this browser.' }),
      blocked ? el('div', { className: 'pbn-tk-blocked' }, blockedText()) : null,
      dirtyBar, body,
      el('div', { className: 'pbn-tk__foot' },
        el('span', { className: 'pbn-tk__foot-note', textContent: 'Back up your toolkit data, or move it to another browser.' }),
        exportBtn, importBtn, closeBtn));
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'PbN Toolkit settings');
    const overlay = el('div', { id: PANEL_ID }, panel);

    function onKey(e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }
    function close() {
      document.removeEventListener('keydown', onKey, true);
      overlay.remove();
      if (dirty && confirm('Reload the page now so your changes take effect?')) location.reload();
    }
    overlay.addEventListener('mousedown', e => { if (e.target === overlay) close(); });
    document.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    closeBtn.focus();
  }

  // Every toolkit/standalone-script key: pbn-…, pbn_… (the toolkit's own
  // settings included).
  const isOurKey = k => /^pbn[-_]/.test(k);

  function exportSettings() {
    const data = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (isOurKey(k)) data[k] = localStorage.getItem(k);
    }
    const pad = n => String(n).padStart(2, '0');
    const d = new Date();
    const blob = new Blob([JSON.stringify({ app: 'pbn-toolkit', version: TK_VERSION, exported: d.toISOString(), data }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    el('a', { href: url, download: `pbn-toolkit-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json` }).click();
    URL.revokeObjectURL(url);
  }

  // Every imported value is text; where this browser (or the toolkit) keeps
  // JSON under that key, it has to be JSON of the same shape. Modules still
  // check what they read: this only stops an obviously wrong backup early.
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const IMPORT_SHAPES = {
    [SETTINGS_KEY]: v => isObj(v),
    'pbn-word-highlights': v => Array.isArray(v) && v.every(e => isObj(e) && typeof e.words === 'string'),
    'pbn-hide-rules': v => Array.isArray(v) && v.every(x => typeof x === 'string'),
    'pbn-roll-log': v => isObj(v) && Object.values(v).every(book => isObj(book) && Object.values(book).every(e =>
      isObj(e) && ['pool', 'diff', 'n', 'dice', 'ones', 'tens', 'sux', 'botches', 'fails'].every(f => Number.isInteger(e[f]) && e[f] >= 0) &&
      (e.labels === undefined || typeof e.labels === 'string') &&
      (e.hist === undefined || (isObj(e.hist) && Object.entries(e.hist).every(([h, n]) => /^\d{1,3}$/.test(h) && Number.isInteger(n) && n >= 0))))),
    'pbn-ap-log': v => isObj(v) && Object.values(v).every(r => isObj(r) && (r.awards === undefined || (Array.isArray(r.awards) && r.awards.every(a =>
      Array.isArray(a) && Number.isFinite(a[0]) && Number.isInteger(a[1]) && a[1] > 0 && a[1] <= 500 && [0, 1, 2].includes(a[2]))))),
    'pbn-dossier-pics': v => Array.isArray(v) && v.every(s => typeof s === 'string'),
    'pbn-dossier-looks': v => isObj(v) && Object.values(v).every(store => isObj(store) && Object.values(store).every(l =>
      isObj(l) && typeof l.html === 'string' && (l.at === undefined || Number.isFinite(l.at)))),
  };
  function importValueOk(k, v) {
    if (typeof v !== 'string') return false;
    let parsed, local;
    const parse = t => { try { return { ok: true, v: JSON.parse(t) }; } catch (e) { return { ok: false }; } };
    if (IMPORT_SHAPES[k]) { parsed = parse(v); return parsed.ok && IMPORT_SHAPES[k](parsed.v); }
    const cur = localStorage.getItem(k);
    if (cur === null || !(local = parse(cur)).ok || typeof local.v !== 'object' || local.v === null) return true;
    parsed = parse(v);
    return parsed.ok && typeof parsed.v === 'object' && parsed.v !== null && Array.isArray(parsed.v) === Array.isArray(local.v);
  }

  function importSettings() {
    const input = el('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      let parsed;
      try { parsed = JSON.parse(await file.text()); } catch (e) { alert(`That file isn't valid JSON: ${e.message}`); return; }
      if (parsed?.app !== 'pbn-toolkit' || !parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) { alert("That doesn't look like a PbN Toolkit backup."); return; }
      const keys = Object.keys(parsed.data).filter(isOurKey);
      const bad = keys.filter(k => !importValueOk(k, parsed.data[k]));
      if (bad.length) { alert(`Nothing was imported: these entries in the backup aren't in the expected format:\n${bad.join('\n')}`); return; }
      if (!confirm(`Import ${keys.length} saved item(s) from ${parsed.exported ? new Date(parsed.exported).toLocaleString() : 'this backup'}? ` +
        'Matching settings in this browser are replaced. The page reloads afterwards.')) return;
      // All or nothing: if storage refuses part way, what was written is undone.
      const before = keys.map(k => [k, localStorage.getItem(k)]);
      try {
        keys.forEach(k => localStorage.setItem(k, parsed.data[k]));
      } catch (e) {
        for (const [k, v] of before) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e2) { /* best effort */ } }
        alert(`The import failed and was undone: the browser refused to store it (${e.message}).`);
        return;
      }
      location.reload();
    });
    input.click();
  }

  // "PbN Toolkit" section in the play page's Settings tab, built from the
  // tab's own classes so it looks native.
  function ensureSettingsSection() {
    const tab = document.querySelector('.settings-tab');
    if (!tab || tab.querySelector('.pbn-tk-section')) return;
    const refSection = tab.querySelector('.settings-filter-section');
    const refDivider = tab.querySelector('.settings-filter-divider');
    const section = el('div', { className: 'settings-filter-section pbn-tk-section' });
    const divider = el('div', { className: 'settings-filter-divider', textContent: 'PbN Toolkit' });
    copyScopeAttrs(refSection || tab, section);
    copyScopeAttrs(refDivider || tab, divider);
    const btn = (text, title, fn) => {
      const b = el('button', { type: 'button', className: 'pbn-tk-btn', textContent: text, title });
      b.addEventListener('click', () => fn(b));
      return b;
    };
    const row = el('div', { className: 'pbn-tk-row' },
      btn('Open PbN Toolkit', 'Switch toolkit features on or off and change their settings (Alt+Shift+T)', openPanel));
    // Things opened now and then live here rather than by the command box.
    if (status.names === 'on' && namesApi) {
      row.append(btn('People & notes', "Everyone you've named, noted or looked at, for this character", b => namesApi.openList(b)));
      const viewLabel = () => (namesApi.showingMine() ? "Show game's text" : 'Show my names');
      row.append(btn(viewLabel(), "Switch between your names for people and the game's own text (e.g. for screenshots)", b => {
        namesApi.toggleView();
        b.textContent = viewLabel();
      }));
      const shotLabel = () => (namesApi.shotOn() ? 'Screenshot mode: on' : 'Screenshot mode');
      row.append(btn(shotLabel(), 'Everyone in the chat becomes a colour (Blue, Red…) and the location is censored. Alt+Shift+S toggles it too.', b => {
        namesApi.toggleShot();
        b.textContent = shotLabel();
      }));
    }
    if (status.words === 'on' && wordsApi) row.append(btn('Word highlights', 'Words to mark in the chat, like garlic or cross', () => wordsApi.open()));
    if (status['roll-log'] === 'on' && rollLogApi) row.append(btn('Roll log', 'Statistics of your rolls for this character', () => rollLogApi.open()));
    if (status.reminders === 'on' && remindersApi) row.append(btn('Reminders', 'Reminders for any of your characters, in your time or game time', () => remindersApi.open()));
    if (status.timers === 'on' && timersApi) row.append(btn('Timers & stats', 'Next income, XP tracker, learning, blood bonds; playtime per character', () => timersApi.open()));
    if (status.recap === 'on' && recapApi?.available()) row.append(btn('Year in recap', 'Your year in the city in numbers, from the game\'s data export', () => recapApi.open()));
    section.append(divider, row);
    if (status.playtime === 'on' && playtimeApi) { section.append(el('div', { className: 'pbn-tk-playtime' })); }
    tab.append(section);
    playtimeApi?.show();
  }

  // ==========================================================================
  // BOOT
  // ==========================================================================

  const enabledIds = MODULES.filter(m => isEnabled(m.id)).map(m => m.id);
  // Published before any other userscript runs, for the standalone scripts.
  document.documentElement.setAttribute('data-pbn-toolkit', enabledIds.join(' '));
  document.documentElement.setAttribute('data-pbn-toolkit-version', TK_VERSION);

  MODULES.forEach(m => {
    status[m.id] = isEnabled(m.id) ? 'pending' : 'off';
    if (isEnabled(m.id) && m.early) {
      try { m.early(core); } catch (e) { status[m.id] = 'error'; errors[m.id] = e.message; LOG(m.id, e); }
    }
  });

  onDomReady(() => {
    addStyle(SHARED_CSS + PANEL_CSS);
    MODULES.forEach(m => {
      if (status[m.id] !== 'pending') return;
      if (legacyState(m.id) === 'running') { status[m.id] = 'legacy'; return; }
      try { m.start(core); status[m.id] = 'on'; }
      catch (e) { status[m.id] = 'error'; errors[m.id] = e.message; LOG(m.id, e); }
    });

    new MutationObserver(ensureSettingsSection).observe(document.body, { childList: true, subtree: true });
    ensureSettingsSection();
    blockedTimer = setInterval(checkBlocked, 2000);
    document.addEventListener('keydown', e => {
      if (e.altKey && e.shiftKey && (e.key === 'T' || e.key === 't')) { e.preventDefault(); openPanel(); }
    });
  });
})();

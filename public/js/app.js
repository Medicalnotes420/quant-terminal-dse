import { api, download, esc, ticker } from "./api.js";
import { ChartPane, CHART_TYPES, newUid } from "./chart.js";
import { TOOLS } from "./drawings.js";
import {
  INDICATORS,
  BY_ID,
  registerIndicator,
} from "../lib/indicators.js";
import { parseTf, toCsv } from "../lib/series.js";
import { canClose } from "../lib/panes.js";
import { initPanels } from "./panels.js";

const $ = (s, el = document) => el.querySelector(s);
const TF_QUICK = ["1h", "1D", "1W", "1M"]; // DSE: hourly from StockNow, daily history from your files
const LAYOUTS = { 1: 1, "2v": 2, "2h": 2, 3: 3, 4: 4, 6: 6, 8: 8, 16: 16 };
// Chart settings, in the four tabs of BullBD's Chart settings dialog. Empty colours mean "the theme's colour".
const CHART_DEFAULTS = {
  // Symbol
  colorPrev: false, bodyUp: "", bodyDown: "", borderUp: "", borderDown: "", wickUp: "", wickDown: "",
  lastLine: true, hiLoLines: true, precision: "auto",
  // Status line
  sDesc: true, sStatus: true, sOhlc: true, sChange: true, sVolume: true, sTitles: true, sArgs: true, sValues: true,
  // Scales
  lastLabel: true, hiLoLabels: true, dateFormat: "dd MMM 'yy",
  // Appearance
  fontSize: 11, vGrid: true, hGrid: true, crosshair: "normal", watermark: false, navButtons: "hover", paneButtons: "hover",
  marginTop: 20, marginBottom: 10, rightMargin: 8,
  bgType: "solid", bgColor: "", bgColor2: "", gridColor: "", crosshairColor: "", textColor: "", scaleLineColor: "",
};
// The top bar items you can show, hide and reorder (the symbol box, Back and the right-hand buttons stay put).
const TOPBAR_ITEMS = [
  ["tfButtons", "Timeframe buttons"], ["tfCustom", "Custom interval box"], ["tfMenu", "Intervals menu"], ["chartType", "Chart type"],
  ["compareBtn", "Compare"], ["indicatorsBtn", "Indicators"], ["tplBtn", "Templates"], ["tbUndo", "Undo"], ["tbRedo", "Redo"],
  ["zoomOutBtn", "Zoom out"], ["zoomInBtn", "Zoom in"], ["layoutSel", "Chart layouts"], ["syncSymbol", "Sync symbol"],
  ["replayBtn", "Replay"], ["patBtn", "Patterns"], ["adjBtn", "Adjusted"], ["marksBtn", "Marks"], ["saveBtn", "Save"], ["alertBtn", "Alert"],
];
const DEFAULT_WATCHLISTS = {
  Main: [
    "DSE:DSEX",
    "DSE:DS30",
    "DSE:AL-HAJTEX",
    "DSE:ORIONINFU",
    "DSE:SONALIANSH",
    "DSE:WATACHEM",
  ],
};
// Only DSE shares and your own CSV files are served, so anything else saved earlier is dropped on load.
const PA_ICON = {
  x: '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  max: '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>',
  restore: '<svg viewBox="0 0 24 24"><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/></svg>',
};
const SIDE_MIN = 220, SIDE_MAX = 640;
const isDse = (s) => /^(DSE|CSV):/.test(String(s));

class App {
  constructor() {
    this.panes = [];
    this.active = null;
    this.tool = "cursor";
    this.prices = {};
    this.priceListeners = new Set();
    this.saveTimer = null;
  }

  async init() {
    let state = {};
    try {
      state = await api.get("/api/state");
    } catch {
      /* first run */
    }
    this.state = {
      layout: "1",
      panes: [
        {
          symbol: "DSE:DSEX",
          tf: "1D",
          type: "candles",
          indicators: [
            { uid: newUid(), id: "ema", params: { length: 21 } },
            { uid: newUid(), id: "rsi", params: {} },
            { uid: newUid(), id: "macd", params: {} },
            { uid: newUid(), id: "chartpatterns", params: {} },
          ],
        },
      ],
      watchlists: DEFAULT_WATCHLISTS,
      savedLayouts: {},
      sideWidth: 300,
      sideCollapsed: false,
      activeWatchlist: "Main",
      drawings: {},
      settings: {},
      paper: null,
      strategies: {},
      ...state,
    };
    // once: charts saved before the patterns indicator joined the default layout get it too (removing it later sticks)
    if (!this.state.migrated?.patterns) {
      const give = (cfg) => {
        if (!cfg.indicators?.some((i) => i.id === "chartpatterns")) (cfg.indicators ||= []).push({ uid: newUid(), id: "chartpatterns", params: {} });
      };
      this.state.panes.forEach(give);
      Object.values(this.state.savedLayouts || {}).forEach((l) => l.panes?.forEach(give));
      this.state.migrated = { ...this.state.migrated, patterns: true };
    }
    this.settings = {
      theme: "dark",
      volume: true,
      bars: 3000,
      utc: false,
      stayInDrawMode: false,
      syncCrosshair: false,
      ...this.state.settings,
    };
    this.settings.chart = { ...CHART_DEFAULTS, ...this.settings.chart };
    this.state.settings = this.settings;
    this.applyChartClasses();
    this.cursorTool = { cross: "cursor", dot: "dot", arrow: "arrowcursor" }[this.settings.cursorStyle] || "cursor";
    this.applyCursorClass();
    for (const p of this.state.panes) if (!isDse(p.symbol)) p.symbol = "DSE:DSEX";
    // ?symbol=DSE:AL-HAJTEX opens that share on the first chart
    const want = new URLSearchParams(location.search).get("symbol");
    if (want && isDse(want)) this.state.panes[0].symbol = want;
    for (const k of ["magnet", "lockDrawings", "hideDrawings"]) this[k] = !!this.settings[k];
    for (const [name, list] of Object.entries(this.state.watchlists)) {
      const kept = list.filter(isDse);
      // a list of only other markets starts over with the defaults; one you emptied stays empty
      this.state.watchlists[name] = kept.length || !list.length ? kept : [...DEFAULT_WATCHLISTS.Main];
    }
    document.documentElement.dataset.theme = this.settings.theme;
    await this.loadCustomIndicators();
    this.buildToolbar();
    this.buildDrawbar();
    this.buildRangeBar();
    this.setLayout(this.state.layout, false);
    this.bindSidePanel();
    this.bindBottomResizer();
    this.panels = initPanels(this);
    this.bindKeys();
    this.listenAlerts();
    this.checkHealth();
    setInterval(() => this.checkHealth(), 60000);
  }

  // ---------- persistence ----------
  persist() {
    this.state.panes = this.panes.map((p) => p.cfg);
    this.state.active = this.panes.indexOf(this.active);
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(
      () =>
        api
          .put("/api/state", this.state)
          .catch((e) => this.toast(`Couldn't save: ${e.message}`, "err")),
      400,
    );
  }
  getDrawings(symbol) {
    return structuredClone(this.state.drawings[symbol] || []);
  }
  saveDrawings(symbol, items, fromHistory = false) {
    if (!fromHistory) {
      // the saved copy is the state before this change; keep up to 50 steps per symbol
      const h = ((this.hist ||= {})[symbol] ||= { undo: [], redo: [] });
      h.undo.push(this.getDrawings(symbol));
      if (h.undo.length > 50) h.undo.shift();
      h.redo = [];
    }
    this.state.drawings[symbol] = items.map(
      ({ id, type, points, text, color, rr, fx, fy }) => ({
        id,
        type,
        points,
        text,
        color,
        rr,
        fx,
        fy,
      }),
    );
    for (const p of this.panes)
      if (p.cfg.symbol === symbol && p.drawings.items !== items)
        p.drawings.setItems(this.getDrawings(symbol));
    this.persist();
    // keep the Objects tab in step when it is open
    if (document.querySelector("#sideTabs .active")?.dataset.tab === "objects") this.panels?.showSide("objects");
  }

  // ---------- custom indicators ----------
  async loadCustomIndicators() {
    try {
      const list = await api.get("/api/custom");
      for (const c of list) await this.importCustom(c.file, c.mtime);
    } catch {
      /* none */
    }
  }
  async importCustom(file, v = Date.now()) {
    try {
      const mod = await import(`/custom/${encodeURIComponent(file)}?v=${v}`);
      return registerIndicator({
        ...mod.default,
        id: `custom:${file.replace(/\.js$/, "")}`,
      });
    } catch (e) {
      this.toast(
        `Custom indicator ${file} failed to load: ${e.message}`,
        "err",
      );
      return null;
    }
  }

  // ---------- layout ----------
  setLayout(layout, save = true) {
    const count = LAYOUTS[layout] || 1;
    this.state.layout = String(layout);
    const grid = $("#grid");
    grid.dataset.count = count;
    const cols = {
      1: "1fr",
      2: layout === "2h" ? "1fr" : "1fr 1fr",
      3: "2fr 1fr",
      4: "1fr 1fr",
      6: "1fr 1fr 1fr",
      8: "1fr 1fr 1fr 1fr",
      16: "repeat(4, 1fr)",
    }[count];
    const rows = {
      1: "1fr",
      2: layout === "2h" ? "1fr 1fr" : "1fr",
      3: "1fr 1fr",
      4: "1fr 1fr",
      6: "1fr 1fr",
      8: "1fr 1fr",
      16: "repeat(4, 1fr)",
    }[count];
    grid.style.gridTemplateColumns = cols;
    grid.style.gridTemplateRows = rows;
    const cfgs = this.panes.length
      ? this.panes.map((p) => p.cfg)
      : this.state.panes;
    while (this.panes.length > count) this.panes.pop().destroy();
    const tfs = ["1D", "1W", "1M", "1D", "1W", "1M", "1D", "1W"];
    for (let i = 0; i < count; i++) {
      if (this.panes[i]) continue;
      const el = document.createElement("div");
      el.className = "pane";
      grid.appendChild(el);
      const base = cfgs[i] || {
        ...structuredClone(cfgs[0] || {}),
        tf: tfs[i % tfs.length],
        indicators: [{ uid: newUid(), id: "chartpatterns", params: {} }],
      };
      const pane = new ChartPane(this, el, base);
      this.panes.push(pane);
      pane.load().then(() => this.span !== undefined && pane.setSpan(this.span));
    }
    [...grid.children].forEach((el) => {
      if (!this.panes.some((p) => p.el === el)) el.remove();
    });
    if (count === 3) this.panes[0].el.style.gridRow = "span 2";
    else if (this.panes[0]) this.panes[0].el.style.gridRow = "";
    grid.classList.remove("has-max");
    for (const p of this.panes) p.el.classList.remove("max");
    this.setActive(
      this.panes[Math.min(this.state.active ?? 0, count - 1)] || this.panes[0],
    );
    this.updatePaneActions();
    $("#layoutSel").value = this.state.layout;
    if (save) this.persist();
  }

  // ---------- the side panel (Favorites, All shares, Details, Alerts): drag its edge to resize, minimize to a tab ----------
  // Drag the top edge of the bottom panel to change its height; double-click puts it back to 320px.
  bindBottomResizer() {
    const bottom = $("#bottom"),
      bar = $("#bottomResizer");
    const set = (h, save = true) => {
      const max = Math.max(160, Math.round(innerHeight * 0.8));
      if (h == null) bottom.style.removeProperty("--bottom-h");
      else bottom.style.setProperty("--bottom-h", `${Math.max(120, Math.min(max, Math.round(h)))}px`);
      if (save) {
        this.state.bottomHeight = h == null ? null : Math.max(120, Math.min(max, Math.round(h)));
        this.persist();
      }
    };
    if (this.state.bottomHeight) set(this.state.bottomHeight, false);
    bar.onpointerdown = (e) => {
      if (bottom.classList.contains("collapsed")) $("#bottomToggle").click(); // opens it the usual way, so its tab draws
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      bar.classList.add("dragging");
      const startY = e.clientY,
        startH = bottom.getBoundingClientRect().height;
      bar.onpointermove = (m) => set(startH + (startY - m.clientY), false);
    };
    bar.onpointerup = (e) => {
      bar.releasePointerCapture(e.pointerId);
      bar.onpointermove = null;
      bar.classList.remove("dragging");
      set(bottom.getBoundingClientRect().height);
    };
    bar.ondblclick = () => set(null);
  }

  applySide() {
    const w = Math.max(SIDE_MIN, Math.min(SIDE_MAX, Number(this.state.sideWidth) || 300));
    this.state.sideWidth = w;
    document.querySelector(".side").style.width = `${w}px`;
    $(".main").classList.toggle("side-collapsed", !!this.state.sideCollapsed);
    $("#sideResizer").setAttribute("aria-valuenow", String(w));
  }
  bindSidePanel() {
    const set = (w, save = true) => {
      this.state.sideWidth = w;
      this.applySide();
      if (save) this.persist();
    };
    // The icon rail (like BullBD's): click an icon to open its tab; click the open tab's icon to collapse the panel.
    const rail = $("#sideRail");
    const sync = () => {
      const cur = document.querySelector("#sideTabs .active")?.dataset.tab;
      $("#sideTitle").textContent = document.querySelector("#sideTabs .active")?.textContent.trim() || "";
      $("#sideIcon").innerHTML = rail.querySelector(`[data-tab="${cur}"] svg`)?.outerHTML || "";
      rail.querySelectorAll("button").forEach((b) => b.classList.toggle("active", !this.state.sideCollapsed && b.dataset.tab === cur));
    };
    const collapse = (on) => {
      this.state.sideCollapsed = on;
      this.applySide();
      this.persist();
      sync();
    };
    $("#sideClose").onclick = () => collapse(true);
    $("#sideRefresh").onclick = () => this.panels.refreshSide();
    rail.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const cur = document.querySelector("#sideTabs .active")?.dataset.tab;
      if (!this.state.sideCollapsed && cur === b.dataset.tab) return collapse(true);
      if (cur !== b.dataset.tab) document.querySelector(`#sideTabs [data-tab="${b.dataset.tab}"]`)?.click();
      collapse(false);
    };
    new MutationObserver(sync).observe($("#sideTabs"), { subtree: true, attributes: true, attributeFilter: ["class"] });
    sync();
    $("#sideToggle").onclick = () => collapse(true);
    $("#sideOpen").onclick = () => collapse(false);
    const bar = $("#sideResizer");
    bar.onpointerdown = (e) => {
      e.preventDefault();
      bar.setPointerCapture(e.pointerId);
      bar.classList.add("dragging");
      const right = $(".main").getBoundingClientRect().right;
      bar.onpointermove = (m) => set(right - m.clientX, false); // the panel's left edge follows the pointer
    };
    bar.onpointerup = (e) => {
      bar.releasePointerCapture(e.pointerId);
      bar.onpointermove = null;
      bar.classList.remove("dragging");
      this.persist();
    };
    bar.ondblclick = () => set(300);
    bar.onkeydown = (e) => {
      const step = e.shiftKey ? 60 : 20;
      if (e.key === "ArrowLeft") set(this.state.sideWidth + step);
      else if (e.key === "ArrowRight") set(this.state.sideWidth - step);
      else return;
      e.preventDefault();
    };
    this.applySide();
  }

  // ---------- saved layouts: the chart arrangement, each chart's symbol, timeframe and indicators ----------
  snapshotLayout() {
    return { layout: this.state.layout, panes: this.panes.map((p) => structuredClone(p.cfg)), savedAt: Date.now() };
  }
  applyLayout(saved) {
    while (this.panes.length) this.panes.pop().destroy();
    $("#grid").innerHTML = "";
    this.active = null;
    this.state.panes = structuredClone(saved.panes);
    this.setLayout(saved.layout);
  }
  openLayoutsDialog() {
    const lay = (this.state.savedLayouts ||= {});
    const card = this.modal(
      "Chart layouts",
      `<div class="row-flex"><input class="in" id="lyName" placeholder="Name this layout" style="flex:1"><button class="btn primary" id="lySave">Save current</button></div>
       <div id="lyList" style="margin-top:10px"></div>
       <div class="hint-text" style="margin-top:8px">Loading a layout replaces the one on screen; the current one is kept as "Previous" first.</div>`,
    );
    const draw = () => {
      const names = Object.keys(lay);
      card.querySelector("#lyList").innerHTML = names.length
        ? names.map((n) => `<div class="row-flex" data-n="${esc(n)}" style="padding:4px 0;border-bottom:1px solid var(--border)"><b style="flex:1">${esc(n)}</b><span class="muted">${lay[n].panes.length} chart${lay[n].panes.length > 1 ? "s" : ""} · ${new Date(lay[n].savedAt).toLocaleDateString()}</span><button class="btn small" data-act="load">Load</button><button class="btn small danger" data-act="del">Delete</button></div>`).join("")
        : '<div class="hint-text">Nothing saved yet.</div>';
    };
    draw();
    card.querySelector("#lySave").onclick = () => {
      const n = card.querySelector("#lyName").value.trim();
      if (!n) return this.toast("Give the layout a name.");
      if (lay[n] && !confirm(`Replace the saved layout "${n}"?`)) return;
      lay[n] = this.snapshotLayout();
      this.persist();
      this.toast(`Saved "${n}".`);
      card.querySelector("#lyName").value = "";
      draw();
    };
    card.querySelector("#lyList").onclick = (e) => {
      const act = e.target.closest("[data-act]")?.dataset.act;
      const n = e.target.closest("[data-n]")?.dataset.n;
      if (!act || !lay[n]) return;
      if (act === "del") {
        if (!confirm(`Delete the saved layout "${n}"? This can't be undone.`)) return;
        delete lay[n];
        this.persist();
        return draw();
      }
      if (!confirm(`Load "${n}"? The layout on screen is kept as "Previous".`)) return;
      const target = lay[n]; // taken first: loading "Previous" must not read the copy just made
      lay.Previous = this.snapshotLayout();
      this.applyLayout(target);
      this.persist();
      this.closeModal();
    };
  }

  // The buttons in a chart's top-right corner: fill the window, and close this chart.
  updatePaneActions() {
    const many = this.panes.length > 1;
    for (const p of this.panes) {
      const full = p.el.classList.contains("max");
      p.actionsEl.innerHTML = many
        ? `<button data-act="maxchart" title="${full ? "Restore the layout (Esc)" : "Fill the window"}">${full ? PA_ICON.restore : PA_ICON.max}</button>`
          + (canClose(this.panes.length) && !full ? `<button data-act="closechart" title="Close this chart">${PA_ICON.x}</button>` : "")
        : "";
    }
  }

  paneAction(pane, act) {
    if (act === "maxchart") {
      const on = !pane.el.classList.contains("max");
      for (const p of this.panes) p.el.classList.remove("max");
      if (on) pane.el.classList.add("max");
      $("#grid").classList.toggle("has-max", on);
      this.setActive(pane);
      this.updatePaneActions();
    }
    if (act === "closechart" && canClose(this.panes.length)) {
      const i = this.panes.indexOf(pane);
      this.panes.splice(i, 1);
      pane.destroy();
      pane.el.remove();
      const n = this.panes.length;
      if (this.active === pane) this.active = null;
      this.setLayout(n === 2 ? "2v" : String(n));
    }
  }

  setActive(pane) {
    if (!pane || this.active === pane) return;
    this.active?.el.classList.remove("active");
    this.active = pane;
    pane.el.classList.add("active");
    this.syncToolbar();
    this.updateNotes();
    this.panels?.onActiveChange?.();
  }

  onPaneLoaded(pane) {
    if (pane === this.active) {
      this.syncToolbar();
      this.updateNotes();
      this.panels?.onActiveChange?.();
    }
  }

  // the chart's patterns changed (a redraw, a selection, a switch): keep the Patterns tab in step
  onPatterns(pane) {
    if (pane === this.active) this.panels?.onPatterns?.();
  }

  // What the data says about itself (where the bars came from, the last day, a live bar): the foot of the side panel,
  // for the chart that is active, so it never covers the candles.
  updateNotes() {
    const box = $("#sideNotes");
    if (!box) return;
    box.innerHTML = (this.active?.notes || []).map((n) => `<p>${esc(n)}</p>`).join("");
  }

  // ---------- toolbar ----------
  buildToolbar() {
    const tfBox = $("#tfButtons");
    tfBox.innerHTML = TF_QUICK.map(
      (t, k) => `<button data-tf="${t}" title="${t}  (Alt+${k + 1}; Alt+[ and Alt+] step through)">${t}</button>`,
    ).join("");
    tfBox.onclick = (e) => {
      const tf = e.target.dataset.tf;
      if (tf) this.setTf(tf);
    };
    $("#tfCustom").onkeydown = (e) => {
      if (e.key !== "Enter") return;
      const v = e.target.value
        .trim()
        .replace(/^(\d+)d$/i, "$1D")
        .replace(/^(\d+)w$/i, "$1W");
      try {
        parseTf(v);
        this.setTf(v);
        e.target.value = "";
        e.target.blur();
      } catch (err) {
        this.toast(err.message, "err");
      }
    };
    $("#chartType").innerHTML = CHART_TYPES.map(
      ([v, l]) => `<option value="${v}">${l}</option>`,
    ).join("");
    $("#chartType").onchange = (e) => {
      this.active.cfg.type = e.target.value;
      this.active.render(true);
      this.persist();
    };
    $("#symbolBtn").onclick = () => this.openSymbolSearch();
    $("#indicatorsBtn").onclick = () => this.openIndicatorPicker();
    $("#compareBtn").onclick = () =>
      this.openSymbolSearch(
        "",
        (sym) => {
          this.active.cfg.compare.push(sym);
          this.persist();
          this.active.load({ keepView: true });
        },
        "Compare with…",
      );
    $("#layoutSel").onchange = (e) => this.setLayout(e.target.value);
    $("#syncSymbol").checked = !!this.settings.syncSymbol;
    $("#syncSymbol").onchange = (e) => {
      this.settings.syncSymbol = e.target.checked;
      this.persist();
    };
    $("#replayBtn").onclick = () => {
      if (this.active.replay) return this.active.stopReplay();
      if (this.active.adjustedApplied) return this.toast("Prices are adjusted on this chart. Turn Adjusted off to replay: paper trades must use the prices that traded.", "err");
      this.setTool("replay-pick");
      this.toast("Click the bar you want replay to start from.");
    };
    // with a line selected on the chart, Alert watches that line; otherwise it opens the alert dialog
    $("#alertBtn").onclick = () => (this.active?.drawings.selected ? this.alertOnSelectedDrawing() : this.panels.openAlertDialog());
    $("#adjBtn").onclick = () => {
      this.active.cfg.adjusted = !this.active.cfg.adjusted;
      this.active.load({ keepView: true });
      this.syncToolbar();
      this.persist();
    };
    $("#marksBtn").onclick = () => {
      this.active.cfg.marks = this.active.cfg.marks === false; // on by default
      this.active.render(false);
      this.syncToolbar();
      this.persist();
    };
    $("#saveBtn").onclick = () => this.openLayoutsDialog();
    $("#patBtn").onclick = () => {
      this.active.cfg.patterns = !this.active.cfg.patterns;
      this.active.loadPatterns();
      this.syncToolbar();
      this.persist();
    };
    $("#logBtn").onclick = () => {
      this.active.cfg.log = !this.active.cfg.log;
      this.active.render(false);
      this.syncToolbar();
      this.persist();
    };
    $("#navPill").onclick = (e) => {
      const nav = e.target.closest("button")?.dataset.nav;
      const p = this.active;
      if (!p || !nav) return;
      if (nav === "left") p.scrollBy(-0.33);
      else if (nav === "right") p.scrollBy(0.33);
      else if (nav === "latest") p.scrollToLatest();
      else p.resetView();
    };
    $("#prevShare").onclick = () => this.stepShare(-1);
    $("#nextShare").onclick = () => this.stepShare(1);
    $("#favShare").onclick = () => this.toggleFavorite();
    $("#tplBtn").onclick = () => this.openTemplates();
    $("#tbUndo").onclick = () => this.stepDrawings(false);
    $("#tbRedo").onclick = () => this.stepDrawings(true);
    $("#zoomInBtn").onclick = () => this.active?.zoomBy(0.7);
    $("#zoomOutBtn").onclick = () => this.active?.zoomBy(1 / 0.7);
    $("#fsBtn").onclick = () =>
      document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
    $("#snapBtn").onclick = () =>
      this.active
        .screenshot()
        .toBlob((b) =>
          download(
            `${ticker(this.active.cfg.symbol)}-${this.active.cfg.tf}.png`,
            b,
          ),
        );
    $("#csvBtn").onclick = () => this.exportCsv();
    $("#themeBtn").onclick = () => {
      this.settings.theme = this.settings.theme === "dark" ? "light" : "dark";
      document.documentElement.dataset.theme = this.settings.theme;
      this.panes.forEach((p) => p.applyTheme());
      this.panels.onTheme?.();
      this.syncToolbar();
      this.persist();
    };
    $("#settingsBtn").onclick = () => this.openSettings();
    $("#backBtn").onclick = () => this.goBack();
    $("#tbCustomBtn").onclick = () => this.openTopbarCustomize();
    $(".topbar").oncontextmenu = (e) => {
      if (e.target.closest("input, select")) return;
      e.preventDefault();
      this.openTopbarCustomize();
    };
    $("#tbMoreBtn").onclick = (e) => {
      e.stopPropagation();
      const more = $("#tbMore"),
        r = e.currentTarget.getBoundingClientRect();
      more.style.left = `${Math.max(8, Math.min(r.left, innerWidth - 230))}px`;
      more.style.top = `${r.bottom + 4}px`;
      more.classList.toggle("hidden");
    };
    document.addEventListener("click", (e) => {
      if (!e.target.closest("#tbMore, #tbMoreBtn") || e.target.closest("#tbMore button")) $("#tbMore").classList.add("hidden");
    });
    let topbarTimer = 0,
      topbarLate = 0;
    const relayout = () => {
      cancelAnimationFrame(topbarTimer);
      topbarTimer = requestAnimationFrame(() => this.layoutTopbar());
      // measure again once the window has settled after a resize
      clearTimeout(topbarLate);
      topbarLate = setTimeout(() => this.layoutTopbar(), 250);
    };
    new ResizeObserver(relayout).observe($(".topbar"));
    window.addEventListener("resize", relayout);
    this.relayoutTopbar = relayout;
    relayout();
    const menu = $("#tfMenu");
    menu.onchange = () => {
      if (menu.value) this.setTf(menu.value);
      menu.value = "";
    };
  }

  syncToolbar() {
    const p = this.active;
    if (!p) return;
    $("#symbolLabel").textContent = ticker(p.cfg.symbol);
    $("#backBtn").disabled = !this.symBack?.length;
    this.relayoutTopbar?.();
    $("#themeLabel").textContent = this.settings.theme === "dark" ? "Dark" : "Light";
    this.syncFavorite();
    $("#symbolBtn").title =
      `${p.cfg.symbol} — change symbol (or just start typing)`;
    document
      .querySelectorAll("#tfButtons button")
      .forEach((b) => b.classList.toggle("active", b.dataset.tf === p.cfg.tf));
    $("#tfCustom").placeholder = TF_QUICK.includes(p.cfg.tf) ? "7m" : p.cfg.tf;
    $("#tfCustom").classList.toggle("on", !TF_QUICK.includes(p.cfg.tf));
    $("#chartType").value = p.cfg.type;
    $("#logBtn").classList.toggle("on", !!p.cfg.log);
    $("#pctBtn").classList.toggle("on", !!p.cfg.pct);
    $("#patBtn").classList.toggle("on", !!p.cfg.patterns);
    $("#marksBtn").classList.toggle("on", p.cfg.marks !== false);
    $("#adjBtn").classList.toggle("on", !!p.cfg.adjusted);
    $("#replayBtn").classList.toggle("on", !!p.replay);
  }

  // When the window is too narrow for the whole top bar, the least-used controls move into a "more" menu (the
  // real elements move, so they keep working) and come back when there is room. Patterns, Marks and the
  // other chart switches go last.
  layoutTopbar() {
    const bar = $(".topbar"),
      more = $("#tbMore"),
      btn = $("#tbMoreBtn");
    if (!bar || !btn) return;
    const byId = (id) => document.getElementById(id);
    const order = [
      byId("alertBtn"), byId("saveBtn"), byId("tplBtn"), byId("zoomOutBtn"), byId("zoomInBtn"), byId("tfMenu"), byId("tfCustom"),
      byId("layoutSel"), byId("syncSymbol")?.closest("label"), byId("adjBtn"), byId("replayBtn"), byId("tbRedo"), byId("tbUndo"),
      byId("marksBtn"), byId("patBtn"), byId("compareBtn"),
    ].filter(Boolean);
    for (const el of order) {
      if (el._ph) {
        el._ph.replaceWith(el);
        el._ph = null;
      }
    }
    this.applyTopbarCustom();
    btn.hidden = true;
    more.classList.add("hidden");
    for (const el of order) {
      if (el.classList.contains("tb-off")) continue;
      if (bar.scrollWidth <= bar.clientWidth + 1) break;
      btn.hidden = false;
      el._ph = document.createComment("tb");
      el.replaceWith(el._ph);
      more.appendChild(el);
    }
    // a moved control sits above its neighbours in the menu in the order it was moved
    if (!more.children.length) btn.hidden = true;
  }

  // ---------- customize the top bar: show or hide items, and put them in your own order ----------
  topbarEl(id) {
    const e = document.getElementById(id);
    return id === "syncSymbol" ? e?.closest("label") : e;
  }
  applyTopbarCustom() {
    const bar = $(".topbar"),
      c = this.settings.topbar || {};
    const items = TOPBAR_ITEMS.map(([id]) => ({ id, el: this.topbarEl(id) })).filter((x) => x.el && x.el.parentElement === bar);
    for (const x of items) x.el.classList.toggle("tb-off", !!c.hidden?.includes(x.id));
    // items fill the slots the default layout gives them, in the saved order
    const slots = [...items].sort((p, q) => (p.el.compareDocumentPosition(q.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const rank = (id) => (c.order?.includes(id) ? c.order.indexOf(id) : 1000 + TOPBAR_ITEMS.findIndex(([k]) => k === id));
    const want = [...items].sort((p, q) => rank(p.id) - rank(q.id));
    if (want.every((x, i) => x.el === slots[i].el)) return;
    const holes = slots.map((s) => {
      const ph = document.createComment("slot");
      s.el.replaceWith(ph);
      return ph;
    });
    holes.forEach((ph, i) => ph.replaceWith(want[i].el));
  }
  openTopbarCustomize() {
    const c = (this.settings.topbar ||= {});
    let order = TOPBAR_ITEMS.map(([id]) => id).sort((p, q) => {
      const r = (id) => (c.order?.includes(id) ? c.order.indexOf(id) : 1000 + TOPBAR_ITEMS.findIndex(([k]) => k === id));
      return r(p) - r(q);
    });
    const label = Object.fromEntries(TOPBAR_ITEMS);
    const card = this.modal(
      "Customize the top bar",
      '<p class="hint-text">Tick to show an item, drag the handle or use the arrows to move it. The symbol box, Back and the buttons on the right stay where they are.</p><ul class="tbc-list" id="tbcList"></ul>',
      { foot: '<button class="btn" data-reset style="margin-right:auto">Reset</button><button class="btn primary" data-done>Done</button>' },
    );
    const commit = () => {
      c.order = order;
      c.hidden = [...card.querySelectorAll("#tbcList input:not(:checked)")].map((i) => i.closest("li").dataset.id);
      this.persist();
      this.layoutTopbar();
    };
    const draw = () => {
      const hidden = new Set(c.hidden || []);
      card.querySelector("#tbcList").innerHTML = order
        .map((id) => `<li draggable="true" data-id="${id}"><span class="grip" title="Drag to move">&#8942;&#8942;</span><label><input type="checkbox" ${hidden.has(id) ? "" : "checked"}> ${esc(label[id])}</label><button class="btn small" data-mv="-1" title="Move up">&#9650;</button><button class="btn small" data-mv="1" title="Move down">&#9660;</button></li>`)
        .join("");
    };
    draw();
    const list = card.querySelector("#tbcList");
    list.onchange = commit;
    list.onclick = (e) => {
      const mv = e.target.closest("[data-mv]")?.dataset.mv;
      if (!mv) return;
      const id = e.target.closest("li").dataset.id,
        i = order.indexOf(id),
        j = i + Number(mv);
      if (j < 0 || j >= order.length) return;
      [order[i], order[j]] = [order[j], order[i]];
      commit();
      draw();
    };
    let dragId = null;
    list.ondragstart = (e) => (dragId = e.target.closest("li")?.dataset.id);
    list.ondragover = (e) => e.preventDefault();
    list.ondrop = (e) => {
      e.preventDefault();
      const to = e.target.closest("li")?.dataset.id;
      if (!dragId || !to || to === dragId) return;
      order.splice(order.indexOf(dragId), 1);
      order.splice(order.indexOf(to), 0, dragId);
      commit();
      draw();
    };
    card.querySelector("[data-done]").onclick = () => this.closeModal();
    card.querySelector("[data-reset]").onclick = () => {
      delete this.settings.topbar;
      this.persist();
      this.layoutTopbar();
      this.closeModal();
    };
  }

  goBack() {
    const prev = this.symBack?.pop();
    if (prev) this.setSymbol(prev, this.active, true);
  }

  setTf(tf) {
    this.active.cfg.tf = tf;
    this.active.load();
    this.syncToolbar();
    this.persist();
  }

  setSymbol(sym, pane = this.active, fromBack = false) {
    // remember where we came from, for the Back button
    if (!fromBack && pane?.cfg.symbol && pane.cfg.symbol !== sym) {
      (this.symBack ||= []).push(pane.cfg.symbol);
      if (this.symBack.length > 30) this.symBack.shift();
    }
    const targets = this.settings.syncSymbol ? this.panes : [pane];
    for (const p of targets) {
      p.cfg.symbol = sym;
      p.cfg.compare = p.cfg.compare.filter((s) => s !== sym);
      p.load();
    }
    this.syncToolbar();
    this.persist();
  }

  // ---------- previous / next share and the Favorites star (the pill at the foot of the chart) ----------
  favorites() {
    return this.state.watchlists[this.state.activeWatchlist] || [];
  }
  stepShare(dir) {
    const list = this.favorites();
    if (!list.length) return this.toast("Add shares to Favorites first (the star beside the chart).");
    const at = list.indexOf(this.active.cfg.symbol);
    const next = at < 0 ? (dir > 0 ? 0 : list.length - 1) : (at + dir + list.length) % list.length;
    this.setSymbol(list[next]);
  }
  toggleFavorite() {
    const sym = this.active?.cfg.symbol;
    if (!sym) return;
    const list = this.favorites();
    this.state.watchlists[this.state.activeWatchlist] = list.includes(sym) ? list.filter((s) => s !== sym) : [...list, sym];
    this.persist();
    this.syncFavorite();
    this.panels?.refreshSide();
  }
  syncFavorite() {
    const on = this.favorites().includes(this.active?.cfg.symbol);
    const b = $("#favShare");
    b.classList.toggle("on", on);
    b.title = on ? "Remove from Favorites" : "Add to Favorites";
  }

  // ---------- indicator templates: a named set of indicators, saved from this chart and loaded onto any chart ----------
  openTemplates() {
    const p = this.active;
    if (!p) return;
    const builtin = () => [
      { id: "ema", params: { length: 14 } },
      { id: "rsi", params: {} },
      { id: "macd", params: {} },
      { id: "chartpatterns", params: {} },
    ];
    const saved = (this.state.templates ||= {});
    const card = this.modal(
      "Indicator templates",
      `<div class="list" id="tplList"></div><div class="tpl-save"><input class="search-in" id="tplName" placeholder="Name for the indicators on this chart" autocomplete="off"><button class="btn" id="tplSave">Save</button></div>`,
    );
    const apply = (inds) => {
      p.cfg.indicators = inds.map((i) => ({ uid: newUid(), id: i.id, params: structuredClone(i.params || {}) }));
      p.render(false);
      this.persist();
      this.closeModal();
    };
    const draw = () => {
      const row = (name, extra) => `<div class="tpl-row" data-name="${esc(name)}"><span>${esc(name)}</span>${extra}<button class="btn small" data-act="apply">Apply</button></div>`;
      card.querySelector("#tplList").innerHTML =
        row("BullBD default (MA, RSI, MACD, patterns)", "") +
        Object.keys(saved).map((n) => row(n, '<button class="btn small" data-act="del" title="Delete this template">Delete</button>')).join("");
    };
    draw();
    card.querySelector("#tplList").onclick = (e) => {
      const act = e.target.dataset.act;
      const name = e.target.closest(".tpl-row")?.dataset.name;
      if (!act || !name) return;
      if (act === "del") {
        delete saved[name];
        this.persist();
        draw();
      } else apply(name in saved ? saved[name] : builtin());
    };
    card.querySelector("#tplSave").onclick = () => {
      const name = card.querySelector("#tplName").value.trim();
      if (!name) return this.toast("Type a name for the template first.");
      saved[name] = p.cfg.indicators.map(({ id, params }) => ({ id, params: structuredClone(params || {}) }));
      this.persist();
      card.querySelector("#tplName").value = "";
      draw();
      this.toast(`Saved "${name}" with ${saved[name].length} indicators.`);
    };
  }

  buildRangeBar() {
    const spans = [["5d", 5], ["1m", 31], ["3m", 92], ["6m", 183], ["1y", 365], ["5y", 1826], ["All", null]];
    const bar = $("#rangeBar");
    bar.insertAdjacentHTML("afterbegin", spans.map(([t, d]) => `<button data-days="${d}">${t}</button>`).join(""));
    // the time in the chart's time zone, ticking beside the zone picker
    const tick = () => {
      $("#clock").textContent = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: this.settings.utc ? "UTC" : undefined });
    };
    tick();
    setInterval(tick, 1000);
    const off = -new Date().getTimezoneOffset() / 60;
    const tz = $("#tzSel");
    tz.innerHTML = `<option value="0">UTC${off >= 0 ? "+" : ""}${off}</option><option value="1">UTC</option>`;
    tz.value = this.settings.utc ? "1" : "0";
    tz.onchange = () => {
      this.settings.utc = tz.value === "1";
      this.persist();
      this.panes.forEach((p) => p.load({ keepView: true }));
    };
    $("#gotoBtn").onclick = () => {
      const i = $("#gotoDate");
      i.value = "";
      i.showPicker ? i.showPicker() : i.click();
    };
    $("#gotoDate").onchange = (e) => e.target.value && this.active?.goToDate(e.target.value);
    $("#pctBtn").onclick = () => {
      this.active.cfg.pct = !this.active.cfg.pct;
      this.active.render(false);
      this.syncToolbar();
      this.persist();
    };
    $("#autoBtn").onclick = () => this.active?.chart.priceScale("right").applyOptions({ autoScale: true });
    bar.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b || !("days" in b.dataset)) return;
      const days = b.dataset.days === "null" ? null : Number(b.dataset.days);
      this.span = days; // charts opened later in a bigger layout start on the same span
      for (const p of this.settings.syncSymbol ? this.panes : [this.active]) p?.setSpan(days);
    };
  }

  stepDrawings(redo) {
    const sym = this.active?.cfg.symbol;
    const h = this.hist?.[sym];
    const from = redo ? h?.redo : h?.undo;
    if (!from?.length) return this.toast(redo ? "Nothing to redo." : "Nothing to undo.");
    (redo ? h.undo : h.redo).push(this.getDrawings(sym));
    this.saveDrawings(sym, from.pop(), true);
  }

  setDrawbar(open) {
    this.settings.drawCollapsed = !open;
    $(".main").classList.toggle("draw-collapsed", !open);
    this.persist();
    requestAnimationFrame(() => window.dispatchEvent(new Event("resize"))); // charts refit the wider area
  }

  buildDrawbar() {
    const bar = $("#drawbar");
    // Tools sit in groups like BullBD's toolbar: the button shows the last tool used, a flyout lists the rest.
    const T = Object.fromEntries(TOOLS.map((t) => [t.id, t]));
    const item = (t, label = "") => `<button data-tool="${t.id}" title="${t.label}"><svg viewBox="0 0 24 24">${t.icon}</svg>${label}</button>`;
    const group = (ids) =>
      ids.length === 1
        ? item(T[ids[0]])
        : `<div class="dg">${item(T[ids[0]])}<div class="dg-fly">${ids.map((id) => item(T[id], `<span>${T[id].label}</span>`)).join("")}</div></div>`;
    // BullBD's groups, in its order: cursors, lines, Fibonacci, shapes, annotation, patterns, prediction and measurement
    bar.innerHTML =
      [["cursor", "dot", "arrowcursor", "eraser"]].map(group).join("") + "<hr>" +
      [
        ["trend", "arrow", "info", "angle", "ray", "extended", "hline", "hray", "vline", "crossline", "regression", "flat", "channel", "disjoint"],
        ["fib", "fibext", "fibchannel", "fibtimezone", "trendfibtime", "fibcircles", "fibspiral", "fibarcs", "fibwedge", "fibfan", "gannbox", "gannsquare", "gannsquarefixed", "gannfan", "pitchfork", "insidepitchfork", "schiff", "mschiff", "pitchfan"],
        ["brush", "highlighter", "rect", "rotated", "circle", "ellipse", "triangle", "polyline", "path", "curve", "doublecurve", "arc"],
        ["text", "note", "anchoredtext", "anchorednote", "callout", "signpost", "balloon", "arrowmarker", "pricelabel", "pricenote", "arrowup", "arrowdown", "arrowleft", "arrowright", "flag"],
        ["xabcd", "cypher", "abcd", "trianglepattern", "threedrives", "headshoulders", "elliottimpulse", "elliotttriangle", "elliotttriple", "elliottcorrection", "elliottdouble", "cyclic", "timecycles", "sine"],
        ["long", "short", "forecast", "projection", "barspattern", "fixedvp", "daterange", "pricerange", "daterangeprice", "measure"],
        ["emoji_star", "emoji_thumbsup", "emoji_thumbsdown", "emoji_warning", "emoji_check", "emoji_cross", "emoji_fire", "emoji_money", "emoji_rocket", "emoji_chartup", "emoji_chartdown", "emoji_bull", "emoji_bear", "emoji_eyes", "emoji_bell", "emoji_redflag"],
      ].map(group).join("") +
      "<hr>" + item(T.zoom) +
      '<button data-act="magnet" title="Magnet: snap drawing points to the nearest open, high, low or close"><svg viewBox="0 0 24 24"><path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4zM6 8h4M14 8h4"/></svg></button>' +
      '<button data-act="stay" title="Stay in drawing mode: keep the tool after placing a drawing"><svg viewBox="0 0 24 24"><path d="M4 20l4-1L19 8l-3-3L5 16zM14 7l3 3"/></svg></button>' +
      '<button data-act="lock" title="Lock drawings: stops them being selected or deleted"><svg viewBox="0 0 24 24"><path d="M6 11h12v9H6zM8 11V8a4 4 0 0 1 8 0v3"/></svg></button>' +
      '<button data-act="hide" title="Hide all drawings"><svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M4 20L20 4"/></svg></button>' +
      '<hr><button data-act="delete" title="Remove the selected drawing, or all drawings if none is selected"><svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>' +
      '<button data-act="collapse" class="dg-collapse" title="Hide the drawing toolbar"><svg viewBox="0 0 24 24"><path d="M15 6l-6 6 6 6"/></svg></button>';
    for (const [act, flag] of [["magnet", "magnet"], ["lock", "lockDrawings"], ["hide", "hideDrawings"]])
      bar.querySelector(`[data-act="${act}"]`).classList.toggle("active", !!this[flag]);
    bar.querySelector('[data-act="stay"]').classList.toggle("active", !!this.settings.stayInDrawMode);
    $(".main").classList.toggle("draw-collapsed", !!this.settings.drawCollapsed);
    $("#drawOpen").onclick = () => this.setDrawbar(true);
    bar.onclick = (e) => {
      const b = e.target.closest("button");
      if (!b) return;
      const fly = b.closest(".dg-fly");
      if (fly) {
        // picking from a flyout puts that tool on the group's button and closes the flyout
        const g = fly.parentElement;
        const main = g.firstElementChild;
        main.dataset.tool = b.dataset.tool;
        main.title = b.title;
        main.innerHTML = b.querySelector("svg").outerHTML;
        g.classList.add("shut");
        g.onmouseleave = () => g.classList.remove("shut");
      }
      if (["cursor", "dot", "arrowcursor"].includes(b.dataset.tool)) {
        this.setCursorStyle(b.dataset.tool);
        this.setTool("cursor");
      } else if (b.dataset.tool)
        this.setTool(this.tool === b.dataset.tool ? "cursor" : b.dataset.tool);
      const flag = { magnet: "magnet", lock: "lockDrawings", hide: "hideDrawings" }[b.dataset.act];
      if (flag) {
        this[flag] = !this[flag];
        this.settings[flag] = this[flag];
        this.persist();
        b.classList.toggle("active", this[flag]);
        for (const p of this.panes) {
          if (flag !== "magnet") p.drawings.selected = null;
          p.drawings.update();
        }
      }
      if (b.dataset.act === "stay") {
        this.settings.stayInDrawMode = !this.settings.stayInDrawMode;
        b.classList.toggle("active", this.settings.stayInDrawMode);
        this.persist();
      }
      if (b.dataset.act === "collapse") this.setDrawbar(false);
      // the bin removes the selected drawing, or every drawing on this symbol when none is selected (as BullBD's does)
      if (
        b.dataset.act === "delete" &&
        !this.active.deleteSelectedDrawing() &&
        this.active.drawings.items.length &&
        confirm(`Remove every drawing on ${ticker(this.active.cfg.symbol)}?`)
      )
        this.active.clearDrawings();
    };
    this.setTool("cursor");
  }

  // Cursor styles: Cross (the crosshair), Dot and Arrow. The last two hide the crosshair lines.
  setCursorStyle(id) {
    this.cursorTool = id;
    this.settings.cursorStyle = { cursor: "cross", dot: "dot", arrowcursor: "arrow" }[id] || "cross";
    this.applyCursorClass();
    this.panes.forEach((p) => p.applyChartSettings());
    this.persist();
  }
  applyCursorClass() {
    const s = this.settings.cursorStyle || "cross";
    document.body.classList.toggle("cur-dot", s === "dot");
    document.body.classList.toggle("cur-arrow", s === "arrow");
  }

  setTool(tool) {
    this.tool = tool;
    // with the cursor selected, the button for the chosen cursor style is the lit one
    const shown = tool === "cursor" ? this.cursorTool || "cursor" : tool;
    document
      .querySelectorAll("#drawbar [data-tool]")
      .forEach((b) => b.classList.toggle("active", b.dataset.tool === shown));
    // a tool picked by a shortcut shows on its group's button
    const inFly = document.querySelector(`#drawbar .dg-fly [data-tool="${shown}"]`);
    if (inFly) {
      const main = inFly.closest(".dg").firstElementChild;
      main.dataset.tool = shown;
      main.title = inFly.title;
      main.innerHTML = inFly.querySelector("svg").outerHTML;
      main.classList.add("active");
    }
    for (const p of this.panes) p.setInteractive(tool === "cursor");
    document.body.style.cursor = tool === "cursor" ? "" : "crosshair";
  }

  // ---------- modals ----------
  modal(title, bodyHtml, { foot = "", wide = false } = {}) {
    const card = $("#modalCard");
    card.style.width = wide ? "min(780px, 96vw)" : "";
    card.innerHTML = `<div class="modal-head"><span>${esc(title)}</span><button data-close title="Close"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div><div class="modal-body">${bodyHtml}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ""}`;
    $("#modal").classList.remove("hidden");
    card.querySelector("[data-close]").onclick = () => this.closeModal();
    $("#modal").onmousedown = (e) => {
      if (e.target.id === "modal") this.closeModal();
    };
    return card;
  }
  closeModal() {
    $("#modal").classList.add("hidden");
    $("#modalCard").innerHTML = "";
  }

  openSymbolSearch(initial = "", onPick = null, title = "Symbol search") {
    const card = this.modal(
      title,
      `<input class="search-in" id="symQ" placeholder="DSEX, AL-HAJTEX, ORIONINFU…" autocomplete="off" value="${esc(initial)}"><div class="list" id="symList"></div><div class="hint-text" style="margin-top:8px">Dhaka Stock Exchange shares and indexes (DSEX, DS30), from your day-end files, and your own CSV files.</div>`,
    );
    const q = card.querySelector("#symQ"),
      list = card.querySelector("#symList");
    let sel = 0,
      results = [],
      timer;
    const pick = (sym) => {
      this.closeModal();
      if (onPick) onPick(sym);
      else this.setSymbol(sym);
    };
    const draw = () => {
      list.innerHTML =
        results
          .map(
            (r, i) =>
              `<div class="item ${i === sel ? "sel" : ""}" data-i="${i}"><span><b>${esc(ticker(r.symbol))}</b> <span class="muted">${esc(r.name || "")}</span></span><span class="meta">${esc(r.type || "")} · ${esc(r.exchange || "")}</span></div>`,
          )
          .join("") ||
        (q.value.trim()
          ? `<div class="item" data-raw="1"><span>Open <b>${esc(q.value.trim().toUpperCase())}</b></span><span class="meta">press Enter</span></div>`
          : "");
    };
    const run = async () => {
      const v = q.value.trim();
      if (!v) {
        results = [];
        draw();
        return;
      }
      try {
        results = await api.search(v);
      } catch {
        results = [];
      }
      if (q.value.trim() === v) {
        sel = 0;
        draw();
      }
    };
    q.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(run, 180);
    };
    q.onkeydown = (e) => {
      if (e.key === "ArrowDown") {
        sel = Math.min(sel + 1, results.length - 1);
        draw();
        e.preventDefault();
      }
      if (e.key === "ArrowUp") {
        sel = Math.max(sel - 1, 0);
        draw();
        e.preventDefault();
      }
      if (e.key === "Enter") pick(results[sel]?.symbol || q.value.trim());
    };
    list.onclick = (e) => {
      const it = e.target.closest(".item");
      if (!it) return;
      pick(
        it.dataset.raw ? q.value.trim() : results[Number(it.dataset.i)].symbol,
      );
    };
    q.focus();
    q.setSelectionRange(q.value.length, q.value.length);
    if (initial) run();
  }

  openIndicatorPicker() {
    const card = this.modal(
      "Indicators",
      `<input class="search-in" id="indQ" placeholder="Search ${INDICATORS.length} indicators…" autocomplete="off"><div class="list" id="indList"></div>`,
      {
        foot: '<span class="hint-text" style="margin-right:auto">No limit per chart. Write your own in the Indicator editor tab.</span><button class="btn" data-new>New custom indicator</button>',
      },
    );
    const q = card.querySelector("#indQ"),
      list = card.querySelector("#indList");
    const draw = () => {
      const term = q.value.trim().toLowerCase();
      const groups = {};
      for (const d of INDICATORS) {
        if (
          term &&
          !`${d.name} ${d.id} ${d.group}`.toLowerCase().includes(term)
        )
          continue;
        (groups[d.group || "Other"] ||= []).push(d);
      }
      list.innerHTML = Object.entries(groups)
        .sort(([g1], [g2]) => (g2 === "Quant (bonus)") - (g1 === "Quant (bonus)"))
        .map(
          ([g, ds]) =>
            `<div class="group ${g === "Quant (bonus)" ? "gold-text" : ""}">${esc(g)}</div>${ds.map((d) => `<div class="item" data-id="${esc(d.id)}"><span>${esc(d.name)}</span><span class="meta">${d.overlay ? "on price" : "own pane"}</span></div>`).join("")}`,
        )
        .join("");
    };
    q.oninput = draw;
    list.onclick = (e) => {
      const it = e.target.closest("[data-id]");
      if (!it) return;
      const uid = this.active.addIndicator(it.dataset.id);
      const anchor = (BY_ID[it.dataset.id].inputs || []).find((i) => i.type === "time");
      if (anchor) {
        this.closeModal();
        this.pickAnchor(this.active, uid, anchor.key);
      } else this.toast(`Added ${BY_ID[it.dataset.id].name}`);
    };
    card.querySelector("[data-new]").onclick = () => {
      this.closeModal();
      this.panels.showBottom("editor");
    };
    draw();
    q.focus();
  }

  /** Wait for a click on the chart and anchor indicator `uid` there (Anchored VWAP). Escape keeps the current anchor. */
  pickAnchor(pane, uid, key) {
    this.pendingAnchor = { pane, uid, key };
    this.setTool("anchor-pick");
    this.toast("Click the bar to anchor it to.");
  }

  openIndicatorSettings(pane, ind) {
    const def = BY_ID[ind.id];
    const fields = (def.inputs || [])
      .map((i) => {
        const v = ind.params?.[i.key] ?? i.default;
        if (i.type === "source") {
          // Indicators on indicators: any output of another indicator on this chart can be the source.
          const others = pane.cfg.indicators
            .filter((x) => x.uid !== ind.uid && !String(x.params?.source || "").includes(ind.uid) && BY_ID[x.id]?.outputs.length)
            .flatMap((x) => BY_ID[x.id].outputs.map((o) => [`ind:${x.uid}:${o.key}`, `${(/\(([^)]+)\)$/.exec(BY_ID[x.id].name)?.[1].split(" / ")[0] || BY_ID[x.id].name)} ${pane.indicatorParamsLabel(x)}: ${o.label}`]));
          const price = ["close", "open", "high", "low", "hl2", "hlc3", "ohlc4", "hlcc4"].map((s) => `<option ${s === v ? "selected" : ""}>${s}</option>`).join("");
          const inds = others.map(([val, label]) => `<option value="${esc(val)}" ${val === v ? "selected" : ""}>${esc(label)}</option>`).join("");
          return `<label class="field">${esc(i.label)}<select data-k="${i.key}"><optgroup label="Price">${price}</optgroup>${inds ? `<optgroup label="Another indicator">${inds}</optgroup>` : ""}</select></label>`;
        }
        if (i.type === "select")
          return `<label class="field">${esc(i.label)}<select data-k="${i.key}">${i.options.map((s) => `<option ${s === v ? "selected" : ""}>${s}</option>`).join("")}</select></label>`;
        if (i.type === "time") {
          const local = v ? new Date((v - new Date(v * 1000).getTimezoneOffset() * 60) * 1000).toISOString().slice(0, 16) : "";
          return `<label class="field">${esc(i.label)}<input data-k="${i.key}" data-type="time" type="datetime-local" value="${local}"><button class="btn small" type="button" data-pick="${i.key}">Pick on chart</button></label>`;
        }
        return `<label class="field">${esc(i.label)}<input data-k="${i.key}" data-type="${i.type}" type="number" step="${i.type === "int" ? 1 : "any"}" value="${v}"></label>`;
      })
      .join("");
    const colors = def.outputs
      .map(
        (o) =>
          `<label class="field">${esc(o.label)}<input data-c="${o.key}" type="color" value="${(ind.colors?.[o.key] || o.color).slice(0, 7)}"></label>`,
      )
      .join("");
    const card = this.modal(
      def.name,
      `<div class="form-grid">${fields || '<span class="hint-text">No inputs.</span>'}<label class="field">Timeframe<select data-tf>${["", "5m", "15m", "1h", "4h", "1D", "1W", "1M"].map((t) => `<option value="${t}" ${(ind.tf || "") === t ? "selected" : ""}>${t || `Same as chart (${pane.cfg.tf})`}</option>`).join("")}</select></label></div><p class="hint-text">A higher timeframe shows its value once each of its bars has closed, so history never peeks ahead.</p>${colors ? `<h4>Colours</h4><div class="form-grid">${colors}</div>` : ""}`,
      {
        foot: '<button class="btn" data-reset>Defaults</button><button class="btn primary" data-ok>Apply</button>',
      },
    );
    card.querySelector("[data-ok]").onclick = () => {
      ind.params = {};
      card.querySelectorAll("[data-k]").forEach((el) => {
        ind.params[el.dataset.k] =
          el.dataset.type === "time"
            ? el.value
              ? Math.floor(new Date(el.value).getTime() / 1000)
              : 0
            : el.dataset.type
              ? Number(el.value)
              : el.value;
      });
      ind.colors = {};
      card.querySelectorAll("[data-c]").forEach((el) => {
        ind.colors[el.dataset.c] = el.value;
      });
      ind.tf = card.querySelector("[data-tf]").value || undefined;
      this.closeModal();
      pane.render(false);
      this.persist();
    };
    card.querySelectorAll("[data-pick]").forEach((b) => {
      b.onclick = () => {
        this.closeModal();
        this.pickAnchor(pane, ind.uid, b.dataset.pick);
      };
    });
    card.querySelector("[data-reset]").onclick = () => {
      ind.params = {};
      ind.colors = {};
      this.closeModal();
      pane.render(false);
      this.persist();
    };
  }

  // The Status line, navigation and pane-button settings work through classes on the page.
  applyChartClasses() {
    const c = this.settings.chart,
      b = document.body.classList;
    b.toggle("lg-no-desc", !c.sDesc);
    b.toggle("lg-no-status", !c.sStatus);
    b.toggle("lg-no-ohlc", !c.sOhlc);
    b.toggle("lg-no-change", !c.sChange);
    b.toggle("lg-no-vol", !c.sVolume);
    b.toggle("lg-no-titles", !c.sTitles);
    b.toggle("lg-no-args", !c.sArgs);
    b.toggle("lg-no-values", !c.sValues);
    b.toggle("nav-never", c.navButtons === "never");
    b.toggle("nav-always", c.navButtons === "always");
    b.toggle("pane-never", c.paneButtons === "never");
    b.toggle("pane-always", c.paneButtons === "always");
  }

  openSettings() {
    const s = this.settings,
      cs = s.chart;
    const chk = (k, label) => `<label class="field chk"><input type="checkbox" data-ck="${k}" ${cs[k] ? "checked" : ""}> ${label}</label>`;
    const sel = (k, label, opts) => `<label class="field">${label}<select data-ck="${k}">${opts.map(([v, t]) => `<option value="${esc(String(v))}" ${String(cs[k]) === String(v) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;
    const num = (k, label, min, max) => `<label class="field">${label}<input type="number" data-ck="${k}" min="${min}" max="${max}" value="${cs[k]}"></label>`;
    const col = (k, label, dflt) => `<label class="field">${label}<input type="color" data-ck="${k}" data-color data-dflt="${dflt}" value="${cs[k] || dflt}"></label>`;
    const themeVar = (n, fallback) => {
      const v = getComputedStyle(document.documentElement).getPropertyValue(n).trim();
      return /^#[0-9a-f]{6}$/i.test(v) ? v : fallback;
    };
    const UP = "#089981",
      DN = "#f23645";
    const panes = {
      Symbol: `<div class="form-grid">${chk("colorPrev", "Color bars based on previous close")}
        ${col("bodyUp", "Body, up", UP)}${col("bodyDown", "Body, down", DN)}${col("borderUp", "Borders, up", UP)}${col("borderDown", "Borders, down", DN)}${col("wickUp", "Wick, up", UP)}${col("wickDown", "Wick, down", DN)}
        ${chk("lastLine", "Last price line")}${chk("hiLoLines", "High and low price lines")}
        ${sel("precision", "Precision", [["auto", "Default"], [0, "1"], [1, "0.1"], [2, "0.01"], [3, "0.001"], [4, "0.0001"]])}
        <label class="field">Time axis<select id="sUtc"><option value="0" ${!s.utc ? "selected" : ""}>My local time</option><option value="1" ${s.utc ? "selected" : ""}>UTC</option></select></label></div>`,
      "Status line": `<div class="form-grid">${chk("sDesc", "Description")}${chk("sStatus", "Open market status")}${chk("sOhlc", "OHLC values")}${chk("sChange", "Bar change values")}${chk("sVolume", "Volume")}${chk("sTitles", "Indicator titles")}${chk("sArgs", "Indicator arguments")}${chk("sValues", "Indicator values")}</div>`,
      Scales: `<div class="form-grid">${chk("lastLabel", "Symbol last price label")}${chk("hiLoLabels", "High and low price labels")}
        ${sel("dateFormat", "Date format", [["dd MMM 'yy", "29 Sep '97"], ["yyyy-MM-dd", "1997-09-29"], ["dd/MM/yyyy", "29/09/1997"], ["MM/dd/yyyy", "09/29/1997"]])}</div>
        <p class="hint-text">Charts show no countdown to bar close and no session breaks.</p>`,
      Appearance: `<div class="form-grid">${sel("bgType", "Background", [["solid", "Solid"], ["gradient", "Gradient"]])}
        ${col("bgColor", "Background colour (top)", themeVar("--bg", "#0d1218"))}${col("bgColor2", "Gradient colour (bottom)", themeVar("--panel", "#141b23"))}
        ${col("gridColor", "Grid lines", "#222c38")}${col("crosshairColor", "Crosshair", "#8794a3")}${col("textColor", "Scales text", themeVar("--text", "#e3e9ef"))}${col("scaleLineColor", "Scales lines", "#222c38")}
        ${chk("vGrid", "Vertical grid lines")}${chk("hGrid", "Horizontal grid lines")}
        ${num("fontSize", "Scales text size", 8, 20)}
        ${sel("crosshair", "Crosshair", [["normal", "Free"], ["magnet", "Snap to bars"], ["hidden", "Hidden"]])}
        ${chk("watermark", "Watermark (symbol name)")}
        ${sel("navButtons", "Navigation buttons", [["hover", "Visible on mouse over"], ["always", "Always visible"], ["never", "Hidden"]])}
        ${sel("paneButtons", "Pane buttons", [["hover", "Visible on mouse over"], ["always", "Always visible"], ["never", "Hidden"]])}
        ${num("marginTop", "Top margin (%)", 0, 60)}${num("marginBottom", "Bottom margin (%)", 0, 60)}${num("rightMargin", "Right margin (bars)", 0, 60)}</div>`,
      General: `<div class="form-grid">
        <label class="field">Bars to load per chart<input id="sBars" type="number" min="200" max="20000" step="100" value="${s.bars}"></label>
        <label class="field">Volume on the price chart<select id="sVol"><option value="1" ${s.volume ? "selected" : ""}>Show</option><option value="0" ${!s.volume ? "selected" : ""}>Hide</option></select></label>
        <label class="field">After placing a drawing<select id="sStay"><option value="0" ${!s.stayInDrawMode ? "selected" : ""}>Back to cursor</option><option value="1" ${s.stayInDrawMode ? "selected" : ""}>Keep the tool</option></select></label>
        <label class="field">Crosshair across charts<select id="sSync"><option value="0" ${!s.syncCrosshair ? "selected" : ""}>Independent</option><option value="1" ${s.syncCrosshair ? "selected" : ""}>Synced</option></select></label></div>
        <p class="hint-text">Everything you save lives in the <code>data</code> folder next to the app, on your machine.</p>`,
    };
    const names = Object.keys(panes);
    const card = this.modal(
      "Chart settings",
      `<div class="set-tabs">${names.map((n, i) => `<button data-t="${i}" class="${i ? "" : "active"}">${n}</button>`).join("")}</div>${names.map((n, i) => `<div class="set-pane ${i ? "hidden" : ""}" data-p="${i}">${panes[n]}</div>`).join("")}`,
      { foot: '<select class="in" id="setTpl" title="Chart settings templates" style="margin-right:8px"></select><button class="btn" data-reset style="margin-right:auto">Defaults</button><button class="btn" data-close2>Cancel</button><button class="btn primary" data-ok>Ok</button>' },
    );
    card.querySelector(".set-tabs").onclick = (e) => {
      const t = e.target.dataset.t;
      if (t == null) return;
      card.querySelectorAll(".set-tabs button").forEach((b) => b.classList.toggle("active", b.dataset.t === t));
      card.querySelectorAll(".set-pane").forEach((p) => p.classList.toggle("hidden", p.dataset.p !== t));
    };
    card.querySelectorAll("[data-color]").forEach((el) => (el.oninput = () => (el.dataset.touched = "1")));
    const done = () => {
      this.closeModal();
      this.applyChartClasses();
      this.persist();
      this.panes.forEach((p) => p.load({ keepView: true }));
    };
    card.querySelector("[data-close2]").onclick = () => this.closeModal();
    card.querySelector("[data-reset]").onclick = () => {
      s.chart = { ...CHART_DEFAULTS };
      done();
    };
    // a template is a named copy of every chart setting; picking one fills the form (Ok applies it)
    const gather = () => {
      const next = { ...cs };
      card.querySelectorAll("[data-ck]").forEach((el) => {
        const k = el.dataset.ck;
        if (el.type === "checkbox") next[k] = el.checked;
        else if (el.type === "number") next[k] = Number(el.value);
        else if ("color" in el.dataset) {
          if (el.dataset.touched) next[k] = el.value;
        } else next[k] = el.value;
      });
      return next;
    };
    const fill = (obj) => {
      card.querySelectorAll("[data-ck]").forEach((el) => {
        const v = obj[el.dataset.ck];
        if (el.type === "checkbox") el.checked = !!v;
        else if ("color" in el.dataset) {
          el.value = v || el.dataset.dflt;
          el.dataset.touched = v ? "1" : "";
        } else if (v !== undefined) el.value = v;
      });
    };
    const tpls = (this.state.chartTemplates ||= {});
    const tplSel = card.querySelector("#setTpl");
    const drawTpl = () => {
      tplSel.innerHTML = `<option value="">Template…</option>${Object.keys(tpls).map((n) => `<option value="t:${esc(n)}">${esc(n)}</option>`).join("")}<option value="__save">Save current as…</option><option value="__del">Delete a template…</option>`;
    };
    drawTpl();
    tplSel.onchange = () => {
      const v = tplSel.value;
      if (v === "__save") {
        const name = (prompt("Name for this set of chart settings:", "") || "").trim();
        if (name) tpls[name] = gather();
        this.persist();
      } else if (v === "__del") {
        const name = (prompt(`Delete which template? (${Object.keys(tpls).join(", ") || "none saved"})`, "") || "").trim();
        if (name in tpls) delete tpls[name];
        this.persist();
      } else if (v.startsWith("t:")) fill({ ...CHART_DEFAULTS, ...tpls[v.slice(2)] });
      drawTpl();
    };
    card.querySelector("[data-ok]").onclick = () => {
      const next = gather();
      s.chart = next;
      Object.assign(s, {
        bars: Math.max(200, Math.min(20000, Number($("#sBars").value) || 3000)),
        utc: $("#sUtc").value === "1",
        volume: $("#sVol").value === "1",
        stayInDrawMode: $("#sStay").value === "1",
        syncCrosshair: $("#sSync").value === "1",
      });
      done();
    };
  }

  syncCrosshair(src, p) {
    const utc = src.timeOfLogical(p.logical);
    for (const pane of this.panes) {
      if (pane === src || !pane.shown.length) continue;
      const l = pane.logicalOf(utc);
      const i = Math.max(0, Math.min(pane.shown.length - 1, Math.round(l)));
      const b = pane.shown[i];
      if (b) pane.chart.setCrosshairPosition(b.close, pane.times[i], pane.main);
    }
  }

  exportCsv() {
    const p = this.active;
    const extra = {};
    for (const ind of p.cfg.indicators) {
      const def = BY_ID[ind.id];
      const res = p.indResults[ind.uid] || {};
      for (const o of def?.outputs || [])
        if (Array.isArray(res[o.key])) extra[`${ind.id}_${o.key}`] = res[o.key];
    }
    download(`${ticker(p.cfg.symbol)}-${p.cfg.tf}.csv`, toCsv(p.shown, extra));
  }

  // ---------- keys ----------
  bindKeys() {
    document.addEventListener("keydown", (e) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test(
        document.activeElement?.tagName,
      );
      if (e.key === "Escape") {
        if (!$("#modal").classList.contains("hidden")) return this.closeModal();
        if (this.tool !== "cursor") return this.setTool("cursor");
        if (this.active?.selectedPattern) return this.active.selectPattern(null);
        const full = this.panes.find((p) => p.el.classList.contains("max"));
        if (full) return this.paneAction(full, "maxchart");
        if (this.active?.drawings.selected) {
          this.active.drawings.selected = null;
          this.active.drawings.update();
        }
        return;
      }
      // Alt+1..4 pick 1h, 1D, 1W, 1M in the toolbar's order; Alt+[ and Alt+] step back and forward through them.
      // (Plain letters are taken: typing starts a symbol search.)
      // Alt+T trend line, Alt+H horizontal line, Alt+J horizontal ray, Alt+V vertical line, Alt+C cross line, Alt+F fib retracement (BullBD's shortcuts)
      const SHORTCUT_TOOLS = { KeyT: "trend", KeyH: "hline", KeyJ: "hray", KeyV: "vline", KeyC: "crossline", KeyF: "fib" };
      if (e.altKey && !typing && !e.ctrlKey && !e.metaKey && SHORTCUT_TOOLS[e.code]) {
        e.preventDefault();
        this.setTool(this.tool === SHORTCUT_TOOLS[e.code] ? "cursor" : SHORTCUT_TOOLS[e.code]);
        return;
      }
      if (e.altKey && !typing && !e.ctrlKey && !e.metaKey && this.active) {
        const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
        let tf = digit ? TF_QUICK[Number(digit) - 1] : null;
        if (e.code === "BracketLeft" || e.code === "BracketRight") {
          const at = TF_QUICK.indexOf(this.active.cfg.tf);
          if (at >= 0) tf = TF_QUICK[(at + (e.code === "BracketRight" ? 1 : -1) + TF_QUICK.length) % TF_QUICK.length];
        }
        if (tf) {
          e.preventDefault();
          this.setTf(tf);
          return;
        }
      }
      if (!typing && (e.ctrlKey || e.metaKey) && !e.altKey && /^[zy]$/i.test(e.key)) {
        e.preventDefault();
        this.stepDrawings(e.key.toLowerCase() === "y" || e.shiftKey);
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (
        (e.key === "Delete" || e.key === "Backspace") &&
        this.active?.deleteSelectedDrawing()
      ) {
        e.preventDefault();
        return;
      }
      if (!$("#modal").classList.contains("hidden")) return;
      if (/^[a-z0-9^]$/i.test(e.key)) {
        e.preventDefault();
        this.openSymbolSearch(e.key.toUpperCase());
      }
    });
  }

  // A drawn line as an alert condition: trend lines and rays are checked at the line's price on
  // each bar, on the server, so they fire with this tab closed.
  lineOperandFor(d) {
    const [a, b] = d.points;
    const line = (extend, label) => ({ kind: "line", label, line: { t1: a.time, p1: a.price, t2: b.time, p2: b.price, extend } });
    switch (d.type) {
      case "hline": return { kind: "value", v: Number(a.price.toPrecision(8)) };
      case "hray": return { kind: "line", label: "Horizontal ray", line: { t1: a.time, p1: a.price, t2: a.time + 1, p2: a.price, extend: "right" } };
      case "trend": return line("none", "Trend line (between its two points)");
      case "ray": return line("right", "Ray");
      case "extended": return line("both", "Extended line");
      case "channel": return line("none", "Channel's first line");
      default: return null;
    }
  }

  alertOnSelectedDrawing() {
    const d = this.active?.drawings.selected;
    if (!d) return this.toast("Click a line on the chart first to select it.");
    const right = this.lineOperandFor(d);
    if (!right) return this.toast("Alerts work on trend lines, rays, extended and horizontal lines.");
    this.panels.openAlertDialog({ rules: [{ left: { kind: "price", field: "close" }, op: "crosses", right }] });
  }

  // ---------- replay across charts ----------
  syncReplayFrom(pane, bar) {
    if (!bar) return;
    const end = bar.time + parseTf(pane.cfg.tf).seconds;
    for (const p of this.panes) if (p !== pane && p.bars.length && !(p.replay && !p.replay.follower)) p.replayTo(end);
  }
  onReplayStart(pane) {
    if (this.settings.syncReplay && !pane.replay?.follower) this.syncReplayFrom(pane, pane.bars[pane.replay.index]);
    this.syncToolbar();
    this.panels?.onReplayChange?.();
  }
  onReplayBar(pane, bar) {
    if (this.settings.syncReplay && !pane.replay?.follower) this.syncReplayFrom(pane, bar);
    this.panels?.onReplayBar?.(pane, bar);
  }
  onReplayStop(pane) {
    for (const p of this.panes) if (p !== pane && p.replay?.follower) p.stopReplay();
    this.syncToolbar();
    this.panels?.onReplayChange?.();
  }

  // ---------- prices, alerts, status ----------
  onPrice(symbol, price) {
    this.prices[symbol] = price;
    for (const fn of this.priceListeners) fn(symbol, price);
  }

  listenAlerts() {
    const es = new EventSource("/api/events");
    es.addEventListener("alert", (m) => {
      const e = JSON.parse(m.data);
      this.toast(e.text, "alert", 12000, "Alert");
      this.beep();
      if ("Notification" in window && Notification.permission === "granted")
        new Notification("Quant Terminal alert", { body: e.text });
      this.panels?.onAlertFired?.(e);
    });
  }

  // a chart pattern broke out, reached its target or failed (the chart's own check, so it works while the tab is open)
  patternAlert(text) {
    this.toast(text, "alert", 12000, "Pattern");
    this.beep();
    if ("Notification" in window && Notification.permission === "granted") new Notification("Quant Terminal pattern", { body: text });
  }

  beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(),
        g = ctx.createGain();
      o.connect(g);
      g.connect(ctx.destination);
      o.frequency.value = 880;
      g.gain.value = 0.08;
      o.start();
      o.stop(ctx.currentTime + 0.25);
    } catch {
      /* no audio */
    }
  }

  async checkHealth() {
    try {
      const h = await api.get("/api/health");
      const failing = Object.entries(h.providers || {})
        .filter(([, v]) => !v.ok)
        .map(([k]) => k);
      this.setStatus(
        failing.length ? "warn" : "ok",
        failing.length
          ? `Some sources are failing (${failing.join(", ")}); fallbacks are in use.`
          : "All data sources responding",
      );
    } catch {
      this.setStatus(
        "bad",
        "The local server is not responding. Is it still running?",
      );
    }
  }
  setStatus(level, title) {
    const el = $("#status");
    el.className = `status ${level}`;
    if (title) el.title = title;
  }

  // Plain text: names, files and error messages end up here, so nothing in them may become markup.
  toast(text, kind = "", ms = 3500, title = "") {
    const el = document.createElement("div");
    el.className = `toast ${kind}`;
    el.innerHTML = `${title ? `<b>${esc(title)}</b><br>` : ""}${esc(text)}`;
    $("#toasts").appendChild(el);
    setTimeout(() => el.remove(), ms);
  }
}

const app = new App();
window.app = app;
app.init().catch((e) => {
  console.error(e);
  document.body.insertAdjacentHTML(
    "beforeend",
    `<div class="toast err" style="position:fixed;left:20px;bottom:20px">Startup failed: ${esc(e.message)}</div>`,
  );
});

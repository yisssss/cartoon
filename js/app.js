(() => {
  const STORAGE_KEY = "contiEditorAutoSave.v1";
  const THEME_KEY = "contiEditorTheme";
  const SBI_KEY = "contiEditorSbi";
  const CHEER_KEY = "contiEditorCheer";
  const PX_PER_MM = 400 / 148;
  const MIN_W = 180, MAX_W = 2400, MIN_H = 180, MAX_H = 3200;
  const PRESETS = {
    A6: { w: Math.round(105 * PX_PER_MM), h: Math.round(148 * PX_PER_MM) },
    A5: { w: 400, h: 565 },
    B5: { w: 491, h: 694 },
    A4: { w: Math.round(210 * PX_PER_MM), h: Math.round(297 * PX_PER_MM) },
    B4: { w: Math.round(257 * PX_PER_MM), h: Math.round(364 * PX_PER_MM) },
    square: { w: 500, h: 500 },
  };

  const state = {
    projects: [],
    activeProjId: null,
    activeChapId: null,
    pages: [],
    mode: "conti",
    unit: "px",
    zoom: "fit",
    zoomValue: 1,
    scalePanels: true,
    globalSize: { preset: "A5", w: 400, h: 565 },
    firstPageMode: "single",
    binding: "left",
    showCutNumbers: false,
    activePanel: null,
    lastPageId: null,
    copied: null,
    undo: [],
    redo: [],
    restoring: false,
    memoProjId: null,
    charEdit: null,
    sbi: { src: "", scale: 100, align: "center" },
    cheer: { enabled: false, messages: ["오늘도 한 컷씩!"] },
    autoSaveTimer: null,
    z: 10,
    scrollMemory: { conti: 0, scenario: 0 },
  };

  const $ = (id) => document.getElementById(id);
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  const escapeHtml = (t) => String(t ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const escapeAttr = (t) => escapeHtml(t).replace(/"/g, "&quot;");

  function toast(msg, type = "") {
    const el = $("toast");
    el.textContent = msg;
    el.className = type ? `show ${type}` : "show";
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.className = ""; }, 2200);
  }

  function currentProject() { return state.projects.find((p) => p.id === state.activeProjId); }
  function currentChapter() {
    const p = currentProject();
    return p ? p.chapters.find((c) => c.id === state.activeChapId) : null;
  }

  function effectiveSize() {
    const p = currentProject();
    if (p && p.pageSize) return p.pageSize;
    return state.globalSize;
  }

  function pxToUnit(px) {
    return state.unit === "mm" ? Math.round((px / PX_PER_MM) * 10) / 10 : Math.round(px);
  }
  function unitToPx(v) {
    const n = Number(v) || 0;
    return state.unit === "mm" ? Math.round(n * PX_PER_MM) : Math.round(n);
  }

  function detectPreset(w, h) {
    for (const [name, d] of Object.entries(PRESETS)) {
      if (Math.abs(d.w - w) <= 2 && Math.abs(d.h - h) <= 2) return name;
    }
    return "custom";
  }

  function applySizeVars() {
    const size = effectiveSize();
    document.documentElement.style.setProperty("--page-w", size.w);
    document.documentElement.style.setProperty("--page-h", size.h);
    updateScale();
    syncSizeInputs();
    document.querySelectorAll(".page-size-label").forEach((el) => {
      el.textContent = `${size.w}×${size.h}`;
    });
  }

  function syncSizeInputs() {
    const size = effectiveSize();
    $("pagePresetSelect").value = size.preset || detectPreset(size.w, size.h);
    $("pageWidthInput").value = pxToUnit(size.w);
    $("pageHeightInput").value = pxToUnit(size.h);
    $("pageUnitSelect").value = state.unit;
    $("chkScalePanels").checked = state.scalePanels;
  }

  function updateScale() {
    const size = effectiveSize();
    const ws = $("workspace");
    const main = $("main-content");
    let availableW = (main ? main.clientWidth : window.innerWidth) - 40;
    if (ws && ws.clientWidth > 0) {
      const st = getComputedStyle(ws);
      availableW = ws.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight);
    }
    let scale;
    if (state.zoom === "fit") {
      const mobile = window.innerWidth <= 860;
      scale = mobile ? Math.min(1.15, availableW / size.w) : Math.min(1.15, availableW / (size.w * 2 + 6));
      scale = Math.max(0.28, scale);
      $("zoomVal").textContent = "맞춤";
    } else {
      scale = state.zoomValue;
      $("zoomVal").textContent = Math.round(scale * 100) + "%";
    }
    state.zoomValue = scale;
    document.documentElement.style.setProperty("--page-scale", scale);
  }

  function currentScale() {
    return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--page-scale")) || 1;
  }

  function formatPanelText(t) {
    let s = escapeHtml(t);
    s = s.replace(/#([^#\n]+)#/g, '<span style="font-size:1.15em;font-weight:700;font-style:italic;">$1</span>');
    s = s.replace(/\*([^*\n]+)\*/g, "<strong>$1</strong>");
    s = s.replace(/_([^_\n]+)_/g, "<u>$1</u>");
    s = s.replace(/\/([^/\n]+)\//g, "<em>$1</em>");
    return s.replace(/\n/g, "<br>");
  }

  function parseHex(hex) {
    const h = (hex || "#000000").replace("#", "");
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
  }
  function nameColor(hex) {
    const { r, g, b } = parseHex(hex);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    const f = lum > 0.5 ? 0.45 : 1.7;
    return `rgb(${Math.min(255, Math.round(r * f))},${Math.min(255, Math.round(g * f))},${Math.min(255, Math.round(b * f))})`;
  }
  function highlightBg(hex) {
    const { r, g, b } = parseHex(hex);
    return `rgba(${r},${g},${b},0.22)`;
  }

  function emptyPanel(offset = 0) {
    return {
      id: uid(),
      top: 10 + offset, left: 10 + offset, width: 240, height: 280, zIndex: ++state.z,
      type: "", scene: "", action: "", notes: "", isSaved: false, dynamicItems: [], spread: false,
    };
  }

  function snapshot() {
    if (state.restoring) return;
    persistLiveChapter();
    const snap = JSON.stringify(serializeAll());
    if (state.undo.length && state.undo[state.undo.length - 1] === snap) return;
    state.undo.push(snap);
    if (state.undo.length > 40) state.undo.shift();
    state.redo = [];
  }

  function undo() {
    if (!state.undo.length) return toast("더 이상 취소할 수 없습니다.");
    persistLiveChapter();
    state.redo.push(JSON.stringify(serializeAll()));
    loadAll(JSON.parse(state.undo.pop()), true);
    toast("실행 취소");
  }
  function redo() {
    if (!state.redo.length) return toast("더 이상 되돌릴 수 없습니다.");
    persistLiveChapter();
    state.undo.push(JSON.stringify(serializeAll()));
    loadAll(JSON.parse(state.redo.pop()), true);
    toast("다시 실행");
  }

  function scheduleAutoSave() {
    const badge = $("autosaveBadge");
    badge.textContent = "저장 중...";
    clearTimeout(state.autoSaveTimer);
    state.autoSaveTimer = setTimeout(() => {
      try {
        persistLiveChapter();
        localStorage.setItem(STORAGE_KEY, JSON.stringify(serializeAll()));
        const now = new Date();
        badge.textContent = `자동 저장됨 ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
      } catch {
        badge.textContent = "저장 실패";
      }
    }, 900);
    if ($("dialoguePanel").classList.contains("open")) renderDialogueList();
  }

  function contiDomReadable() {
    return state.mode === "conti" && $("workspace") && $("workspace").style.display !== "none";
  }

  function panelPageIdFromEl(el) {
    return el?.dataset.spreadOwner || el?.closest(".page-wrapper")?.dataset.pageId || "";
  }

  function syncPanelsFromDom() {
    if (!contiDomReadable()) return;
    const apply = (page, el) => {
      if (!el || el.classList.contains("spread-export-clone") || !el.querySelector(".input-type")) return;
      const panel = page.panels.find((p) => p.id === el.dataset.panelId);
      if (!panel) return;
      Object.assign(panel, readPanelDom(el), {
        isSaved: panel.isSaved || el.querySelector(".view-mode").style.display === "flex",
      });
    };
    document.querySelectorAll(".page-wrapper").forEach((wrap) => {
      const page = state.pages.find((p) => p.id === wrap.dataset.pageId);
      if (!page) return;
      wrap.querySelectorAll(".panel").forEach((el) => apply(page, el));
    });
    document.querySelectorAll(".spread-panel-layer .panel").forEach((el) => {
      const page = state.pages.find((p) => p.id === el.dataset.spreadOwner);
      if (page) apply(page, el);
    });
  }

  function commitContiPanel(el) {
    if (!contiDomReadable() || !el || el.classList.contains("spread-export-clone")) return;
    const panel = findPanel(panelPageIdFromEl(el), el.dataset.panelId);
    if (!panel || !el.querySelector(".input-type")) return;
    Object.assign(panel, readPanelDom(el));
    scheduleAutoSave();
  }

  function applyPanelLayers() {
    let z = 10;
    let narr = 20000;
    state.pages.forEach((page) => {
      page.panels.forEach((panel) => {
        panel.zIndex = panel.type === "나레이션" ? narr++ : z++;
      });
    });
    state.z = Math.max(z, narr);
  }

  function narrationLines(panel) {
    const lines = [];
    const push = (text) => String(text || "").split("\n").forEach((line) => lines.push(line));
    push(panel.scene);
    push(panel.action);
    (panel.dynamicItems || []).forEach((item) => push(item.text));
    push(panel.notes);
    const filled = lines.filter((line) => line.trim());
    return filled.length ? filled : ["나레이션"];
  }

  function fitNarrationSize(panel) {
    const lines = narrationLines(panel);
    const ctx = fitNarrationSize.ctx || (fitNarrationSize.ctx = document.createElement("canvas").getContext("2d"));
    ctx.font = '700 13px "Noto Sans KR", sans-serif';
    const textW = Math.max(...lines.map((line) => ctx.measureText(line).width));
    const size = effectiveSize();
    panel.width = clamp(Math.ceil(textW + 32), 72, Math.max(72, size.w - 16));
    panel.height = clamp(lines.length * 22 + 20, 36, Math.max(36, size.h - 16));
  }

  function rememberScroll() {
    if (state.mode === "conti") state.scrollMemory.conti = $("main-content")?.scrollTop || 0;
    else state.scrollMemory.scenario = $("sceBody")?.scrollTop || 0;
  }

  function recallScroll() {
    const apply = () => {
      const main = $("main-content");
      if (!main) return;
      if (state.mode === "conti") main.scrollTop = state.scrollMemory.conti || 0;
      else {
        main.scrollTop = 0;
        const body = $("sceBody");
        if (body) body.scrollTop = state.scrollMemory.scenario || 0;
      }
    };
    apply();
    requestAnimationFrame(apply);
  }

  async function copyPlainText(text) {
    const value = String(text ?? "");
    if (!value.trim()) return;
    try {
      await navigator.clipboard.writeText(value);
      toast("복사했습니다.");
    } catch {
      toast("복사에 실패했습니다.", "error");
    }
  }

  function bindCopyables(root) {
    root.querySelectorAll("[data-copy]").forEach((node) => {
      node.onclick = (e) => {
        e.stopPropagation();
        copyPlainText(node.dataset.copy);
      };
    });
  }

  function copySelectedCut(pageId, panelId) {
    const pid = pageId || state.activePanel?.pageId;
    const id = panelId || state.activePanel?.panelId;
    const panel = findPanel(pid, id);
    if (!panel) return toast("복사할 컷을 선택하세요.", "error");
    state.copied = { data: clonePanel(panel), cut: false };
    state.activePanel = { pageId: pid, panelId: id };
    state.lastPageId = pid;
    toast("컷을 복사했습니다.");
  }

  function pasteCut(pageId) {
    if (!state.copied?.data) return toast("붙여넣을 컷이 없습니다.", "error");
    snapshot();
    const page = state.pages.find((p) => p.id === (pageId || state.lastPageId)) || state.pages[state.pages.length - 1];
    if (!page) return;
    const np = clonePanel(state.copied.data);
    np.id = uid();
    np.left = (Number(np.left) || 10) + 16;
    np.top = (Number(np.top) || 10) + 16;
    if (np.type === "나레이션") fitNarrationSize(np);
    let insertAt = page.panels.length;
    if (state.activePanel?.pageId === page.id) {
      const i = page.panels.findIndex((p) => p.id === state.activePanel.panelId);
      if (i >= 0) insertAt = i + 1;
    }
    page.panels.splice(insertAt, 0, np);
    if (state.copied.cut && state.copied.from) {
      const src = state.pages.find((p) => p.id === state.copied.from.pageId);
      if (src) src.panels = src.panels.filter((p) => p.id !== state.copied.from.panelId);
      state.copied = null;
    }
    state.activePanel = { pageId: page.id, panelId: np.id };
    state.lastPageId = page.id;
    refreshEditorView(true);
    scheduleAutoSave();
    toast("컷을 붙여넣었습니다.");
  }

  function persistLiveChapter({ sync = true } = {}) {
    const ch = currentChapter();
    if (!ch) return;
    if (sync) {
      if (state.mode === "scenario") readScenarioDom();
      else syncPanelsFromDom();
    }
    applyPanelLayers();
    ch.pages = state.pages.map((page) => ({ id: page.id, panels: page.panels.map(clonePanel) }));
    ch.binding = $("bindingSelect").value;
    ch.firstPageMode = $("firstPageSelect").value;
  }

  function clonePanel(p) {
    return JSON.parse(JSON.stringify(p));
  }

  function serializeAll() {
    persistLiveChapter();
    return {
      version: 2,
      activeProjId: state.activeProjId,
      activeChapId: state.activeChapId,
      themeColor: localStorage.getItem(THEME_KEY),
      unit: state.unit,
      scalePanels: state.scalePanels,
      globalSize: state.globalSize,
      showCutNumbers: state.showCutNumbers,
      cheerState: state.cheer,
      projects: state.projects.map((p) => ({
        id: p.id, name: p.name, pageSize: p.pageSize, binding: p.binding,
        characters: p.characters, memo: p.memo, collapsed: p.collapsed,
        chapters: p.chapters.map((c) => ({
          id: c.id, name: c.name, binding: c.binding, firstPageMode: c.firstPageMode, pages: c.pages,
        })),
      })),
    };
  }

  function normalizeImportedSize(raw, fallback) {
    if (!raw) return null;
    if (raw === "A5") return { preset: "A5", ...PRESETS.A5 };
    if (raw === "B5") return { preset: "B5", ...PRESETS.B5 };
    if (typeof raw === "object" && raw.w && raw.h) {
      return { preset: raw.preset || detectPreset(raw.w, raw.h), w: raw.w, h: raw.h };
    }
    return fallback || null;
  }

  function loadAll(data, silent) {
    state.restoring = true;
    try {
      if (data.themeColor) applyTheme(data.themeColor);
      if (data.cheerState) state.cheer = { enabled: false, messages: [], ...data.cheerState };
      if (data.unit) state.unit = data.unit;
      if (typeof data.scalePanels === "boolean") state.scalePanels = data.scalePanels;
      if (data.globalSize) state.globalSize = normalizeImportedSize(data.globalSize, PRESETS.A5) || { preset: "A5", ...PRESETS.A5 };
      else if (data.pageSize === "B5") state.globalSize = { preset: "B5", ...PRESETS.B5 };
      state.showCutNumbers = !!data.showCutNumbers;
      $("chkCutNumbers").checked = state.showCutNumbers;
      state.projects = (data.projects || []).map((p) => ({
        id: p.id, name: p.name,
        pageSize: normalizeImportedSize(p.pageSize),
        binding: p.binding || null,
        characters: p.characters || [],
        memo: p.memo || "",
        collapsed: !!p.collapsed,
        chapters: (p.chapters || []).map((c) => ({
          id: c.id, name: c.name,
          binding: c.binding || "left",
          firstPageMode: c.firstPageMode || "single",
          pages: (c.pages || []).map((pg) => ({
            id: pg.id || uid(),
            panels: (pg.panels || []).map((pd) => ({
              id: pd.id || uid(),
              top: parseFloat(pd.top) || 10,
              left: parseFloat(pd.left) || 10,
              width: parseFloat(pd.width) || 240,
              height: parseFloat(pd.height) || 280,
              zIndex: parseFloat(pd.zIndex) || 10,
              type: pd.type || "",
              scene: pd.scene || "",
              action: pd.action || "",
              notes: pd.notes || "",
              isSaved: !!pd.isSaved,
              dynamicItems: pd.dynamicItems || [],
              spread: !!pd.spread,
            })),
          })),
        })),
      }));
      const proj = state.projects.find((p) => p.id === data.activeProjId) || state.projects[0];
      const chap = proj && (proj.chapters.find((c) => c.id === data.activeChapId) || proj.chapters[0]);
      if (proj && chap) switchContext(proj.id, chap.id, true);
      else addProject("새 프로젝트");
      if (!silent) toast("데이터를 불러왔습니다.", "success");
    } finally {
      state.restoring = false;
    }
  }

  function addProject(name = "새 프로젝트") {
    if (state.projects.length) snapshot();
    persistLiveChapter();
    const proj = { id: uid(), name, pageSize: null, binding: null, characters: [], memo: "", collapsed: false, chapters: [] };
    state.projects.push(proj);
    addChapter(proj.id, "1화", true);
  }

  function addChapter(projId, name, skipSnap) {
    const proj = state.projects.find((p) => p.id === projId);
    if (!proj) return;
    if (!skipSnap && proj.chapters.length) snapshot();
    persistLiveChapter();
    const chap = {
      id: uid(),
      name: name || `${proj.chapters.length + 1}화`,
      binding: "left",
      firstPageMode: "single",
      pages: [1, 2, 3].map(() => ({ id: uid(), panels: [] })),
    };
    proj.chapters.push(chap);
    switchContext(proj.id, chap.id, true);
  }

  function switchContext(projId, chapId, silent) {
    if (!silent) persistLiveChapter();
    const proj = state.projects.find((p) => p.id === projId);
    const chap = proj && proj.chapters.find((c) => c.id === chapId);
    if (!proj || !chap) return;
    state.activeProjId = proj.id;
    state.activeChapId = chap.id;
    state.pages = (chap.pages && chap.pages.length ? chap.pages : [{ id: uid(), panels: [] }]).map((pg) => ({
      id: pg.id || uid(),
      panels: (pg.panels || []).map(clonePanel),
    }));
    $("bindingSelect").value = proj.binding || chap.binding || "left";
    $("firstPageSelect").value = chap.firstPageMode || "single";
    $("current-chapter-title").textContent = `— ${proj.name} / ${chap.name}`;
    applySizeVars();
    renderSidebar();
    renderPages();
    if (state.mode === "scenario") renderScenario();
    scheduleAutoSave();
  }

  function renderSidebar() {
    const tree = $("sidebar-scroll");
    tree.innerHTML = "";
    state.projects.forEach((proj) => {
      const box = document.createElement("div");
      box.className = "project-folder" + (proj.collapsed ? " collapsed" : "");
      const size = proj.pageSize;
      const badge = size ? `${size.w}×${size.h}` : "";
      box.innerHTML = `
        <div class="project-header">
          <span class="proj-name-text">${proj.collapsed ? "▸" : "▾"} ${escapeHtml(proj.name)}</span>
          <div class="proj-options-wrap">
            ${badge ? `<span class="proj-custom-badge">${badge}</span>` : ""}
            <button class="ctrl-btn-mini" data-add-chap="${proj.id}">＋</button>
            <button class="ctrl-btn-mini" data-proj-menu="${proj.id}">⋮</button>
            <div class="proj-dropdown" id="proj-menu-${proj.id}">
              <button data-rename-proj="${proj.id}">이름 수정</button>
              <button data-memo-proj="${proj.id}">메모</button>
              <div class="proj-size-row">
                <span>쪽 크기</span>
                <select data-proj-preset="${proj.id}">
                  <option value="global" ${!proj.pageSize ? "selected" : ""}>전역 기본값</option>
                  ${Object.keys(PRESETS).map((k) => `<option value="${k}" ${proj.pageSize && proj.pageSize.preset === k ? "selected" : ""}>${k === "square" ? "정사각" : k}</option>`).join("")}
                  <option value="custom" ${proj.pageSize && proj.pageSize.preset === "custom" ? "selected" : ""}>사용자 지정</option>
                </select>
                <div style="display:flex;gap:4px;">
                  <input type="number" data-proj-w="${proj.id}" value="${proj.pageSize ? proj.pageSize.w : ""}" placeholder="가로 px" ${proj.pageSize ? "" : "disabled"}>
                  <input type="number" data-proj-h="${proj.id}" value="${proj.pageSize ? proj.pageSize.h : ""}" placeholder="세로 px" ${proj.pageSize ? "" : "disabled"}>
                </div>
              </div>
              <div class="proj-bind-row">
                <span>철 방향</span>
                <select data-proj-bind="${proj.id}">
                  <option value="global" ${!proj.binding ? "selected" : ""}>전역 기본값</option>
                  <option value="left" ${proj.binding === "left" ? "selected" : ""}>좌철</option>
                  <option value="right" ${proj.binding === "right" ? "selected" : ""}>우철</option>
                </select>
              </div>
              <button data-del-proj="${proj.id}">삭제</button>
            </div>
          </div>
        </div>
        <div class="proj-body"></div>`;
      const body = box.querySelector(".proj-body");
      const list = document.createElement("div");
      list.className = "chapter-list";
      proj.chapters.forEach((chap) => {
        const item = document.createElement("div");
        item.className = "chapter-item" + (proj.id === state.activeProjId && chap.id === state.activeChapId ? " active" : "");
        item.innerHTML = `<span class="chap-name-text">${escapeHtml(chap.name)}</span>
          <div class="proj-options-wrap">
            <button class="ctrl-btn-mini" data-chap-menu="${proj.id}:${chap.id}">⋮</button>
            <div class="proj-dropdown" id="chap-menu-${proj.id}-${chap.id}">
              <button data-rename-chap="${proj.id}:${chap.id}">이름 수정</button>
              <button data-del-chap="${proj.id}:${chap.id}">삭제</button>
            </div>
          </div>`;
        item.querySelector(".chap-name-text").onclick = () => switchContext(proj.id, chap.id);
        list.appendChild(item);
      });
      body.appendChild(list);
      const chars = proj.characters || [];
      const charBox = document.createElement("div");
      charBox.className = "char-section";
      charBox.innerHTML = `<div class="char-section-header">인물 (${chars.length})</div><div class="char-section-body ${proj._charOpen ? "open" : ""}"></div>`;
      const charBody = charBox.querySelector(".char-section-body");
      chars.forEach((ch) => {
        const row = document.createElement("div");
        row.className = "char-row";
        row.innerHTML = `<div class="char-color-dot" style="background:${ch.color}"></div><span class="char-name">${escapeHtml(ch.name)}</span>
          <button class="char-edit-btn" data-edit-char="${proj.id}:${ch.id}">수정</button>
          <button class="char-del-btn" data-del-char="${proj.id}:${ch.id}">✕</button>`;
        charBody.appendChild(row);
      });
      const addBtn = document.createElement("button");
      addBtn.className = "add-char-btn";
      addBtn.textContent = "＋ 인물 추가";
      addBtn.onclick = () => openCharModal(proj.id);
      charBody.appendChild(addBtn);
      charBox.querySelector(".char-section-header").onclick = () => {
        proj._charOpen = !proj._charOpen;
        charBody.classList.toggle("open", proj._charOpen);
      };
      body.appendChild(charBox);
      box.querySelector(".proj-name-text").onclick = () => {
        proj.collapsed = !proj.collapsed;
        renderSidebar();
        scheduleAutoSave();
      };
      tree.appendChild(box);
    });
  }

  function getSpreadPairs() {
    const pages = state.pages;
    const first = $("firstPageSelect").value;
    let idx = 0;
    const spreads = [];
    if (first === "single" && pages.length) { spreads.push([pages[0]]); idx = 1; }
    while (idx < pages.length) {
      if (idx + 1 < pages.length) { spreads.push([pages[idx], pages[idx + 1]]); idx += 2; }
      else { spreads.push([pages[idx]]); idx++; }
    }
    return spreads;
  }

  function findSpreadPair(pageId) {
    return getSpreadPairs().find((pair) => pair.length === 2 && pair.some((p) => p.id === pageId)) || null;
  }

  function visualSpreadPages(pair) {
    const binding = currentProject()?.binding || $("bindingSelect").value;
    return binding === "right" ? [pair[1], pair[0]] : pair;
  }

  function spreadOffsetX(pageId) {
    const pair = findSpreadPair(pageId);
    if (!pair) return 0;
    const visual = visualSpreadPages(pair);
    return visual[0].id === pageId ? 0 : effectiveSize().w + 6;
  }

  function renderPages(skipSync) {
    const main = $("main-content");
    const keepScroll = state.mode === "conti" ? main?.scrollTop : null;
    if (!skipSync) syncPanelsFromDom();
    applyPanelLayers();
    const ws = $("workspace");
    const binding = currentProject()?.binding || $("bindingSelect").value;
    ws.innerHTML = "";
    ws.dataset.binding = binding;
    const pages = state.pages;
    getSpreadPairs().forEach((pair) => {
      const spread = document.createElement("div");
      spread.className = "spread";
      const ordered = pair.length === 2 ? visualSpreadPages(pair) : pair;
      ordered.forEach((page) => spread.appendChild(renderPage(page)));
      if (pairUsesSpreadLayer(pair)) mountSpreadPanels(spread, pair);
      ws.appendChild(spread);
    });
    $("pageCountInput").value = pages.length;
    updateCutNumbers();
    applySizeVars();
    if (keepScroll != null && main) main.scrollTop = keepScroll;
  }

  function pairUsesSpreadLayer(pair) {
    return pair.length === 2 && window.innerWidth > 860 && pair.some((page) => page.panels.some((panel) => panel.spread));
  }

  function clipPanelToPage(el, pageOffset) {
    const size = effectiveSize();
    const left = parseFloat(el.style.left) || 0;
    const top = parseFloat(el.style.top) || 0;
    const w = parseFloat(el.style.width) || el.offsetWidth;
    const h = parseFloat(el.style.height) || el.offsetHeight;
    const insetTop = Math.max(0, -top);
    const insetLeft = Math.max(0, pageOffset - left);
    const insetRight = Math.max(0, left + w - (pageOffset + size.w));
    const insetBottom = Math.max(0, top + h - size.h);
    el.style.clipPath = (insetTop || insetLeft || insetRight || insetBottom)
      ? `inset(${insetTop}px ${insetRight}px ${insetBottom}px ${insetLeft}px)`
      : "";
  }

  function mountSpreadPanels(spread, pair) {
    const layer = document.createElement("div");
    layer.className = "spread-panel-layer";
    const size = effectiveSize();
    visualSpreadPages(pair).forEach((page, visualIdx) => {
      const pageOffset = visualIdx === 0 ? 0 : size.w + 6;
      page.panels.forEach((panel) => {
        const existing = spread.querySelector(`.panel[data-panel-id="${panel.id}"]`);
        if (existing) existing.remove();
        const el = renderPanel(page, panel);
        const offset = panel.spread ? spreadOffsetX(page.id) : pageOffset;
        el.dataset.spreadOwner = page.id;
        el.dataset.spreadOffsetX = String(offset);
        el.style.left = panel.left + offset + "px";
        if (!panel.spread) {
          el.dataset.pageClip = "1";
          clipPanelToPage(el, offset);
        }
        layer.appendChild(el);
      });
    });
    if (layer.childNodes.length) {
      spread.appendChild(layer);
      spread.appendChild(spreadGuideLayer());
    }
  }

  function spreadGuideLayer() {
    const guide = document.createElement("div");
    guide.className = "spread-guide-layer";
    guide.innerHTML = `
      <div class="spread-guide-page left"></div>
      <div class="spread-guide-page right"></div>`;
    return guide;
  }

  function pageNumber(page) {
    return state.pages.findIndex((p) => p.id === page.id) + 1;
  }

  function renderPage(page) {
    const wrap = document.createElement("div");
    wrap.className = "page-wrapper";
    wrap.dataset.pageId = page.id;
    wrap.innerHTML = `
      <div class="page">
        <div class="page-scaler">
          <div class="page-size-label"></div>
          <div class="panel-container"></div>
        </div>
        <div class="page-resize-handle" title="드래그하여 쪽 크기 조절"></div>
      </div>
      <div class="page-footer">
        <div>
          <button class="add-panel-btn" type="button">＋ 컷 추가</button>
          <button class="insert-page-btn" type="button">↓ 쪽 삽입</button>
          <button class="paste-panel-btn" type="button">붙여넣기</button>
        </div>
        <div class="page-controls">
          <span class="page-num"><strong>${pageNumber(page)}</strong> 쪽</span>
          <button class="ctrl-btn" data-move="-1" type="button">◀</button>
          <button class="ctrl-btn" data-move="1" type="button">▶</button>
          <button class="ctrl-btn del-page-btn" type="button">삭제</button>
        </div>
      </div>`;
    const container = wrap.querySelector(".panel-container");
    page.panels.forEach((panel) => {
      const pair = findSpreadPair(page.id);
      if (pair && pairUsesSpreadLayer(pair)) return;
      container.appendChild(renderPanel(page, panel));
    });
    wrap.addEventListener("mousedown", () => { state.lastPageId = page.id; }, true);
    wrap.querySelector(".add-panel-btn").onclick = () => addPanel(page.id);
    wrap.querySelector(".paste-panel-btn").onclick = () => pasteCut(page.id);
    wrap.querySelector(".insert-page-btn").onclick = () => insertAfter(page.id);
    wrap.querySelector("[data-move='-1']").onclick = () => movePage(page.id, -1);
    wrap.querySelector("[data-move='1']").onclick = () => movePage(page.id, 1);
    wrap.querySelector(".del-page-btn").onclick = () => deletePage(page.id);
    bindPageResize(wrap.querySelector(".page-resize-handle"));
    return wrap;
  }

  function renderPanel(page, panel) {
    const el = document.createElement("div");
    el.className = "panel";
    el.dataset.panelId = panel.id;
    el.style.top = panel.top + "px";
    el.style.left = panel.left + "px";
    el.style.width = panel.width + "px";
    el.style.height = panel.height + "px";
    el.style.zIndex = panel.zIndex || 10;
    el.innerHTML = `
      <div class="cut-badge"></div>
      <div class="panel-actions">
        <button class="action-btn spread-btn" type="button">펼침</button>
        <button class="action-btn copy-btn" type="button">복사</button>
        <button class="action-btn edit-btn" type="button">편집</button>
        <button class="action-btn save-btn" type="button">저장</button>
        <button class="action-btn delete-btn" type="button">삭제</button>
      </div>
      <div class="panel-body">
        <div class="edit-mode">
          <div class="form-group"><label>컷 종류</label>
            <select class="input-type">
              <option value="">일반 컷</option>
              <option value="열린 컷">열린 컷</option>
              <option value="회상 컷">회상 컷</option>
              <option value="강조 컷">강조 컷</option>
              <option value="나레이션">나레이션</option>
            </select>
          </div>
          <label class="spread-cut-check"><input type="checkbox" class="input-spread"> 펼침 컷 (두 쪽에 걸쳐 표시)</label>
          <div class="form-group"><label>장면 (배경/상황)</label><textarea class="input-scene"></textarea></div>
          <div class="form-group"><label>인물의 행동</label><textarea class="input-action"></textarea></div>
          <div class="btn-group-dyn">
            <button type="button" class="btn-dyn" data-add="dialogue">＋ 대사</button>
            <button type="button" class="btn-dyn" data-add="sfx">＋ 효과음</button>
          </div>
          <div class="dynamic-list"></div>
          <div class="form-group"><label>특이사항</label><input type="text" class="input-notes"></div>
        </div>
        <div class="view-mode"></div>
      </div>`;
    el.querySelector(".input-type").value = panel.type || "";
    el.querySelector(".input-scene").value = panel.scene || "";
    el.querySelector(".input-action").value = panel.action || "";
    el.querySelector(".input-notes").value = panel.notes || "";
    const spreadCheck = el.querySelector(".input-spread");
    spreadCheck.checked = !!panel.spread;
    spreadCheck.disabled = !findSpreadPair(page.id);
    if (panel.spread) el.classList.add("panel-spread");
    const list = el.querySelector(".dynamic-list");
    (panel.dynamicItems || []).forEach((item) => list.appendChild(renderDynItem(item)));
    applyCutType(el, panel.type);
    if (panel.isSaved) showPanelView(el, page, panel);
    else {
      el.querySelector(".edit-btn").style.display = "none";
      el.querySelector(".view-mode").style.display = "none";
      el.querySelector(".edit-mode").style.display = "flex";
    }
    el.querySelector(".spread-btn").onclick = (e) => {
      e.stopPropagation();
      snapshot();
      if (!findSpreadPair(page.id)) return toast("펼침 컷은 마주 보는 두 쪽이 있을 때 사용할 수 있습니다.", "error");
      panel.spread = !panel.spread;
      const spreadBox = el.querySelector(".input-spread");
      if (spreadBox) spreadBox.checked = panel.spread;
      if (panel.spread) fitSpreadPanel(panel, page.id);
      refreshEditorView(true);
      scheduleAutoSave();
    };
    el.querySelector(".spread-btn").classList.toggle("on", !!panel.spread);
    el.querySelector(".copy-btn").onclick = (e) => { e.stopPropagation(); copySelectedCut(page.id, panel.id); };
    el.querySelector(".save-btn").onclick = (e) => { e.stopPropagation(); savePanelFromDom(page.id, panel.id, el); };
    el.querySelector(".edit-btn").onclick = (e) => { e.stopPropagation(); editPanelDom(el); };
    el.querySelector(".delete-btn").onclick = (e) => { e.stopPropagation(); removePanel(page.id, panel.id); };
    el.querySelector("[data-add='dialogue']").onclick = () => {
      list.appendChild(renderDynItem({ type: "dialogue", text: "", color: "#eff6ff" }));
      commitContiPanel(el);
    };
    el.querySelector("[data-add='sfx']").onclick = () => {
      list.appendChild(renderDynItem({ type: "sfx", text: "", color: "#fff1f2" }));
      commitContiPanel(el);
    };
    el.querySelector(".input-type").onchange = (e) => {
      applyCutType(el, e.target.value);
      commitContiPanel(el);
      if (e.target.value === "나레이션") {
        fitNarrationSize(panel);
        el.style.width = panel.width + "px";
        el.style.height = panel.height + "px";
      }
      applyPanelLayers();
      document.querySelectorAll(".panel[data-panel-id]").forEach((node) => {
        const owner = findPanel(panelPageIdFromEl(node), node.dataset.panelId);
        if (owner) node.style.zIndex = owner.zIndex;
      });
    };
    el.addEventListener("input", () => commitContiPanel(el));
    el.addEventListener("change", () => commitContiPanel(el));
    el.addEventListener("mousedown", (e) => startPanelDrag(e, el, page, panel));
    const ro = new ResizeObserver(() => {
      if (!el.offsetParent) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!w || !h) return;
      panel.width = w;
      panel.height = h;
      if (el.dataset.pageClip) clipPanelToPage(el, parseFloat(el.dataset.spreadOffsetX) || 0);
    });
    ro.observe(el);
    return el;
  }

  function renderDynItem(item) {
    const box = document.createElement("div");
    box.className = "dynamic-item";
    box.dataset.type = item.type;
    const checks = item.type === "dialogue" ? `
      <div class="dynitem-checks">
        <label><input type="checkbox" class="is-narration" ${item.isNarration ? "checked" : ""}> 나레이션</label>
        <label><input type="checkbox" class="is-thought" ${item.isThought ? "checked" : ""}> 생각</label>
      </div>` : "";
    const chars = currentProject()?.characters || [];
    const charSel = item.type === "dialogue" && chars.length ? `
      <select class="char-select">
        <option value="">인물</option>
        ${chars.map((c) => `<option value="${c.id}" ${item.charId === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}
      </select>` : "";
    box.innerHTML = `
      <div class="dynitem-bar">
        <label>${item.type === "dialogue" ? "대사" : "효과음"}</label>
        ${checks}
        <div class="dynitem-controls">
          ${charSel}
          <input type="color" class="color-picker" value="${item.color || (item.type === "dialogue" ? "#eff6ff" : "#fff1f2")}">
          <button class="dynitem-del" type="button">✕</button>
        </div>
      </div>
      <textarea placeholder="${item.type === "dialogue" ? "대사 입력" : "효과음 입력"}">${escapeHtml(item.text || "")}</textarea>`;
    box.querySelector(".dynitem-del").onclick = () => {
      const panelEl = box.closest(".panel");
      box.remove();
      if (panelEl) commitContiPanel(panelEl);
    };
    const sel = box.querySelector(".char-select");
    if (sel) sel.onchange = () => {
      const ch = chars.find((c) => c.id === sel.value);
      if (ch) box.querySelector(".color-picker").value = ch.color;
    };
    return box;
  }

  function readPanelDom(el) {
    const items = [...el.querySelectorAll(".dynamic-item")].map((item) => ({
      type: item.dataset.type,
      text: item.querySelector("textarea").value,
      color: item.querySelector(".color-picker").value,
      isNarration: !!item.querySelector(".is-narration")?.checked,
      isThought: !!item.querySelector(".is-thought")?.checked,
      charId: item.querySelector(".char-select")?.value || "",
    }));
    const box = {
      type: el.querySelector(".input-type").value,
      scene: el.querySelector(".input-scene").value,
      action: el.querySelector(".input-action").value,
      notes: el.querySelector(".input-notes").value,
      dynamicItems: items,
      spread: !!el.querySelector(".input-spread")?.checked,
      top: parseFloat(el.style.top) || 0,
      left: (parseFloat(el.style.left) || 0) - (parseFloat(el.dataset.spreadOffsetX) || 0),
    };
    if (el.offsetWidth) box.width = el.offsetWidth;
    if (el.offsetHeight) box.height = el.offsetHeight;
    return box;
  }

  function findPanel(pageId, panelId) {
    const page = state.pages.find((p) => p.id === pageId);
    return page ? page.panels.find((p) => p.id === panelId) : null;
  }

  function savePanelFromDom(pageId, panelId, el) {
    snapshot();
    const panel = findPanel(pageId, panelId);
    if (!panel) return;
    Object.assign(panel, readPanelDom(el), { isSaved: true });
    if (panel.spread && !findSpreadPair(pageId)) {
      panel.spread = false;
      toast("펼침 컷은 마주 보는 두 쪽이 있을 때 사용할 수 있습니다.", "error");
    }
    if (panel.spread) fitSpreadPanel(panel, pageId);
    if (panel.type === "나레이션") fitNarrationSize(panel);
    persistLiveChapter({ sync: false });
    refreshEditorView(true);
    scheduleAutoSave();
  }

  function fitSpreadPanel(panel, pageId) {
    const size = effectiveSize();
    const offset = spreadOffsetX(pageId);
    const span = size.w * 2 + 6;
    if (panel.width < size.w * 0.7) panel.width = size.w + 80;
    if (panel.width > span - 16) panel.width = span - 16;
    const spreadLeft = clamp(panel.left + offset, 8, span - panel.width - 8);
    panel.left = spreadLeft - offset;
    panel.top = clamp(panel.top, 8, size.h - Math.min(panel.height, size.h - 16));
  }

  function showPanelView(el, page, panel) {
    const chars = currentProject()?.characters || [];
    let html = "";
    if (panel.scene) html += `<div class="view-item view-scene" data-copy="${escapeAttr(panel.scene)}">${formatPanelText(panel.scene)}</div>`;
    if (panel.action) html += `<div class="view-item view-action" data-copy="${escapeAttr(panel.action)}">${formatPanelText(panel.action)}</div>`;
    const dyn = (panel.dynamicItems || []).filter((d) => (d.text || "").trim()).map((d) => {
      if (d.type === "dialogue") {
        const ch = chars.find((c) => c.id === d.charId);
        const name = ch ? `<span class="view-char-name" style="color:${nameColor(ch.color)}">${escapeHtml(ch.name)}</span>` : "";
        let body = formatPanelText(d.text);
        if (d.isThought) body = "（" + body + "）";
        else if (!d.isNarration) body = "“" + body + "”";
        return `<div class="view-item view-dialogue" data-copy="${escapeAttr(d.text)}" style="border-left-color:${d.color};${d.isNarration || d.isThought ? "font-style:italic;" : ""}">${name}<span style="background:${highlightBg(d.color)}">${body}</span></div>`;
      }
      return `<div class="view-item view-sfx" data-copy="${escapeAttr(d.text)}" style="border-left-color:${d.color}">${formatPanelText(d.text)}</div>`;
    }).join("");
    if (dyn) html += (html ? `<div class="view-divider"></div>` : "") + dyn;
    if (panel.notes) html += `<div class="view-item view-notes" data-copy="${escapeAttr(panel.notes)}">* ${formatPanelText(panel.notes)}</div>`;
    if (!html) html = `<div class="view-item view-empty">내용 없음</div>`;
    el.querySelector(".view-mode").innerHTML = html;
    el.querySelector(".view-mode").style.display = "flex";
    el.querySelector(".edit-mode").style.display = "none";
    el.querySelector(".save-btn").style.display = "none";
    el.querySelector(".edit-btn").style.display = "inline-block";
    bindCopyables(el.querySelector(".view-mode"));
  }

  function fillPanelForm(el, panel) {
    el.querySelector(".input-type").value = panel.type || "";
    el.querySelector(".input-scene").value = panel.scene || "";
    el.querySelector(".input-action").value = panel.action || "";
    el.querySelector(".input-notes").value = panel.notes || "";
    const spreadCheck = el.querySelector(".input-spread");
    if (spreadCheck) spreadCheck.checked = !!panel.spread;
    const list = el.querySelector(".dynamic-list");
    list.innerHTML = "";
    (panel.dynamicItems || []).forEach((item) => list.appendChild(renderDynItem(item)));
    applyCutType(el, panel.type);
  }

  function editPanelDom(el) {
    const panel = findPanel(panelPageIdFromEl(el), el.dataset.panelId);
    if (panel) fillPanelForm(el, panel);
    el.querySelector(".edit-mode").style.display = "flex";
    el.querySelector(".view-mode").style.display = "none";
    el.querySelector(".edit-btn").style.display = "none";
    el.querySelector(".save-btn").style.display = "inline-block";
  }

  function applyCutType(el, val) {
    const badge = el.querySelector(".cut-badge");
    el.classList.remove("type-open", "type-flashback", "type-emphasis", "type-narration");
    if (!val) { badge.style.display = "none"; return; }
    badge.textContent = val;
    badge.style.display = "block";
    if (val === "열린 컷") el.classList.add("type-open");
    if (val === "회상 컷") el.classList.add("type-flashback");
    if (val === "강조 컷") el.classList.add("type-emphasis");
    if (val === "나레이션") el.classList.add("type-narration");
  }

  function refreshEditorView(skipSync) {
    if (state.mode === "scenario") {
      readScenarioDom();
      renderScenario();
    } else renderPages(skipSync);
  }

  function addPanel(pageId) {
    snapshot();
    const page = state.pages.find((p) => p.id === pageId);
    if (!page) return;
    const offset = (page.panels.length * 18) % 80;
    page.panels.push(emptyPanel(offset));
    refreshEditorView();
    scheduleAutoSave();
  }

  function removePanel(pageId, panelId) {
    snapshot();
    const page = state.pages.find((p) => p.id === pageId);
    if (!page) return;
    page.panels = page.panels.filter((p) => p.id !== panelId);
    if (state.activePanel?.panelId === panelId) state.activePanel = null;
    refreshEditorView();
    scheduleAutoSave();
  }

  function startPanelDrag(e, el, page, panel) {
    const tag = e.target.tagName.toLowerCase();
    if (["button", "input", "select", "textarea"].includes(tag) || e.target.closest("[data-copy]")) return;
    const rect = el.getBoundingClientRect();
    if (e.clientX > rect.right - 18 && e.clientY > rect.bottom - 18) return;
    document.querySelectorAll(".panel-selected").forEach((n) => n.classList.remove("panel-selected"));
    el.classList.add("panel-selected");
    state.activePanel = { pageId: page.id, panelId: panel.id };
    state.lastPageId = page.id;
    const scale = currentScale();
    const spreadPair = findSpreadPair(page.id);
    if (spreadPair) {
      spreadPair.forEach((p) => {
        const wrap = document.querySelector(`.page-wrapper[data-page-id="${p.id}"]`);
        wrap?.classList.add("spread-drag-open");
        wrap?.querySelector(".page-scaler")?.classList.add("allow-overflow");
        wrap?.querySelector(".panel-container")?.classList.add("allow-overflow");
      });
    }
    let x = e.clientX, y = e.clientY;
    const move = (ev) => {
      const dx = (ev.clientX - x) / scale;
      const dy = (ev.clientY - y) / scale;
      x = ev.clientX; y = ev.clientY;
      panel.left += dx; panel.top += dy;
      const offset = parseFloat(el.dataset.spreadOffsetX) || 0;
      el.style.left = panel.left + offset + "px";
      el.style.top = panel.top + "px";
    };
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      document.querySelectorAll(".spread-drag-open, .allow-overflow").forEach((n) => n.classList.remove("spread-drag-open", "allow-overflow"));
      if (panel.spread && spreadPair) fitSpreadPanel(panel, page.id);
      else if (spreadPair) transferPanelAcrossSpread(page, panel, el);
      else scheduleAutoSave();
      if (panel.spread || spreadPair) refreshEditorView(true);
      scheduleAutoSave();
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  }

  function transferPanelAcrossSpread(page, panel, el) {
    const pair = findSpreadPair(page.id);
    if (!pair) return;
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const target = pair.find((p) => {
      const box = document.querySelector(`.page-wrapper[data-page-id="${p.id}"] .page`)?.getBoundingClientRect();
      return box && cx >= box.left && cx <= box.right && cy >= box.top && cy <= box.bottom;
    });
    if (!target || target.id === page.id) return;
    const fromBox = document.querySelector(`.page-wrapper[data-page-id="${page.id}"] .page`).getBoundingClientRect();
    const toBox = document.querySelector(`.page-wrapper[data-page-id="${target.id}"] .page`).getBoundingClientRect();
    const scale = currentScale();
    const src = state.pages.find((p) => p.id === page.id);
    src.panels = src.panels.filter((p) => p.id !== panel.id);
    panel.left += (fromBox.left - toBox.left) / scale;
    panel.top += (fromBox.top - toBox.top) / scale;
    target.panels.push(panel);
    state.activePanel = { pageId: target.id, panelId: panel.id };
    state.lastPageId = target.id;
  }

  function addPages(count) {
    snapshot();
    for (let i = 0; i < count; i++) state.pages.push({ id: uid(), panels: [] });
    refreshEditorView();
    scheduleAutoSave();
  }
  function insertAfter(pageId) {
    snapshot();
    const i = state.pages.findIndex((p) => p.id === pageId);
    state.pages.splice(i + 1, 0, { id: uid(), panels: [] });
    renderPages();
    scheduleAutoSave();
  }
  function setPageCount(val) {
    const target = clamp(parseInt(val, 10) || 1, 1, 200);
    const current = state.pages.length;
    if (target === current) return;
    if (target > current) {
      snapshot();
      while (state.pages.length < target) state.pages.push({ id: uid(), panels: [] });
    } else if (confirm(`마지막 ${current - target}쪽을 삭제할까요?`)) {
      snapshot();
      state.pages.splice(target);
    } else {
      $("pageCountInput").value = current;
      return;
    }
    renderPages();
    scheduleAutoSave();
  }
  function movePage(pageId, dir) {
    const i = state.pages.findIndex((p) => p.id === pageId);
    const j = i + dir;
    if (j < 0 || j >= state.pages.length) return;
    snapshot();
    [state.pages[i], state.pages[j]] = [state.pages[j], state.pages[i]];
    if (state.mode === "scenario") renderScenarioKeepScroll();
    else renderPages();
    scheduleAutoSave();
  }
  function deletePage(pageId) {
    if (state.pages.length <= 1) return toast("최소 1쪽이 필요합니다.", "error");
    if (!confirm("이 쪽을 삭제할까요?")) return;
    snapshot();
    state.pages = state.pages.filter((p) => p.id !== pageId);
    if (state.activePanel?.pageId === pageId) state.activePanel = null;
    refreshEditorView();
    scheduleAutoSave();
  }

  function updateCutNumbers() {
    let seq = 1;
    state.pages.forEach((page) => {
      page.panels.forEach((panel) => {
        const el = document.querySelector(`.panel[data-panel-id="${panel.id}"]`);
        if (!el) return;
        let badge = el.querySelector(".cut-seq-badge");
        if (!badge) {
          badge = document.createElement("div");
          badge.className = "cut-seq-badge";
          el.appendChild(badge);
        }
        badge.textContent = `컷 ${seq++}`;
        badge.style.display = state.showCutNumbers ? "" : "none";
      });
    });
  }

  function scaleAllPanels(oldSize, newSize) {
    if (!state.scalePanels || !oldSize.w || !oldSize.h) return;
    const sx = newSize.w / oldSize.w;
    const sy = newSize.h / oldSize.h;
    const apply = (pages) => pages.forEach((page) => page.panels.forEach((p) => {
      p.left *= sx; p.top *= sy; p.width *= sx; p.height *= sy;
    }));
    apply(state.pages);
    state.projects.forEach((proj) => {
      if (proj.id === state.activeProjId && proj.pageSize) return;
      if (proj.id !== state.activeProjId && (proj.pageSize || currentProject()?.pageSize)) return;
      proj.chapters.forEach((ch) => {
        if (proj.id === state.activeProjId && ch.id === state.activeChapId) return;
        apply(ch.pages || []);
      });
    });
  }

  function setGlobalSize(next, { snap = true } = {}) {
    const old = { ...effectiveSize() };
    const size = {
      w: clamp(Math.round(next.w), MIN_W, MAX_W),
      h: clamp(Math.round(next.h), MIN_H, MAX_H),
    };
    size.preset = next.preset || detectPreset(size.w, size.h);
    if (snap) snapshot();
    const proj = currentProject();
    if (proj && proj.pageSize) proj.pageSize = size;
    else {
      if (!proj?.pageSize) scaleAllPanels(old, size);
      state.globalSize = size;
    }
    if (proj?.pageSize) {
      const sx = size.w / old.w, sy = size.h / old.h;
      if (state.scalePanels) {
        const apply = (pages) => pages.forEach((page) => page.panels.forEach((p) => {
          p.left *= sx; p.top *= sy; p.width *= sx; p.height *= sy;
        }));
        apply(state.pages);
        proj.chapters.forEach((ch) => { if (ch.id !== state.activeChapId) apply(ch.pages || []); });
      }
    }
    applySizeVars();
    renderPages();
    renderSidebar();
    scheduleAutoSave();
  }

  function bindPageResize(handle) {
    handle.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const start = effectiveSize();
      const sx = e.clientX, sy = e.clientY;
      const scale = currentScale();
      const move = (ev) => {
        const w = start.w + (ev.clientX - sx) / scale;
        const h = start.h + (ev.clientY - sy) / scale;
        const proj = currentProject();
        const next = { preset: "custom", w: clamp(Math.round(w), MIN_W, MAX_W), h: clamp(Math.round(h), MIN_H, MAX_H) };
        if (proj && proj.pageSize) proj.pageSize = next;
        else state.globalSize = next;
        applySizeVars();
      };
      const up = () => {
        document.removeEventListener("mousemove", move);
        document.removeEventListener("mouseup", up);
        snapshot();
        const now = effectiveSize();
        if (state.scalePanels) {
          const sx2 = now.w / start.w, sy2 = now.h / start.h;
          state.pages.forEach((page) => page.panels.forEach((p) => {
            p.left *= sx2; p.top *= sy2; p.width *= sx2; p.height *= sy2;
          }));
        }
        renderPages();
        scheduleAutoSave();
      };
      document.addEventListener("mousemove", move);
      document.addEventListener("mouseup", up);
    });
  }

  function collectScenarioFromPages() {
    persistLiveChapter();
  }

  function scenarioCutClass(type) {
    if (type === "열린 컷") return " type-open";
    if (type === "회상 컷") return " type-flashback";
    if (type === "강조 컷") return " type-emphasis";
    if (type === "나레이션") return " type-narration";
    return "";
  }

  function scenarioViewHtml(panel, chars, cutNum) {
    let html = `<div class="sce-view-badge-line"><span class="sce-panel-cut-num-badge">컷 ${cutNum}</span>`;
    if (panel.type) html += `<span class="sce-view-cut-badge${scenarioCutClass(panel.type)}">${escapeHtml(panel.type)}</span>`;
    if (panel.spread) html += `<span class="sce-view-cut-badge type-spread">펼침</span>`;
    html += `</div>`;
    let hasContent = !!panel.type || !!panel.spread;
    if (panel.scene) { hasContent = true; html += `<div class="sce-view-scene" data-copy="${escapeAttr(panel.scene)}">${formatPanelText(panel.scene)}</div>`; }
    if (panel.action) { hasContent = true; html += `<div class="sce-view-action" data-copy="${escapeAttr(panel.action)}">${formatPanelText(panel.action)}</div>`; }
    (panel.dynamicItems || []).forEach((item) => {
      if (!(item.text || "").trim()) return;
      hasContent = true;
      if (item.type === "sfx") {
        html += `<div class="sce-view-sfx-row"><span class="sce-view-sfx-label">효과음</span><span class="sce-view-sfx-text" data-copy="${escapeAttr(item.text)}">${formatPanelText(item.text)}</span></div>`;
        return;
      }
      const ch = chars.find((c) => c.id === item.charId);
      const name = ch ? escapeHtml(ch.name) : "";
      const nameStyle = ch ? ` style="color:${nameColor(ch.color)}"` : "";
      let body = formatPanelText(item.text);
      if (item.isThought) body = "（" + body + "）";
      else if (!item.isNarration) body = "“" + body + "”";
      const textCls = item.isNarration ? " narration" : item.isThought ? " thought" : "";
      html += `<div class="sce-view-dialogue-row" data-copy="${escapeAttr(item.text)}"><span class="sce-view-char-name"${nameStyle}>${name}</span><span class="sce-view-dlg-text${textCls}"><span class="sce-view-dlg-hl" style="background:${highlightBg(item.color || "#eff6ff")}">${body}</span></span></div>`;
    });
    if (panel.notes) { hasContent = true; html += `<div class="sce-view-notes" data-copy="${escapeAttr(panel.notes)}">* ${formatPanelText(panel.notes)}</div>`; }
    if (!hasContent) html += `<div class="sce-view-notes" style="opacity:0.4">빈 컷</div>`;
    return html;
  }

  function scenarioDynHtml(item, chars) {
    const isDlg = item.type === "dialogue";
    const color = item.color || (isDlg ? "#eff6ff" : "#fff1f2");
    const checks = isDlg ? `<div class="sce-dyn-checks">
      <label><input type="checkbox" class="sce-is-narration" ${item.isNarration ? "checked" : ""}> 나레이션</label>
      <label><input type="checkbox" class="sce-is-thought" ${item.isThought ? "checked" : ""}> 생각</label>
    </div>` : "";
    const charSel = isDlg ? `<select class="sce-dyn-char-select" data-char-id="${escapeAttr(item.charId || "")}">
      <option value="">인물</option>
      ${chars.map((c) => `<option value="${c.id}" ${item.charId === c.id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("")}
    </select>` : "";
    return `<div class="sce-dyn-item" data-type="${item.type}">
      <div class="sce-dyn-bar">
        <span class="sce-dyn-label ${isDlg ? "dlg-type-dialogue" : "dlg-type-sfx"}">${isDlg ? "대사" : "효과음"}</span>
        ${checks}${charSel}
        <input type="color" class="sce-dyn-color" value="${color}">
        <button class="sce-dyn-del" type="button">✕</button>
      </div>
      <textarea placeholder="${isDlg ? "대사 입력" : "효과음 입력"}">${escapeHtml(item.text || "")}</textarea>
    </div>`;
  }

  function bindScenarioDyn(item, chars) {
    item.querySelector(".sce-dyn-del").onclick = () => {
      const panelEl = item.closest(".sce-panel");
      item.remove();
      if (panelEl) writeScenarioPanel(panelEl);
    };
    const sel = item.querySelector(".sce-dyn-char-select");
    if (sel) sel.onchange = () => {
      sel.dataset.charId = sel.value;
      const ch = chars.find((c) => c.id === sel.value);
      if (ch) item.querySelector(".sce-dyn-color").value = ch.color;
    };
  }

  function readScenarioPanel(el) {
    return {
      type: el.querySelector(".sce-panel-type-select")?.value || "",
      scene: el.querySelector(".sce-input-scene")?.value || "",
      action: el.querySelector(".sce-input-action")?.value || "",
      notes: el.querySelector(".sce-input-notes")?.value || "",
      spread: !!el.querySelector(".sce-input-spread")?.checked,
      isSaved: true,
      dynamicItems: [...el.querySelectorAll(".sce-dyn-item")].map((dyn) => ({
        type: dyn.dataset.type,
        text: dyn.querySelector("textarea")?.value || "",
        color: dyn.querySelector(".sce-dyn-color")?.value || "",
        isNarration: !!dyn.querySelector(".sce-is-narration")?.checked,
        isThought: !!dyn.querySelector(".sce-is-thought")?.checked,
        charId: dyn.querySelector(".sce-dyn-char-select")?.value || "",
      })),
    };
  }

  function applyScenarioPanel(page, panel, el, { saved = false, fit = false } = {}) {
    const data = readScenarioPanel(el);
    if (!saved) delete data.isSaved;
    Object.assign(panel, data);
    if (saved) panel.isSaved = true;
    if (panel.type === "나레이션" && (saved || fit)) fitNarrationSize(panel);
    if (panel.spread && !findSpreadPair(page.id)) panel.spread = false;
    if (fit && panel.spread) fitSpreadPanel(panel, page.id);
  }

  function writeScenarioPanel(el) {
    if (!el?.classList.contains("editing")) return;
    const page = state.pages.find((p) => p.id === el.dataset.page);
    const panel = page && page.panels.find((p) => p.id === el.dataset.panel);
    if (!panel) return;
    applyScenarioPanel(page, panel, el);
    scheduleAutoSave();
  }

  function saveScenarioPanel(el) {
    if (!el.classList.contains("editing")) return;
    const page = state.pages.find((p) => p.id === el.dataset.page);
    const panel = page && page.panels.find((p) => p.id === el.dataset.panel);
    if (!panel) return;
    applyScenarioPanel(page, panel, el, { saved: true, fit: true });
    const chars = currentProject()?.characters || [];
    let cutNum = 1;
    outer: for (const pg of state.pages) {
      for (const p of pg.panels) {
        if (p.id === panel.id) break outer;
        cutNum++;
      }
    }
    el.querySelector(".sce-view").innerHTML = scenarioViewHtml(panel, chars, cutNum);
    el.classList.remove("editing");
    persistLiveChapter();
    scheduleAutoSave();
  }

  function renderScenario() {
    const body = $("sceBody");
    const keepScroll = body ? body.scrollTop : 0;
    const chars = currentProject()?.characters || [];
    body.classList.toggle("show-cut-nums", $("sceCutNumCheck").checked);
    body.classList.toggle("hide-cut-types", !$("sceCutTypeCheck").checked);
    let seq = 1;
    body.innerHTML = state.pages.map((page, pageIdx) => {
      const panels = page.panels.map((panel) => {
        const n = seq++;
        return `<div class="sce-panel" data-page="${page.id}" data-panel="${panel.id}">
          <div class="sce-panel-order">
            <span class="sce-panel-drag-handle" title="끌어서 순서 바꾸기" draggable="true">☰</span>
            <button type="button" data-sce-up title="위로">▲</button>
            <button type="button" data-sce-down title="아래로">▼</button>
          </div>
          <div class="sce-panel-hover-bar">
            <button type="button" data-sce-copy>복사</button>
            <button type="button" data-sce-edit>편집</button>
            <button type="button" class="sce-del-panel-btn" data-sce-del>삭제</button>
          </div>
          <div class="sce-view">${scenarioViewHtml(panel, chars, n)}</div>
          <div class="sce-edit">
            <div class="sce-edit-header">
              <select class="sce-panel-type-select">
                <option value="">일반 컷</option>
                <option value="열린 컷">열린 컷</option>
                <option value="회상 컷">회상 컷</option>
                <option value="강조 컷">강조 컷</option>
                <option value="나레이션">나레이션</option>
              </select>
              <button class="sce-edit-save-btn" type="button" data-sce-save>저장</button>
            </div>
            <label class="spread-cut-check"><input type="checkbox" class="sce-input-spread" ${panel.spread ? "checked" : ""} ${findSpreadPair(page.id) ? "" : "disabled"}> 펼침 컷 (두 쪽에 걸쳐 표시)</label>
            <div class="sce-field"><label>장면 (배경/상황)</label><textarea class="sce-input-scene" rows="2">${escapeHtml(panel.scene || "")}</textarea></div>
            <div class="sce-field"><label>인물의 행동</label><textarea class="sce-input-action" rows="2">${escapeHtml(panel.action || "")}</textarea></div>
            <div class="sce-dyn-list">${(panel.dynamicItems || []).map((item) => scenarioDynHtml(item, chars)).join("")}</div>
            <div class="sce-dyn-add-btns">
              <button type="button" data-add-dyn="dialogue">＋ 대사</button>
              <button type="button" data-add-dyn="sfx">＋ 효과음</button>
            </div>
            <div class="sce-field"><label>특이사항</label><input type="text" class="sce-input-notes" value="${escapeAttr(panel.notes || "")}"></div>
          </div>
        </div>`;
      }).join("") || `<div class="sce-page-empty">컷이 없습니다. ＋ 컷 버튼으로 추가하세요.</div>`;
      return `<div class="sce-page" data-page="${page.id}">
        <div class="sce-page-header">
          <div class="sce-page-title">
            <span class="sce-page-drag-handle" title="끌어서 쪽 순서 바꾸기" draggable="true">☰</span>
            <span class="sce-fold-icon">▼</span> ${pageIdx + 1}쪽
            <span class="sce-page-order">
              <button type="button" data-sce-page-up="${page.id}" title="쪽을 위로" ${pageIdx === 0 ? "disabled" : ""}>▲</button>
              <button type="button" data-sce-page-down="${page.id}" title="쪽을 아래로" ${pageIdx === state.pages.length - 1 ? "disabled" : ""}>▼</button>
            </span>
          </div>
          <div class="sce-page-actions">
            <button type="button" data-sce-add="${page.id}">＋ 컷</button>
            <button type="button" data-sce-paste="${page.id}">붙여넣기</button>
            <button type="button" class="sce-del-page-btn" data-sce-delpage="${page.id}">쪽 삭제</button>
          </div>
        </div>
        <div class="sce-page-body">${panels}</div>
      </div>`;
    }).join("") || `<div class="sce-page-empty">페이지가 없습니다.</div>`;

    body.querySelectorAll(".sce-panel").forEach((el) => {
      const page = state.pages.find((p) => p.id === el.dataset.page);
      const panel = page.panels.find((p) => p.id === el.dataset.panel);
      el.querySelector(".sce-panel-type-select").value = panel.type || "";
      el.querySelectorAll(".sce-dyn-item").forEach((item) => bindScenarioDyn(item, chars));
      el.querySelector("[data-sce-copy]").onclick = (e) => { e.stopPropagation(); copySelectedCut(page.id, panel.id); };
      bindCopyables(el.querySelector(".sce-view"));
      el.querySelector("[data-sce-edit]").onclick = (e) => {
        e.stopPropagation();
        body.querySelectorAll(".sce-panel.editing").forEach((other) => { if (other !== el) saveScenarioPanel(other); });
        el.classList.add("editing");
        el.querySelector(".sce-edit textarea")?.focus();
      };
      el.querySelector("[data-sce-del]").onclick = (e) => { e.stopPropagation(); readScenarioDom(); removePanel(page.id, panel.id); };
      el.querySelector(".sce-panel-order")?.addEventListener("click", (e) => e.stopPropagation());
      el.querySelector("[data-sce-save]").onclick = () => { snapshot(); saveScenarioPanel(el); };
      el.querySelector("[data-sce-up]").onclick = (e) => { e.stopPropagation(); moveScenarioPanel(page.id, panel.id, -1); };
      el.querySelector("[data-sce-down]").onclick = (e) => { e.stopPropagation(); moveScenarioPanel(page.id, panel.id, 1); };
      el.onclick = () => { state.activePanel = { pageId: page.id, panelId: panel.id }; state.lastPageId = page.id; markScenarioActive(); };
      if (state.activePanel && state.activePanel.panelId === panel.id) el.classList.add("active");
      const upBtn = el.querySelector("[data-sce-up]");
      const downBtn = el.querySelector("[data-sce-down]");
      upBtn.disabled = !canMoveScenarioPanel(page.id, panel.id, -1);
      downBtn.disabled = !canMoveScenarioPanel(page.id, panel.id, 1);
      el.querySelectorAll("[data-add-dyn]").forEach((btn) => {
        btn.onclick = () => {
          const list = el.querySelector(".sce-dyn-list");
          const wrap = document.createElement("div");
          wrap.innerHTML = scenarioDynHtml({ type: btn.dataset.addDyn, text: "", color: btn.dataset.addDyn === "dialogue" ? "#eff6ff" : "#fff1f2" }, chars);
          const item = wrap.firstElementChild;
          bindScenarioDyn(item, chars);
          list.appendChild(item);
          writeScenarioPanel(el);
          item.querySelector("textarea").focus();
        };
      });
      el.addEventListener("input", () => writeScenarioPanel(el));
      el.addEventListener("change", (e) => {
        writeScenarioPanel(el);
        if (e.target.classList?.contains("sce-panel-type-select") && panel.type === "나레이션") {
          fitNarrationSize(panel);
          applyPanelLayers();
        }
      });
    });
    body.querySelectorAll(".sce-page-header").forEach((header) => {
      header.onclick = (e) => {
        if (e.target.closest("button, .sce-page-drag-handle")) return;
        header.closest(".sce-page").classList.toggle("folded");
      };
    });
    body.querySelectorAll("[data-sce-page-up]").forEach((btn) => btn.onclick = (e) => {
      e.stopPropagation();
      readScenarioDom();
      movePage(btn.dataset.scePageUp, -1);
    });
    body.querySelectorAll("[data-sce-page-down]").forEach((btn) => btn.onclick = (e) => {
      e.stopPropagation();
      readScenarioDom();
      movePage(btn.dataset.scePageDown, 1);
    });
    body.querySelectorAll("[data-sce-paste]").forEach((btn) => btn.onclick = (e) => {
      e.stopPropagation();
      readScenarioDom();
      pasteCut(btn.dataset.scePaste);
    });
    body.querySelectorAll("[data-sce-add]").forEach((btn) => btn.onclick = (e) => {
      e.stopPropagation();
      readScenarioDom();
      addPanel(btn.dataset.sceAdd);
    });
    body.querySelectorAll("[data-sce-delpage]").forEach((btn) => btn.onclick = (e) => {
      e.stopPropagation();
      readScenarioDom();
      deletePage(btn.dataset.sceDelpage);
    });
    bindScenarioDrag(body);
    if (body) body.scrollTop = keepScroll;
  }

  function scenarioPanelLocation(pageId, panelId) {
    const pageIdx = state.pages.findIndex((p) => p.id === pageId);
    if (pageIdx < 0) return null;
    const panelIdx = state.pages[pageIdx].panels.findIndex((p) => p.id === panelId);
    if (panelIdx < 0) return null;
    return { pageIdx, panelIdx };
  }

  function canMoveScenarioPanel(pageId, panelId, dir) {
    const loc = scenarioPanelLocation(pageId, panelId);
    if (!loc) return false;
    if (dir < 0) return loc.panelIdx > 0 || loc.pageIdx > 0;
    return loc.panelIdx < state.pages[loc.pageIdx].panels.length - 1 || loc.pageIdx < state.pages.length - 1;
  }

  function renderScenarioKeepScroll() {
    const body = $("sceBody");
    const scrollTop = body ? body.scrollTop : 0;
    renderScenario();
    if (body) body.scrollTop = scrollTop;
  }

  function markScenarioActive() {
    document.querySelectorAll(".sce-panel.active").forEach((el) => el.classList.remove("active"));
    if (!state.activePanel) return;
    document.querySelector(`.sce-panel[data-panel="${state.activePanel.panelId}"]`)?.classList.add("active");
  }

  function selectAdjacentScenarioPanel(dir) {
    const flat = [];
    state.pages.forEach((page) => page.panels.forEach((panel) => flat.push({ pageId: page.id, panelId: panel.id })));
    if (!flat.length) return;
    let i = state.activePanel ? flat.findIndex((p) => p.panelId === state.activePanel.panelId) : -1;
    i = clamp((i < 0 ? (dir > 0 ? -1 : flat.length) : i) + dir, 0, flat.length - 1);
    state.activePanel = flat[i];
    state.lastPageId = flat[i].pageId;
    markScenarioActive();
    document.querySelector(`.sce-panel[data-panel="${flat[i].panelId}"]`)?.scrollIntoView({ block: "nearest" });
  }

  function moveScenarioPanel(pageId, panelId, dir) {
    if (!canMoveScenarioPanel(pageId, panelId, dir)) return;
    readScenarioDom();
    snapshot();
    const loc = scenarioPanelLocation(pageId, panelId);
    const page = state.pages[loc.pageIdx];
    if (dir < 0) {
      if (loc.panelIdx > 0) {
        [page.panels[loc.panelIdx - 1], page.panels[loc.panelIdx]] = [page.panels[loc.panelIdx], page.panels[loc.panelIdx - 1]];
      } else {
        const [moved] = page.panels.splice(loc.panelIdx, 1);
        state.pages[loc.pageIdx - 1].panels.push(moved);
        state.activePanel = { pageId: state.pages[loc.pageIdx - 1].id, panelId };
      }
    } else if (loc.panelIdx < page.panels.length - 1) {
      [page.panels[loc.panelIdx + 1], page.panels[loc.panelIdx]] = [page.panels[loc.panelIdx], page.panels[loc.panelIdx + 1]];
    } else {
      const [moved] = page.panels.splice(loc.panelIdx, 1);
      state.pages[loc.pageIdx + 1].panels.unshift(moved);
      state.activePanel = { pageId: state.pages[loc.pageIdx + 1].id, panelId };
    }
    persistLiveChapter();
    scheduleAutoSave();
    renderScenarioKeepScroll();
    document.querySelector(`.sce-panel[data-panel="${panelId}"]`)?.scrollIntoView({ block: "nearest" });
  }

  function moveScenarioPanelTo(srcPageId, srcPanelId, dstPageId, dstIndex) {
    readScenarioDom();
    const src = scenarioPanelLocation(srcPageId, srcPanelId);
    const dstPage = state.pages.find((p) => p.id === dstPageId);
    if (!src || !dstPage) return;
    if (srcPageId === dstPageId && (src.panelIdx === dstIndex || src.panelIdx + 1 === dstIndex)) return;
    snapshot();
    const [moved] = state.pages[src.pageIdx].panels.splice(src.panelIdx, 1);
    let insertIdx = dstIndex;
    if (srcPageId === dstPageId && src.panelIdx < dstIndex) insertIdx--;
    insertIdx = clamp(insertIdx, 0, dstPage.panels.length);
    dstPage.panels.splice(insertIdx, 0, moved);
    state.activePanel = { pageId: dstPageId, panelId: srcPanelId };
    persistLiveChapter();
    scheduleAutoSave();
    renderScenarioKeepScroll();
  }

  function bindScenarioDrag(body) {
    let dragged = null;
    body.querySelectorAll(".sce-panel-drag-handle").forEach((handle) => {
      handle.addEventListener("dragstart", (e) => {
        const panel = handle.closest(".sce-panel");
        if (!panel || panel.classList.contains("editing")) { e.preventDefault(); return; }
        dragged = panel;
        panel.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", panel.dataset.panel);
      });
      handle.addEventListener("dragend", () => {
        body.querySelectorAll(".dragging, .drag-over-top, .drag-over-bottom").forEach((el) => {
          el.classList.remove("dragging", "drag-over-top", "drag-over-bottom");
        });
        body.querySelectorAll(".drag-over-empty").forEach((el) => el.classList.remove("drag-over-empty"));
        dragged = null;
      });
    });
    body.querySelectorAll(".sce-panel").forEach((panel) => {
      panel.addEventListener("dragover", (e) => {
        if (!dragged || dragged === panel) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const rect = panel.getBoundingClientRect();
        panel.classList.toggle("drag-over-top", e.clientY < rect.top + rect.height / 2);
        panel.classList.toggle("drag-over-bottom", e.clientY >= rect.top + rect.height / 2);
      });
      panel.addEventListener("dragleave", () => panel.classList.remove("drag-over-top", "drag-over-bottom"));
      panel.addEventListener("drop", (e) => {
        if (!dragged || dragged === panel) return;
        e.preventDefault();
        const rect = panel.getBoundingClientRect();
        const dstPage = state.pages.find((p) => p.id === panel.dataset.page);
        const dstIdx = dstPage.panels.findIndex((p) => p.id === panel.dataset.panel);
        const insertIdx = e.clientY >= rect.top + rect.height / 2 ? dstIdx + 1 : dstIdx;
        moveScenarioPanelTo(dragged.dataset.page, dragged.dataset.panel, panel.dataset.page, insertIdx);
      });
    });
    body.querySelectorAll(".sce-page-body").forEach((pageBody) => {
      pageBody.addEventListener("dragover", (e) => {
        if (!dragged || e.target.closest(".sce-panel")) return;
        e.preventDefault();
        pageBody.classList.add("drag-over-empty");
      });
      pageBody.addEventListener("dragleave", (e) => {
        if (!pageBody.contains(e.relatedTarget)) pageBody.classList.remove("drag-over-empty");
      });
      pageBody.addEventListener("drop", (e) => {
        if (!dragged || e.target.closest(".sce-panel")) return;
        e.preventDefault();
        const pageId = pageBody.closest(".sce-page").dataset.page;
        const dstPage = state.pages.find((p) => p.id === pageId);
        moveScenarioPanelTo(dragged.dataset.page, dragged.dataset.panel, pageId, dstPage.panels.length);
      });
    });
    bindScenarioPageDrag(body);
  }

  function moveScenarioPageTo(srcPageId, dstPageId, placeAfter) {
    if (!srcPageId || srcPageId === dstPageId) return;
    readScenarioDom();
    snapshot();
    const from = state.pages.findIndex((p) => p.id === srcPageId);
    if (from < 0) return;
    const [moved] = state.pages.splice(from, 1);
    let to = state.pages.findIndex((p) => p.id === dstPageId);
    if (to < 0) {
      state.pages.splice(from, 0, moved);
      return;
    }
    if (placeAfter) to++;
    state.pages.splice(to, 0, moved);
    persistLiveChapter();
    scheduleAutoSave();
    renderScenarioKeepScroll();
    document.querySelector(`.sce-page[data-page="${srcPageId}"]`)?.scrollIntoView({ block: "nearest" });
  }

  function bindScenarioPageDrag(body) {
    let draggedPage = null;
    body.querySelectorAll(".sce-page-drag-handle").forEach((handle) => {
      handle.addEventListener("dragstart", (e) => {
        const page = handle.closest(".sce-page");
        if (!page) { e.preventDefault(); return; }
        draggedPage = page;
        page.classList.add("dragging");
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", page.dataset.page);
        e.stopPropagation();
      });
      handle.addEventListener("dragend", () => {
        body.querySelectorAll(".sce-page.dragging, .sce-page.drag-over-top, .sce-page.drag-over-bottom").forEach((el) => {
          el.classList.remove("dragging", "drag-over-top", "drag-over-bottom");
        });
        draggedPage = null;
      });
    });
    body.querySelectorAll(".sce-page").forEach((page) => {
      page.addEventListener("dragover", (e) => {
        if (!draggedPage || draggedPage === page) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        const rect = page.getBoundingClientRect();
        page.classList.toggle("drag-over-top", e.clientY < rect.top + rect.height / 2);
        page.classList.toggle("drag-over-bottom", e.clientY >= rect.top + rect.height / 2);
      });
      page.addEventListener("dragleave", (e) => {
        if (!page.contains(e.relatedTarget)) page.classList.remove("drag-over-top", "drag-over-bottom");
      });
      page.addEventListener("drop", (e) => {
        if (!draggedPage || draggedPage === page) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = page.getBoundingClientRect();
        moveScenarioPageTo(draggedPage.dataset.page, page.dataset.page, e.clientY >= rect.top + rect.height / 2);
      });
    });
  }

  function readScenarioDom() {
    const body = $("sceBody");
    if (!body || !body.querySelector(".sce-panel")) return;
    body.querySelectorAll(".sce-panel.editing").forEach((el) => {
      const page = state.pages.find((p) => p.id === el.dataset.page);
      const panel = page && page.panels.find((p) => p.id === el.dataset.panel);
      if (panel) applyScenarioPanel(page, panel, el, { fit: true });
    });
  }

  function refreshScenarioChars() {
    if (state.mode !== "scenario") return;
    const editing = [...document.querySelectorAll(".sce-panel.editing")].map((el) => el.dataset.panel);
    readScenarioDom();
    renderScenario();
    editing.forEach((id) => {
      const el = document.querySelector(`.sce-panel[data-panel="${id}"]`);
      if (el) el.classList.add("editing");
    });
  }

  function setMode(mode) {
    rememberScroll();
    persistLiveChapter();
    state.mode = mode;
    $("workspace").style.display = mode === "conti" ? "" : "none";
    $("scenarioEditor").classList.toggle("active", mode === "scenario");
    $("modeToggleBtn").textContent = mode === "scenario" ? "콘티" : "시나리오";
    $("topMenu").style.display = mode === "scenario" ? "none" : "";
    if (mode === "scenario") renderScenario();
    else renderPages(true);
    recallScroll();
    scheduleAutoSave();
  }

  function renderDialogueList() {
    persistLiveChapter();
    const list = $("dlgList");
    const chars = currentProject()?.characters || [];
    let count = 0;
    let html = "";
    state.pages.forEach((page, i) => {
      const items = [];
      page.panels.forEach((panel) => {
        (panel.dynamicItems || []).forEach((d) => {
          if (!(d.text || "").trim()) return;
          count++;
          const ch = chars.find((c) => c.id === d.charId);
          items.push(`<div class="dlg-item" data-page="${page.id}"><div>${d.type === "sfx" ? "효과음" : "대사"}</div><div>${ch ? escapeHtml(ch.name) + " · " : ""}${escapeHtml(d.text)}</div></div>`);
        });
      });
      if (items.length) html += `<div class="dlg-page-header">${i + 1}쪽</div>` + items.join("");
    });
    $("dlgCount").textContent = count;
    list.innerHTML = html || `<div class="dlg-empty">대사가 없습니다</div>`;
    list.querySelectorAll(".dlg-item").forEach((el) => {
      el.onclick = () => {
        setMode("conti");
        document.querySelector(`.page-wrapper[data-page-id="${el.dataset.page}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      };
    });
  }

  function performSearch() {
    persistLiveChapter();
    const q = $("searchInput").value.trim();
    const box = $("searchResults");
    if (!q) { box.innerHTML = `<div class="search-empty">검색어를 입력하세요</div>`; $("searchCount").textContent = ""; return; }
    const proj = currentProject();
    const hits = [];
    proj.chapters.forEach((ch) => {
      const pages = ch.id === state.activeChapId ? state.pages : ch.pages;
      (pages || []).forEach((page, pi) => {
        (page.panels || []).forEach((panel) => {
          const fields = [
            ["장면", panel.scene], ["행동", panel.action], ["메모", panel.notes],
            ...(panel.dynamicItems || []).map((d) => [d.type === "sfx" ? "효과음" : "대사", d.text]),
          ];
          fields.forEach(([label, text]) => {
            if ((text || "").includes(q)) hits.push({ chap: ch, page, pi, label, text });
          });
        });
      });
    });
    (proj.characters || []).forEach((c) => { if (c.name.includes(q)) hits.push({ chap: null, label: "인물", text: c.name }); });
    $("searchCount").textContent = hits.length + "건";
    box.innerHTML = hits.map((h, i) => `<div class="search-result-item" data-i="${i}"><div class="search-result-meta">${h.chap ? escapeHtml(h.chap.name) + " · " + (h.pi + 1) + "쪽 · " : ""}${h.label}</div><div>${escapeHtml(h.text)}</div></div>`).join("") || `<div class="search-empty">결과가 없습니다</div>`;
    box.querySelectorAll(".search-result-item").forEach((el) => {
      el.onclick = () => {
        const h = hits[Number(el.dataset.i)];
        if (h.chap) switchContext(proj.id, h.chap.id);
        setMode("conti");
        if (h.page) document.querySelector(`.page-wrapper[data-page-id="${h.page.id}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      };
    });
  }

  function applyTheme(hex) {
    document.documentElement.style.setProperty("--theme-primary", hex);
    localStorage.setItem(THEME_KEY, hex);
    $("themePicker").value = hex;
  }

  function saveSbi() { localStorage.setItem(SBI_KEY, JSON.stringify(state.sbi)); renderSbi(); }
  function renderSbi() {
    const has = !!state.sbi.src;
    $("sbiEmpty").hidden = has;
    $("sbiPreviewImg").hidden = !has;
    $("sbiControls").hidden = !has;
    $("cheerSection").hidden = !has;
    $("sbiSidebarArea").hidden = !has;
    if (has) {
      $("sbiPreviewImg").src = state.sbi.src;
      $("sbiSidebarImg").src = state.sbi.src;
      $("sbiSidebarImg").style.width = state.sbi.scale + "%";
      $("sbiSidebarArea").style.justifyContent = state.sbi.align === "left" ? "flex-start" : state.sbi.align === "right" ? "flex-end" : "center";
    }
    $("sbiScaleVal").textContent = state.sbi.scale + "%";
    $("cheerToggle").checked = state.cheer.enabled;
    $("cheerMsgSection").hidden = !state.cheer.enabled;
    $("cheerMsgTextarea").value = (state.cheer.messages || []).join("\n");
  }

  function download(name, blob) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  function stamp() {
    const n = new Date();
    return `${n.getFullYear()}${String(n.getMonth() + 1).padStart(2, "0")}${String(n.getDate()).padStart(2, "0")}_${String(n.getHours()).padStart(2, "0")}${String(n.getMinutes()).padStart(2, "0")}`;
  }

  async function loadLib(src) {
    if ([...document.scripts].some((s) => s.src === src)) return;
    await new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function progress(title, pct) {
    $("exportProgressModal").classList.add("show");
    $("exportProgressTitle").textContent = title;
    $("exportProgressBar").style.width = pct + "%";
    $("exportProgressText").textContent = Math.round(pct) + "%";
  }
  function hideProgress() { $("exportProgressModal").classList.remove("show"); }

  function panelsForExportPage(page) {
    const pair = findSpreadPair(page.id);
    const own = page.panels.filter((p) => !p.spread).map((p) => ({ ...p }));
    if (!pair) return page.panels.map((p) => ({ ...p }));
    const size = effectiveSize();
    const extras = [];
    pair.forEach((owner) => {
      owner.panels.filter((p) => p.spread).forEach((panel) => {
        const boxLeft = panel.left + spreadOffsetX(owner.id);
        const pageLeft = spreadOffsetX(page.id);
        const localLeft = boxLeft - pageLeft;
        if (localLeft + panel.width <= 0 || localLeft >= size.w) return;
        extras.push({ ...panel, left: localLeft });
      });
    });
    return own.concat(extras);
  }

  function stampSpreadPanelsForExport() {
    document.querySelectorAll(".spread-export-clone").forEach((n) => n.remove());
    state.pages.forEach((page) => {
      const container = document.querySelector(`.page-wrapper[data-page-id="${page.id}"] .panel-container`);
      if (!container) return;
      const layered = [...document.querySelectorAll(`.spread-panel-layer .panel[data-spread-owner="${page.id}"]`)];
      if (layered.length) {
        layered.filter((el) => !el.classList.contains("panel-spread")).forEach((src) => {
          const clone = src.cloneNode(true);
          clone.classList.add("spread-export-clone");
          clone.style.left = ((parseFloat(src.style.left) || 0) - (parseFloat(src.dataset.spreadOffsetX) || 0)) + "px";
          clone.style.clipPath = "";
          container.appendChild(clone);
        });
      }
      panelsForExportPage(page).filter((p) => p.spread).forEach((panel) => {
        const src = document.querySelector(`.spread-panel-layer .panel[data-panel-id="${panel.id}"]`)
          || document.querySelector(`.panel[data-panel-id="${panel.id}"]`);
        if (!src) return;
        const clone = src.cloneNode(true);
        clone.classList.add("spread-export-clone");
        clone.style.left = panel.left + "px";
        clone.style.top = panel.top + "px";
        clone.style.width = panel.width + "px";
        clone.style.height = panel.height + "px";
        clone.style.clipPath = "";
        container.appendChild(clone);
      });
    });
  }

  function viewerHtml(editMode, commentary) {
    persistLiveChapter();
    state.pages.forEach((page) => page.panels.forEach((p) => { if (!editMode) p.isSaved = true; }));
    const proj = currentProject();
    const chap = currentChapter();
    const size = effectiveSize();
    const data = serializeAll();
    const pagesHtml = state.pages.map((page, i) => {
      const panels = panelsForExportPage(page).map((panel) => {
        const fake = document.createElement("div");
        fake.innerHTML = `<div class="view-mode"></div>`;
        showPanelView(fake, page, panel);
        return `<div class="panel" style="top:${panel.top}px;left:${panel.left}px;width:${panel.width}px;height:${panel.height}px;position:absolute;border:2px solid #adb5bd;background:#fff;overflow:hidden;padding:8px;">${fake.querySelector(".view-mode").innerHTML}</div>`;
      }).join("");
      const comment = commentary ? `<textarea placeholder="코멘트" style="width:100%;min-height:60px;margin-top:8px;"></textarea>` : "";
      return `<section style="margin:24px auto;width:${size.w}px;"><div style="position:relative;width:${size.w}px;height:${size.h}px;background:#fff;border:1px solid #ddd;">${panels}</div><div>${i + 1}쪽</div>${comment}</section>`;
    }).join("");
    return `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>${escapeHtml(proj.name)} - ${escapeHtml(chap.name)}</title>
      <style>body{font-family:sans-serif;background:#f4f5f7;margin:0;padding:24px;} .view-item{margin:4px 0;}</style></head>
      <body><h1>${escapeHtml(proj.name)} — ${escapeHtml(chap.name)}</h1>
      <p>쪽 크기 ${size.w}×${size.h}px</p>${pagesHtml}
      <script type="application/json" id="conti-data">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>
      </body></html>`;
  }

  function pdfSheets(asSpread) {
    const size = effectiveSize();
    if (!asSpread) {
      return state.pages.map((page) => ({ pages: [page], w: size.w, h: size.h }));
    }
    return getSpreadPairs().map((pair) => {
      const pages = pair.length === 2 ? visualSpreadPages(pair) : pair;
      return { pages, w: size.w * pages.length, h: size.h };
    });
  }

  async function capturePageCanvas(page) {
    const node = document.querySelector(`.page-wrapper[data-page-id="${page.id}"] .page`);
    return window.html2canvas(node, {
      scale: 2,
      backgroundColor: "#ffffff",
      ignoreElements: (el) => el.classList?.contains("page-size-label") || el.classList?.contains("page-resize-handle"),
    });
  }

  function stitchPageCanvases(canvases) {
    if (canvases.length === 1) return canvases[0];
    const canvas = document.createElement("canvas");
    canvas.width = canvases.reduce((sum, c) => sum + c.width, 0);
    canvas.height = Math.max(...canvases.map((c) => c.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    let x = 0;
    canvases.forEach((c) => {
      ctx.drawImage(c, x, 0);
      x += c.width;
    });
    return canvas;
  }

  async function exportPdf() {
    persistLiveChapter();
    progress("PDF 준비 중...", 5);
    await loadLib("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js");
    await loadLib("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js");
    const asSpread = $("chkPdfSpread").checked;
    const sheets = pdfSheets(asSpread);
    const { jsPDF } = window.jspdf;
    const first = sheets[0] || { w: effectiveSize().w, h: effectiveSize().h };
    const pdf = new jsPDF({ orientation: first.w > first.h ? "l" : "p", unit: "px", format: [first.w, first.h] });
    const prevZoom = state.zoom, prevVal = state.zoomValue;
    const ws = $("workspace");
    const prevDisplay = ws.style.display;
    if (state.mode === "scenario") {
      ws.style.display = "";
      renderPages(true);
    }
    state.zoom = "manual"; state.zoomValue = 1; updateScale();
    stampSpreadPanelsForExport();
    for (let i = 0; i < sheets.length; i++) {
      progress("PDF 만드는 중...", ((i + 1) / sheets.length) * 100);
      const sheet = sheets[i];
      const canvases = [];
      for (const page of sheet.pages) canvases.push(await capturePageCanvas(page));
      const canvas = stitchPageCanvases(canvases);
      if (i) pdf.addPage([sheet.w, sheet.h], sheet.w > sheet.h ? "l" : "p");
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, sheet.w, sheet.h);
    }
    pdf.save(`${currentProject().name}_${currentChapter().name}.pdf`);
    document.querySelectorAll(".spread-export-clone").forEach((n) => n.remove());
    ws.style.display = prevDisplay;
    state.zoom = prevZoom; state.zoomValue = prevVal; updateScale();
    hideProgress();
  }

  async function exportWebp() {
    persistLiveChapter();
    progress("이미지 준비 중...", 5);
    await loadLib("https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js");
    await loadLib("https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js");
    const zip = new window.JSZip();
    const prevZoom = state.zoom, prevVal = state.zoomValue;
    state.zoom = "manual"; state.zoomValue = 1; updateScale();
    stampSpreadPanelsForExport();
    for (let i = 0; i < state.pages.length; i++) {
      progress("이미지 만드는 중...", ((i + 1) / state.pages.length) * 100);
      const node = document.querySelector(`.page-wrapper[data-page-id="${state.pages[i].id}"] .page`);
      const canvas = await window.html2canvas(node, { scale: 2, backgroundColor: "#ffffff" });
      const blob = await new Promise((r) => canvas.toBlob(r, "image/webp", 0.92));
      zip.file(`${String(i + 1).padStart(2, "0")}.webp`, blob);
    }
    download(`${currentProject().name}_${currentChapter().name}_images.zip`, await zip.generateAsync({ type: "blob" }));
    document.querySelectorAll(".spread-export-clone").forEach((n) => n.remove());
    state.zoom = prevZoom; state.zoomValue = prevVal; updateScale();
    hideProgress();
  }

  function exportScenarioHtml() {
    persistLiveChapter();
    const body = state.pages.map((page, i) => {
      const cuts = page.panels.map((p, j) => `<article><h3>컷 ${j + 1} ${escapeHtml(p.type || "")}</h3>
        <p>${escapeHtml(p.scene || "")}</p><p>${escapeHtml(p.action || "")}</p>
        ${(p.dynamicItems || []).map((d) => `<p>${escapeHtml(d.text || "")}</p>`).join("")}</article>`).join("");
      return `<section><h2>${i + 1}쪽</h2>${cuts}</section>`;
    }).join("");
    download(`${currentProject().name}_${currentChapter().name}_시나리오.html`, new Blob([`<!DOCTYPE html><html lang="ko"><meta charset="UTF-8"><body>${body}</body></html>`], { type: "text/html" }));
  }

  function openCharModal(projId, charId) {
    state.charEdit = { projId, charId };
    const proj = state.projects.find((p) => p.id === projId);
    const ch = charId ? proj.characters.find((c) => c.id === charId) : null;
    $("charModalTitle").textContent = ch ? "인물 수정" : "인물 추가";
    $("charNameInput").value = ch ? ch.name : "";
    $("charColorInput").value = ch ? ch.color : "#eff6ff";
    $("charModal").classList.add("show");
  }

  function bindUi() {
    $("closeSidebarBtn").onclick = $("toggleSidebarBtn").onclick = () => {
      const sb = $("sidebar");
      if (window.innerWidth > 1100) sb.classList.toggle("desktop-closed");
      else sb.classList.toggle("mobile-open");
      setTimeout(updateScale, 280);
    };
    $("addProjectBtn").onclick = () => addProject();
    $("openSettingsBtn").onclick = () => $("settingsModal").classList.add("show");
    $("saveAllBtn").onclick = () => {
      snapshot();
      if (state.mode === "scenario") {
        document.querySelectorAll(".sce-panel.editing").forEach((el) => saveScenarioPanel(el));
      } else if (contiDomReadable()) {
        document.querySelectorAll(".panel").forEach((el) => {
          if (el.classList.contains("spread-export-clone")) return;
          if (el.querySelector(".save-btn")?.style.display === "none") return;
          const pageId = panelPageIdFromEl(el);
          const panel = findPanel(pageId, el.dataset.panelId);
          if (!panel) return;
          Object.assign(panel, readPanelDom(el), { isSaved: true });
          if (panel.spread && !findSpreadPair(pageId)) {
            panel.spread = false;
            toast("펼침 컷은 마주 보는 두 쪽이 있을 때 사용할 수 있습니다.", "error");
          }
          if (panel.spread) fitSpreadPanel(panel, pageId);
        });
      }
      persistLiveChapter({ sync: false });
      refreshEditorView(true);
      scheduleAutoSave();
      toast("저장했습니다.", "success");
    };
    $("dialogueBtn").onclick = () => { $("dialoguePanel").classList.add("open"); renderDialogueList(); };
    $("closeDialogueBtn").onclick = () => $("dialoguePanel").classList.remove("open");
    $("searchBtn").onclick = () => { persistLiveChapter(); $("searchPanel").classList.add("open"); $("searchInput").focus(); performSearch(); };
    $("closeSearchBtn").onclick = () => $("searchPanel").classList.remove("open");
    $("searchInput").oninput = performSearch;
    $("modeToggleBtn").onclick = () => setMode(state.mode === "conti" ? "scenario" : "conti");
    $("toggleMenuBtn").onclick = () => $("topMenu").classList.toggle("hidden");
    $("shortcutsHintBtn").onclick = () => $("shortcuts-hint").classList.toggle("visible");
    $("addPage1Btn").onclick = () => addPages(1);
    $("addPage2Btn").onclick = () => addPages(2);
    $("pageCountInput").onchange = (e) => setPageCount(e.target.value);
    $("firstPageSelect").onchange = () => { persistLiveChapter(); renderPages(); scheduleAutoSave(); };
    $("bindingSelect").onchange = () => { persistLiveChapter(); renderPages(); scheduleAutoSave(); };
    $("chkCutNumbers").onchange = (e) => { state.showCutNumbers = e.target.checked; updateCutNumbers(); };
    $("pagePresetSelect").onchange = (e) => {
      const v = e.target.value;
      if (v === "custom") return;
      setGlobalSize({ preset: v, ...PRESETS[v] });
    };
    const applyCustomSize = () => {
      setGlobalSize({ preset: "custom", w: unitToPx($("pageWidthInput").value), h: unitToPx($("pageHeightInput").value) });
    };
    $("pageWidthInput").onchange = applyCustomSize;
    $("pageHeightInput").onchange = applyCustomSize;
    $("pageUnitSelect").onchange = (e) => { state.unit = e.target.value; syncSizeInputs(); };
    $("chkScalePanels").onchange = (e) => { state.scalePanels = e.target.checked; };
    $("zoomInBtn").onclick = () => { state.zoom = "manual"; state.zoomValue = clamp(currentScale() + 0.1, 0.25, 2.5); updateScale(); };
    $("zoomOutBtn").onclick = () => { state.zoom = "manual"; state.zoomValue = clamp(currentScale() - 0.1, 0.25, 2.5); updateScale(); };
    $("zoomFitBtn").onclick = () => { state.zoom = "fit"; updateScale(); };
    $("exportDropdownBtn").onclick = () => $("exportDropdownPanel").classList.toggle("open");
    $("sceExportDropdownBtn").onclick = () => $("sceExportDropdownPanel").classList.toggle("open");
    $("exportHtmlBtn").onclick = () => {
      const html = viewerHtml($("chkEditMode").checked, $("chkCommentary").checked);
      download(`${currentProject().name}_${currentChapter().name}.html`, new Blob([html], { type: "text/html" }));
      $("exportDropdownPanel").classList.remove("open");
    };
    $("exportPdfBtn").onclick = () => exportPdf().catch((e) => { hideProgress(); toast("PDF 내보내기에 실패했습니다.", "error"); console.error(e); });
    $("exportWebpBtn").onclick = () => exportWebp().catch((e) => { hideProgress(); toast("이미지 내보내기에 실패했습니다.", "error"); console.error(e); });
    $("importEditHtmlBtn").onclick = () => $("importEditHtmlInput").click();
    $("importEditHtmlInput").onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      const text = await file.text();
      const doc = new DOMParser().parseFromString(text, "text/html");
      const raw = doc.getElementById("conti-data")?.textContent;
      if (!raw) return toast("편집 데이터가 없는 HTML입니다.", "error");
      snapshot();
      loadAll(JSON.parse(raw));
      e.target.value = "";
    };
    $("sceAddPageBtn").onclick = () => { readScenarioDom(); addPages(1); };
    $("sceCutNumCheck").onchange = () => $("sceBody").classList.toggle("show-cut-nums", $("sceCutNumCheck").checked);
    $("sceCutTypeCheck").onchange = () => $("sceBody").classList.toggle("hide-cut-types", !$("sceCutTypeCheck").checked);
    $("exportScenarioHtmlBtn").onclick = exportScenarioHtml;
    $("exportScenarioPdfBtn").onclick = () => window.print();
    $("themePicker").oninput = (e) => applyTheme(e.target.value);
    $("loadJsonBtn").onclick = () => $("loadJsonInput").click();
    $("loadJsonInput").onchange = async (e) => {
      const file = e.target.files[0]; if (!file) return;
      try { snapshot(); loadAll(JSON.parse(await file.text())); }
      catch { toast("잘못된 JSON입니다.", "error"); }
      e.target.value = "";
    };
    $("saveJsonBtn").onclick = () => download(`만화_통합데이터_${stamp()}.json`, new Blob([JSON.stringify(serializeAll(), null, 2)], { type: "application/json" }));
    $("clearSaveBtn").onclick = () => { localStorage.removeItem(STORAGE_KEY); toast("자동 저장 데이터를 삭제했습니다."); };
    $("sbiPickBtn").onclick = () => $("sbiFileInput").click();
    $("sbiFileInput").onchange = (e) => {
      const file = e.target.files[0]; if (!file) return;
      const reader = new FileReader();
      reader.onload = () => { state.sbi.src = reader.result; saveSbi(); };
      reader.readAsDataURL(file);
    };
    $("sbiClearBtn").onclick = () => { state.sbi.src = ""; saveSbi(); };
    $("sbiScaleDown").onclick = () => { state.sbi.scale = clamp(state.sbi.scale - 10, 20, 200); saveSbi(); };
    $("sbiScaleUp").onclick = () => { state.sbi.scale = clamp(state.sbi.scale + 10, 20, 200); saveSbi(); };
    document.querySelectorAll(".sbi-align-btn").forEach((btn) => btn.onclick = () => { state.sbi.align = btn.dataset.align; saveSbi(); });
    $("sbiSidebarImg").onclick = () => {
      if (!state.cheer.enabled || !state.cheer.messages.length) return;
      toast(state.cheer.messages[Math.floor(Math.random() * state.cheer.messages.length)]);
    };
    $("cheerToggle").onchange = (e) => { state.cheer.enabled = e.target.checked; localStorage.setItem(CHEER_KEY, JSON.stringify(state.cheer)); renderSbi(); };
    $("cheerMsgTextarea").oninput = (e) => {
      state.cheer.messages = e.target.value.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 20);
      localStorage.setItem(CHEER_KEY, JSON.stringify(state.cheer));
    };
    $("saveMemoBtn").onclick = () => {
      const proj = state.projects.find((p) => p.id === state.memoProjId);
      if (proj) proj.memo = $("projMemoTextarea").value;
      $("projMemoModal").classList.remove("show");
      scheduleAutoSave();
    };
    $("confirmCharBtn").onclick = () => {
      const proj = state.projects.find((p) => p.id === state.charEdit.projId);
      const name = $("charNameInput").value.trim();
      if (!name) return toast("이름을 입력하세요.", "error");
      if (state.charEdit.charId) {
        const ch = proj.characters.find((c) => c.id === state.charEdit.charId);
        ch.name = name; ch.color = $("charColorInput").value;
      } else proj.characters.push({ id: uid(), name, color: $("charColorInput").value });
      $("charModal").classList.remove("show");
      renderSidebar();
      refreshScenarioChars();
      scheduleAutoSave();
    };
    document.querySelectorAll("[data-close]").forEach((btn) => btn.onclick = () => $(btn.dataset.close).classList.remove("show"));
    document.addEventListener("click", (e) => {
      const menuBtn = e.target.closest("[data-proj-menu],[data-chap-menu]");
      document.querySelectorAll(".proj-dropdown").forEach((d) => { if (!menuBtn || !d.contains(e.target)) d.classList.remove("show"); });
      if (e.target.dataset.projMenu) {
        const menu = $("proj-menu-" + e.target.dataset.projMenu);
        const r = e.target.getBoundingClientRect();
        menu.style.top = r.bottom + 4 + "px"; menu.style.left = r.left + "px";
        menu.classList.add("show");
      }
      if (e.target.dataset.chapMenu) {
        const [pid, cid] = e.target.dataset.chapMenu.split(":");
        const menu = $(`chap-menu-${pid}-${cid}`);
        const r = e.target.getBoundingClientRect();
        menu.style.top = r.bottom + 4 + "px"; menu.style.left = r.left + "px";
        menu.classList.add("show");
      }
      if (e.target.dataset.addChap) addChapter(e.target.dataset.addChap);
      if (e.target.dataset.renameProj) {
        const proj = state.projects.find((p) => p.id === e.target.dataset.renameProj);
        const name = prompt("프로젝트 이름", proj.name);
        if (name) { proj.name = name; renderSidebar(); scheduleAutoSave(); }
      }
      if (e.target.dataset.memoProj) {
        const proj = state.projects.find((p) => p.id === e.target.dataset.memoProj);
        state.memoProjId = proj.id;
        $("projMemoTextarea").value = proj.memo || "";
        $("projMemoModal").classList.add("show");
      }
      if (e.target.dataset.delProj) {
        if (state.projects.length <= 1) return toast("마지막 프로젝트는 삭제할 수 없습니다.", "error");
        if (!confirm("프로젝트를 삭제할까요?")) return;
        state.projects = state.projects.filter((p) => p.id !== e.target.dataset.delProj);
        switchContext(state.projects[0].id, state.projects[0].chapters[0].id, true);
      }
      if (e.target.dataset.renameChap) {
        const [pid, cid] = e.target.dataset.renameChap.split(":");
        const chap = state.projects.find((p) => p.id === pid).chapters.find((c) => c.id === cid);
        const name = prompt("화 이름", chap.name);
        if (name) { chap.name = name; renderSidebar(); $("current-chapter-title").textContent = `— ${currentProject().name} / ${chap.name}`; }
      }
      if (e.target.dataset.delChap) {
        const [pid, cid] = e.target.dataset.delChap.split(":");
        const proj = state.projects.find((p) => p.id === pid);
        if (proj.chapters.length <= 1) return toast("마지막 화는 삭제할 수 없습니다.", "error");
        if (!confirm("이 화를 삭제할까요?")) return;
        proj.chapters = proj.chapters.filter((c) => c.id !== cid);
        switchContext(proj.id, proj.chapters[0].id, true);
      }
      if (e.target.dataset.editChar) {
        const [pid, cid] = e.target.dataset.editChar.split(":");
        openCharModal(pid, cid);
      }
      if (e.target.dataset.delChar) {
        const [pid, cid] = e.target.dataset.delChar.split(":");
        const proj = state.projects.find((p) => p.id === pid);
        proj.characters = proj.characters.filter((c) => c.id !== cid);
        renderSidebar();
        refreshScenarioChars();
      }
    });
    document.addEventListener("change", (e) => {
      if (e.target.dataset.projPreset) {
        const proj = state.projects.find((p) => p.id === e.target.dataset.projPreset);
        const v = e.target.value;
        snapshot();
        if (v === "global") proj.pageSize = null;
        else if (v === "custom") proj.pageSize = { preset: "custom", w: proj.pageSize?.w || effectiveSize().w, h: proj.pageSize?.h || effectiveSize().h };
        else proj.pageSize = { preset: v, ...PRESETS[v] };
        if (proj.id === state.activeProjId) { applySizeVars(); renderPages(); }
        renderSidebar();
        scheduleAutoSave();
      }
      if (e.target.dataset.projW || e.target.dataset.projH) {
        const id = e.target.dataset.projW || e.target.dataset.projH;
        const proj = state.projects.find((p) => p.id === id);
        if (!proj.pageSize) proj.pageSize = { preset: "custom", ...effectiveSize() };
        proj.pageSize.w = clamp(Number(document.querySelector(`[data-proj-w="${id}"]`).value) || proj.pageSize.w, MIN_W, MAX_W);
        proj.pageSize.h = clamp(Number(document.querySelector(`[data-proj-h="${id}"]`).value) || proj.pageSize.h, MIN_H, MAX_H);
        proj.pageSize.preset = detectPreset(proj.pageSize.w, proj.pageSize.h);
        if (proj.id === state.activeProjId) { applySizeVars(); renderPages(); }
        scheduleAutoSave();
      }
      if (e.target.dataset.projBind) {
        const proj = state.projects.find((p) => p.id === e.target.dataset.projBind);
        proj.binding = e.target.value === "global" ? null : e.target.value;
        if (proj.id === state.activeProjId) {
          if (proj.binding) $("bindingSelect").value = proj.binding;
          renderPages();
        }
        renderSidebar();
      }
    });
    window.addEventListener("resize", () => {
      updateScale();
      if (state.mode === "conti") renderPages();
    });
    document.addEventListener("keydown", (e) => {
      const tag = e.target.tagName;
      const inInput = ["INPUT", "TEXTAREA", "SELECT"].includes(tag);
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.shiftKey && e.code === "KeyZ") { e.preventDefault(); redo(); return; }
      if (ctrl && e.code === "KeyZ" && !inInput) { e.preventDefault(); undo(); return; }
      if (ctrl && e.code === "KeyS") { e.preventDefault(); $("saveAllBtn").click(); return; }
      if (ctrl && e.code === "KeyF") { e.preventDefault(); $("searchBtn").click(); return; }
      if (ctrl && e.shiftKey && e.code === "KeyS") { e.preventDefault(); $("exportHtmlBtn").click(); return; }
      if (ctrl && e.code === "KeyC" && !inInput && state.activePanel) {
        e.preventDefault();
        copySelectedCut(state.activePanel.pageId, state.activePanel.panelId);
        return;
      }
      if (ctrl && e.code === "KeyX" && !inInput && state.activePanel) {
        e.preventDefault();
        const panel = findPanel(state.activePanel.pageId, state.activePanel.panelId);
        if (!panel) return;
        state.copied = { data: clonePanel(panel), cut: true, from: { ...state.activePanel } };
        toast("컷을 잘라냈습니다.");
        return;
      }
      if (ctrl && e.code === "KeyV" && !inInput && state.copied) {
        e.preventDefault();
        pasteCut(state.lastPageId || state.activePanel?.pageId);
        return;
      }
      if (inInput) return;
      if (e.key === "Escape") {
        $("searchPanel").classList.remove("open");
        $("dialoguePanel").classList.remove("open");
        document.querySelectorAll(".modal-overlay").forEach((m) => m.classList.remove("show"));
        $("shortcuts-hint").classList.remove("visible");
      }
      if (e.key === "?") $("shortcuts-hint").classList.toggle("visible");
      if (e.code === "Tab") {
        e.preventDefault();
        addPanel(state.lastPageId || state.pages[state.pages.length - 1].id);
      }
      if (e.code === "Delete" && state.activePanel && confirm("선택된 컷을 삭제할까요?")) {
        removePanel(state.activePanel.pageId, state.activePanel.panelId);
      }
      if (e.code === "ArrowUp" || e.code === "ArrowDown") {
        e.preventDefault();
        if (state.mode === "scenario") {
          const dir = e.code === "ArrowDown" ? 1 : -1;
          if (e.altKey && e.shiftKey && state.lastPageId) {
            readScenarioDom();
            movePage(state.lastPageId, dir);
            return;
          }
          if (e.altKey && state.activePanel) {
            moveScenarioPanel(state.activePanel.pageId, state.activePanel.panelId, dir);
            return;
          }
          selectAdjacentScenarioPanel(dir);
          return;
        }
        const ids = state.pages.map((p) => p.id);
        let i = Math.max(0, ids.indexOf(state.lastPageId));
        i = clamp(i + (e.code === "ArrowDown" ? 1 : -1), 0, ids.length - 1);
        state.lastPageId = ids[i];
        document.querySelector(`.page-wrapper[data-page-id="${ids[i]}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
  }

  function init() {
    bindUi();
    try { state.sbi = { src: "", scale: 100, align: "center", ...JSON.parse(localStorage.getItem(SBI_KEY) || "{}") }; } catch {}
    try { state.cheer = { enabled: false, messages: ["오늘도 한 컷씩!"], ...JSON.parse(localStorage.getItem(CHEER_KEY) || "{}") }; } catch {}
    const theme = localStorage.getItem(THEME_KEY);
    if (theme) applyTheme(theme);
    renderSbi();
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try { loadAll(JSON.parse(saved), true); }
      catch { addProject(); }
    } else addProject();
    applySizeVars();
  }

  init();
})();

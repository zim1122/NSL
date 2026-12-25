(function () {
  "use strict";

  const D = (window.KHAIRUL_MATH_DATA = window.KHAIRUL_MATH_DATA || { chapters: {} });
  const $ = (s) => document.querySelector(s);

  const view = $("#view");
  const tree = $("#tree");
  const sb = $("#sidebar");
  const bd = $("#backdrop");
  const si = $("#globalSearchInput");
  const clearSearchBtn = $("#clearSearchBtn");
  const dd = $("#searchDropdown");
  const searchList = $("#searchResultsList");
  const searchCount = $("#searchResultCount");
  const tocFilter = $("#tocFilter");
  const toTopBtn = $("#toTop");
  const lb = $("#lightbox");
  const lbBody = $("#lbBody");
  const lbCaption = $("#lbCaption");

  const M = D.manifest;
  const T = M.totals;
  const chapters = M.chapters || [];
  const loadedScripts = {};
  const expandedChapters = new Set();
  let cur = { view: "home", id: null };
  let activeSearchFilter = "all";
  let lastPageRendered = null;

  const esc = (s) =>
    s == null
      ? ""
      : String(s)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;")
          .replace(/'/g, "&#39;");

  const bnDigits = (n) => String(n).replace(/\d/g, (d) => "০১২৩৪৫৬৭৮৯"[d]);
  const chLabel = (c) => (c.chapter_num === 0 ? c.title : c.chapter_num + ". " + c.title);

  // Offline brace-balanced math typography parser (\frac{a}{b}, \sqrt{x}, \sqrt[n]{x})
  function readBraceGroup(str, start) {
    let i = start;
    while (i < str.length && str[i] === " ") i++;
    if (i >= str.length || str[i] !== "{") return null;
    let depth = 0;
    const innerStart = i + 1;
    for (let j = i; j < str.length; j++) {
      if (str[j] === "{") depth++;
      else if (str[j] === "}") {
        depth--;
        if (depth === 0) {
          return { content: str.slice(innerStart, j), end: j + 1 };
        }
      }
    }
    return null;
  }

  function renderMathRaw(raw) {
    let out = "";
    let i = 0;
    while (i < raw.length) {
      if (raw.startsWith("\\frac", i)) {
        const g1 = readBraceGroup(raw, i + 5);
        if (g1) {
          const g2 = readBraceGroup(raw, g1.end);
          if (g2) {
            out +=
              '<span class="m-frac"><span class="m-num">' +
              renderMathRaw(g1.content) +
              '</span><span class="m-den">' +
              renderMathRaw(g2.content) +
              "</span></span>";
            i = g2.end;
            continue;
          }
        }
      } else if (raw.startsWith("\\sqrt", i)) {
        let pos = i + 5;
        let idxHtml = "";
        while (pos < raw.length && raw[pos] === " ") pos++;
        if (pos < raw.length && raw[pos] === "[") {
          const closeBr = raw.indexOf("]", pos + 1);
          if (closeBr > pos) {
            idxHtml = '<sup class="m-sqrt-idx">' + renderMathRaw(raw.slice(pos + 1, closeBr)) + "</sup>";
            pos = closeBr + 1;
          }
        }
        const g = readBraceGroup(raw, pos);
        if (g) {
          out +=
            '<span class="m-sqrt">' +
            idxHtml +
            '<span class="m-sqrt-sign">&radic;</span><span class="m-radicand">' +
            renderMathRaw(g.content) +
            "</span></span>";
          i = g.end;
          continue;
        }
      }
      out += raw[i];
      i++;
    }
    return out;
  }

  function nl(s) {
    if (s == null) return "";
    const escaped = esc(s);
    return renderMathRaw(escaped).replace(/\n/g, "<br>");
  }

  function formatNote(s) {
    if (s == null) return "";
    const escaped = esc(s);
    const mathed = renderMathRaw(escaped);
    return mathed
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*\n]+)\*/g, "<em>$1</em>");
  }

  // Clean duplicate display prefixes ONLY at render time (never mutating stored verbatim text)
  function cleanExplPrefix(raw) {
    let t = String(raw || "").trim();
    t = t.replace(/^(?:☞\s*)?(?:লিখিত\s+সমাধান|সমাধান|ব্যাখ্যা)\s*[:ঃ]\s*(?:(?:লিখিত\s+সমাধান|সমাধান|ব্যাখ্যা)\s*[:ঃ]\s*)+/u, (m) => {
      return m.includes("ব্যাখ্যা") ? "ব্যাখ্যা: " : "সমাধান: ";
    });
    return t;
  }

  function formatExplHtml(raw) {
    const cleaned = cleanExplPrefix(raw);
    const hasLead = /^(?:☞\s*)?(?:লিখিত\s+সমাধান|সমাধান|ব্যাখ্যা|Hints)\s*[:ঃ]/iu.test(cleaned);
    const rendered = nl(cleaned).replace(
      /^((?:☞\s*)?(?:লিখিত\s+সমাধান|সমাধান|ব্যাখ্যা|Hints)\s*[:ঃ])/iu,
      "<strong>$1</strong>"
    );
    return (hasLead ? "" : "<strong>সমাধান:</strong> ") + rendered;
  }

  function pref(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch (_) {}
    return null;
  }

  // Persistent Per-Question Solved Tracking (localStorage)
  const SOLVED_KEY = "km_solved_v1";
  let solvedMap = {};
  try {
    const rawSolved = localStorage.getItem(SOLVED_KEY);
    if (rawSolved) {
      const parsed = JSON.parse(rawSolved);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        solvedMap = parsed;
      }
    }
  } catch (_) {
    solvedMap = {};
  }

  function saveSolved() {
    try {
      localStorage.setItem(SOLVED_KEY, JSON.stringify(solvedMap));
    } catch (_) {}
  }

  function isSolved(qid) {
    return Boolean(qid && solvedMap[qid]);
  }

  let pyqIdToCh = null;
  function getPyqChapterMap() {
    if (pyqIdToCh) return pyqIdToCh;
    pyqIdToCh = {};
    const byTarget = (D.pyq && D.pyq.byTargetId) || {};
    Object.keys(byTarget).forEach((tid) => {
      (byTarget[tid] || []).forEach((item) => {
        if (item && item.id && item.chapter_id) pyqIdToCh[item.id] = item.chapter_id;
      });
    });
    return pyqIdToCh;
  }

  function countSolvedForChapter(cid) {
    if (!cid) return 0;
    const prefix = cid + "-q";
    const pyqMap = getPyqChapterMap();
    let count = 0;
    Object.keys(solvedMap).forEach((qid) => {
      if (!solvedMap[qid]) return;
      if (qid.startsWith(prefix) || pyqMap[qid] === cid) count += 1;
    });
    return count;
  }

  function updateChapterSolvedBadge() {
    const badge = $("#chSolvedBadge");
    if (!badge) return;
    const cards = view.querySelectorAll(".q-card[data-qid]");
    const total = cards.length;
    const solved = view.querySelectorAll(".q-card.is-solved[data-qid]").length;
    badge.textContent = "✓ Solved: " + solved + " / " + total;
  }

  function setCardSolved(card, solved) {
    const qid = card && card.dataset.qid;
    if (!qid) return;
    if (solved) solvedMap[qid] = 1;
    else delete solvedMap[qid];
    saveSolved();
    card.classList.toggle("is-solved", solved);
    const badge = card.querySelector(".solved-badge");
    if (badge) badge.classList.toggle("hidden", !solved);
    const btn = card.querySelector('[data-q-action="toggle-solved"]');
    if (btn) {
      btn.classList.toggle("active", solved);
      btn.textContent = solved ? "✓ Solved" : "Mark Solved";
    }
    updateChapterSolvedBadge();
  }

  // Theme & Layer Toggles
  function applyTheme(t) {
    document.documentElement.dataset.theme = t;
    const sun = $("#themeIconSun");
    const moon = $("#themeIconMoon");
    if (sun && moon) {
      sun.classList.toggle("hidden", t !== "dark");
      moon.classList.toggle("hidden", t === "dark");
    }
    pref("km_theme", t);
  }

  function applyFlag(btn, cls, key, labelEl, on) {
    document.body.classList.toggle(cls, !on);
    btn.classList.toggle("active", on);
    if (labelEl) labelEl.textContent = on ? "ON" : "OFF";
    pref(key, on ? "on" : "off");
  }

  const prefersDark =
    window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  applyTheme(pref("km_theme") || (prefersDark ? "dark" : "light"));

  const suppBtn = $("#toggleSuppBtn");
  const tricksBtn = $("#toggleTricksBtn");
  applyFlag(suppBtn, "no-supp", "km_supp", $("#suppStateLabel"), pref("km_supp") !== "off");
  applyFlag(tricksBtn, "no-tricks", "km_tricks", $("#tricksStateLabel"), pref("km_tricks") !== "off");

  suppBtn.onclick = () =>
    applyFlag(suppBtn, "no-supp", "km_supp", $("#suppStateLabel"), document.body.classList.contains("no-supp"));
  tricksBtn.onclick = () =>
    applyFlag(tricksBtn, "no-tricks", "km_tricks", $("#tricksStateLabel"), document.body.classList.contains("no-tricks"));
  $("#themeBtn").onclick = () =>
    applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");

  function setSidebar(open) {
    sb.classList.toggle("open", open);
    bd.classList.toggle("hidden", !open);
  }
  $("#sidebarToggleBtn").onclick = () => setSidebar(!sb.classList.contains("open"));
  bd.onclick = () => setSidebar(false);

  // Lazy Script Loader (100% file:// & GitHub Pages compatible — ZERO network fetch calls)
  function loadCh(id) {
    if (D.chapters[id]) return Promise.resolve(D.chapters[id]);
    if (loadedScripts[id]) return loadedScripts[id];
    loadedScripts[id] = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "data/" + encodeURIComponent(id) + ".js";
      s.onload = () => (D.chapters[id] ? res(D.chapters[id]) : rej(new Error("Missing payload: " + id)));
      s.onerror = () => rej(new Error("Failed to load data/" + id + ".js"));
      document.body.appendChild(s);
    });
    return loadedScripts[id];
  }

  // Helpers
  function starsHtml(s) {
    const n = (s || "").replace(/[^*]/g, "").length;
    return n ? '<span class="stars" title="Importance rating">' + "★".repeat(Math.min(n, 5)) + "</span>" : "";
  }

  function pgBadge(p, b) {
    if (!p) return "";
    return '<span class="pg-badge muted">PDF p.' + esc(p) + (b ? " • Book p." + esc(b) : "") + "</span>";
  }

  // Explicit Unicode MCQ answer key parser (supports Bengali ক-ঙ & English a-e; NEVER uses JS \b)
  const VALID_KEYS = new Set(["ক", "খ", "গ", "ঘ", "ঙ", "a", "b", "c", "d", "e"]);
  function parseAnswerKeys(ansStr) {
    const keys = new Set();
    if (!ansStr) return keys;
    const raw = String(ansStr).trim().toLowerCase();
    if (!raw) return keys;
    if (raw.length === 1 && VALID_KEYS.has(raw)) {
      keys.add(raw);
      return keys;
    }
    const tokens = raw.split(/[\s,\/;:()\[\]\-–—.+&|]+/).filter(Boolean);
    tokens.forEach((tok) => {
      if (VALID_KEYS.has(tok)) keys.add(tok);
    });
    if (keys.size === 0) {
      for (const ch of raw) {
        if (VALID_KEYS.has(ch) && ch >= "ক" && ch <= "ঙ") keys.add(ch);
      }
    }
    return keys;
  }

  // Sidebar Tree (chapters + topics + subtopics)
  function renderTree(filterQuery) {
    const q = (filterQuery || "").trim().toLowerCase();
    let html = "";
    let lastPart = "";
    chapters.forEach((c) => {
      const chText = chLabel(c).toLowerCase();
      const chEn = (c.title_en || "").toLowerCase();
      const pTitle = (c.part_title || "").toLowerCase();
      const chMatch = !q || chText.includes(q) || chEn.includes(q) || pTitle.includes(q);

      const matchingTopics = [];
      (c.topics || []).forEach((t) => {
        const tMatch = !q || t.title.toLowerCase().includes(q);
        const subMatches = (t.subtopics || []).filter((s) => !q || s.title.toLowerCase().includes(q));
        if (chMatch || tMatch || subMatches.length > 0) {
          matchingTopics.push({
            topic: t,
            subs: q && !chMatch && !tMatch ? subMatches : t.subtopics || [],
          });
        }
      });

      if (q && !chMatch && matchingTopics.length === 0) return;

      if (c.part_id !== lastPart) {
        html += '<div class="part-h"><span>' + esc(c.part_title) + "</span></div>";
        lastPart = c.part_id;
      }

      const open = Boolean(q) || expandedChapters.has(c.chapter_id) || cur.id === c.chapter_id;
      const isAct = cur.view === "ch" && cur.id === c.chapter_id;

      html +=
        '<div class="toc-ch-row">' +
        '<button type="button" class="toc-expand-btn" data-tg="' +
        esc(c.chapter_id) +
        '" aria-label="Expand topics">' +
        (open ? "&#9662;" : "&#9656;") +
        "</button>" +
        '<a href="#' +
        esc(c.chapter_id) +
        '" class="toc-ch-link' +
        (isAct ? " active" : "") +
        '"><span>' +
        esc(chLabel(c)) +
        '</span><span class="toc-page-pill">p.' +
        esc(c.pdf_page_range) +
        "</span></a></div>";

      if (open && matchingTopics.length > 0) {
        html += '<div class="toc-topics-list">';
        matchingTopics.forEach(({ topic, subs }) => {
          html +=
            '<a href="#' +
            esc(c.chapter_id + "/" + topic.id) +
            '" class="toc-topic-link"><span>' +
            esc(topic.title) +
            '</span><span class="toc-page-pill">p.' +
            esc(topic.pdf_page) +
            "</span></a>";
          subs.forEach((s) => {
            html +=
              '<a href="#' +
              esc(c.chapter_id + "/" + s.id) +
              '" class="toc-subtopic-link"><span>↳ ' +
              esc(s.title) +
              '</span><span class="toc-page-pill">p.' +
              esc(s.pdf_page) +
              "</span></a>";
          });
        });
        html += "</div>";
      }
    });

    tree.innerHTML = html || '<div class="search-empty">কোনো মিল খুঁজে পাওয়া যায়নি।</div>';

    document.querySelectorAll(".nav-home-link").forEach((a) => {
      a.classList.toggle("active", a.dataset.nav === cur.view);
    });
  }

  tree.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tg]");
    if (!b) return;
    const id = b.dataset.tg;
    expandedChapters.has(id) ? expandedChapters.delete(id) : expandedChapters.add(id);
    renderTree(tocFilter.value);
  });
  tocFilter.addEventListener("input", () => renderTree(tocFilter.value));

  // Additive Layer Renderers
  function renderSupp(bnText, enText) {
    if (!bnText && !enText) return "";
    return (
      '<div class="supp-box">' +
      "<h5>সহায়ক ধারণা • Supplementary Concept Note (মূল বইয়ের অতিরিক্ত)</h5>" +
      (bnText ? '<div class="preserve-lines">' + formatNote(bnText) + "</div>" : "") +
      (enText ? '<div class="supp-en preserve-lines">' + formatNote(enText) + "</div>" : "") +
      "</div>"
    );
  }

  function renderUpdated(u) {
    if (!u || !u.text_bn) return "";
    return (
      '<div class="upd-box">' +
      "<h5>হালনাগাদ তথ্য • Updated Note (" +
      esc(u.as_of || "2026") +
      ") — বইয়ের মূল তথ্য অপরিবর্তিত</h5>" +
      '<div class="preserve-lines">' +
      formatNote(u.text_bn) +
      "</div>" +
      (u.text_en ? '<div class="supp-en preserve-lines">' + formatNote(u.text_en) + "</div>" : "") +
      "</div>"
    );
  }

  function renderTricks(targetId) {
    const arr = (D.tricks && D.tricks.byTargetId && D.tricks.byTargetId[targetId]) || [];
    return arr
      .map(
        (t) =>
          '<div class="trick-box" id="' +
          esc(t.id) +
          '">' +
          "<h5>শর্টকাট সূত্র ও কৌশল • Math Shortcut &amp; Trick</h5>" +
          "<div><strong>" +
          esc(t.title_bn) +
          '</strong></div><div class="trick-code">' +
          nl(t.mnemonic) +
          '</div><div class="preserve-lines">' +
          nl(t.breakdown_bn) +
          "</div>" +
          (t.updated_note
            ? '<div class="upd-box" style="margin-top:.45rem"><h5>হালনাগাদ নোট • Extra Tip</h5>' +
              nl(t.updated_note) +
              "</div>"
            : "") +
          "</div>"
      )
      .join("");
  }

  function renderVisuals(targetId) {
    const arr = (D.visuals && D.visuals.byTargetId && D.visuals.byTargetId[targetId]) || [];
    return arr
      .map((v) => {
        const s = String(v.svg || "");
        if (!s.trim().startsWith("<svg") || /<script/i.test(s)) return "";
        return (
          '<div class="vis-card" id="' +
          esc(v.id) +
          '" data-zoom="svg" data-caption="' +
          esc(v.title + (v.subtitle_en ? " — " + v.subtitle_en : "")) +
          '">' +
          '<div class="vis-card-head">' +
          '<span class="vis-card-title">' +
          esc(v.title) +
          '</span><span class="vis-zoom-hint">Click to zoom ⤢</span>' +
          "</div>" +
          s +
          "</div>"
        );
      })
      .join("");
  }

  const PYQ_CAT = {
    bcs: { label: "BCS", cls: "pyq-card-bcs", order: 0 },
    bb: { label: "Bangladesh Bank", cls: "pyq-card-bb", order: 1 },
    other_bank: { label: "Other Bank", cls: "pyq-card-other_bank", order: 2 },
    govt: { label: "Govt Job", cls: "pyq-card-govt", order: 3 },
  };

  function renderQuestionCard(q, extraClass, metaHeaderHtml, anchorId) {
    const qid = anchorId || q.uid || "";
    const solved = isSolved(qid);
    const hasOpts = q.options && q.options.length > 0;
    const ansKeys = hasOpts ? parseAnswerKeys(q.answer) : new Set();
    const noAns = !q.answer || !String(q.answer).trim();
    const optsHtml = hasOpts
      ? '<div class="opts-grid">' +
        q.options
          .map((o) => {
            const k = String(o.key || "").trim().toLowerCase();
            const isOk = ansKeys.has(k);
            return (
              '<button type="button" class="opt-btn" data-opt-key="' +
              esc(k) +
              '" data-is-correct="' +
              (isOk ? "true" : "false") +
              '">' +
              "<strong>" +
              esc(o.key) +
              ")</strong><span>" +
              nl(o.text) +
              "</span></button>"
            );
          })
          .join("") +
        "</div>"
      : "";

    const sourcesHtml =
      !metaHeaderHtml && q.exam_sources && q.exam_sources.length > 0
        ? '<div class="q-sources">' +
          q.exam_sources.map((s) => '<span class="q-source-tag">' + esc(s) + "</span>").join("") +
          "</div>"
        : "";

    const ansBadgeHtml = noAns
      ? '<span class="ans-badge missing">উত্তর: — বইয়ে মুদ্রিত নেই / স্ক্যানে অস্পষ্ট</span>'
      : '<span class="ans-badge">উত্তর (Ans): ' + nl(q.answer) + "</span>" +
        (q.answer_source ? '<span class="ans-src-pill">সূত্র: ' + esc(q.answer_source) + "</span>" : "");

    return (
      '<div class="q-card ' +
      (extraClass || "") +
      (solved ? " is-solved" : "") +
      '"' +
      (anchorId ? ' id="' + esc(anchorId) + '"' : "") +
      (qid ? ' data-qid="' + esc(qid) + '"' : "") +
      ' data-has-ans="' +
      (noAns ? "false" : "true") +
      '">' +
      (metaHeaderHtml || "") +
      '<div class="q-top-row"><div>' +
      (q.number ? '<span class="q-num">' + esc(q.number) + ".</span>" : "") +
      (q.prompts || []).map(nl).join("<br>") +
      '</div><span class="solved-badge' +
      (solved ? "" : " hidden") +
      '">✓ Solved</span></div>' +
      sourcesHtml +
      optsHtml +
      '<div class="q-actions">' +
      '<button type="button" class="small-btn" data-q-action="reveal">Show Answer</button>' +
      '<button type="button" class="small-btn" data-q-action="reset">Hide / Reset</button>' +
      (qid
        ? '<button type="button" class="small-btn solve-toggle-btn' +
          (solved ? " active" : "") +
          '" data-q-action="toggle-solved">' +
          (solved ? "✓ Solved" : "Mark Solved") +
          "</button>"
        : "") +
      "</div>" +
      '<div class="ans-panel">' +
      ansBadgeHtml +
      (q.handwritten_note ? '<div class="src-line">Scan note: ' + esc(q.handwritten_note) + "</div>" : "") +
      (q.book_explanation ? '<div class="expl-box">' + formatExplHtml(q.book_explanation) + "</div>" : "") +
      (q.supp_explanation
        ? '<div class="supp-box supp-expl"><h5>সহায়ক সমাধান • বইয়ের অতিরিক্ত (Supplementary Solution &amp; Shortcut)</h5>' +
          '<div class="preserve-lines">' + formatNote(q.supp_explanation) + "</div></div>"
        : "") +
      "</div></div>"
    );
  }

  const IMP_LABELS = {
    high: "★★★ High Yield",
    medium: "★★ Medium Yield",
    standard: "★ Standard",
  };

  function renderChapterAnalysis(cid) {
    const chAn = D.analysis && D.analysis.chapters && D.analysis.chapters[cid];
    if (!chAn || (!chAn.trend_bn && !chAn.pyq_total)) return "";
    const pc = chAn.pyq_by_category || {};
    const breakdown = [];
    if (pc.bcs) breakdown.push('<span class="pyq-legend-item bcs">BCS: ' + pc.bcs + "</span>");
    if (pc.bb) breakdown.push('<span class="pyq-legend-item bb">Bangladesh Bank: ' + pc.bb + "</span>");
    if (pc.other_bank) breakdown.push('<span class="pyq-legend-item other_bank">Other Bank: ' + pc.other_bank + "</span>");
    if (pc.govt) breakdown.push('<span class="pyq-legend-item govt">Govt Job: ' + pc.govt + "</span>");
    const hy = (chAn.high_yield_topics || [])
      .map((x) => '<span class="exam-tag-pill">' + esc(x) + "</span>")
      .join("");
    return (
      '<section class="analysis-box chapter-analysis-box">' +
      '<div class="analysis-head">' +
      '<span class="analysis-title">২০১৮–২০২৬ সকল চাকরির পরীক্ষার প্রবণতা ও বিশ্লেষণ (Chapter Exam Trend Analysis)</span>' +
      (chAn.pyq_total ? '<span class="pg-badge">' + chAn.pyq_total + " Recent PYQs</span>" : "") +
      "</div>" +
      (chAn.trend_bn ? '<div class="preserve-lines">' + formatNote(chAn.trend_bn) + "</div>" : "") +
      (chAn.exam_focus_bn
        ? '<div class="src-line" style="margin-top:.32rem"><strong>পরীক্ষার ফোকাস:</strong> ' + formatNote(chAn.exam_focus_bn) + "</div>"
        : "") +
      (hy ? '<div class="exam-tags-row" style="margin-top:.4rem">' + hy + "</div>" : "") +
      (breakdown.length ? '<div class="ch-pyq-breakdown">' + breakdown.join("") + "</div>" : "") +
      "</section>"
    );
  }

  function renderTopicAnalysis(tid) {
    const ta = D.analysis && D.analysis.topics && D.analysis.topics[tid];
    if (!ta) return "";
    const imp = ta.importance || "medium";
    const tags = (ta.exam_tags || [])
      .map((tg) => '<span class="exam-tag-pill">' + esc(tg) + "</span>")
      .join("");
    const focus = (ta.focus_points_bn || []).length
      ? '<ul class="focus-list">' + ta.focus_points_bn.map((fp) => "<li>" + formatNote(fp) + "</li>").join("") + "</ul>"
      : "";
    return (
      '<div class="analysis-box">' +
      '<div class="analysis-head">' +
      '<span class="analysis-title">২০১৮–২০২৬ পরীক্ষার বিশ্লেষণ</span>' +
      '<span class="imp-badge imp-' + esc(imp) + '">' + esc(IMP_LABELS[imp] || imp) + "</span>" +
      (ta.pyq_count ? '<span class="pg-badge muted">' + ta.pyq_count + " PYQ</span>" : "") +
      (ta.book_questions ? '<span class="pg-badge muted">' + ta.book_questions + " Book Qs</span>" : "") +
      "</div>" +
      (tags ? '<div class="exam-tags-row">' + tags + "</div>" : "") +
      '<div class="preserve-lines">' + formatNote(ta.trend_bn) + "</div>" +
      focus +
      "</div>"
    );
  }

  function renderPyqSection(targetId, atTopicStart) {
    const raw = (D.pyq && D.pyq.byTargetId && D.pyq.byTargetId[targetId]) || [];
    if (!raw.length) return "";
    const items = raw.slice().sort((a, b) => {
      const yd = (b.year || 0) - (a.year || 0);
      if (yd !== 0) return yd;
      const oa = (PYQ_CAT[a.category] || { order: 9 }).order;
      const ob = (PYQ_CAT[b.category] || { order: 9 }).order;
      return oa - ob;
    });

    const cards = items
      .map((item, idx) => {
        const cm = PYQ_CAT[item.category] || PYQ_CAT.govt;
        const metaBar =
          '<div class="pyq-meta-bar">' +
          '<span class="pyq-cat-pill">' +
          esc(cm.label) +
          "</span>" +
          '<span class="pyq-exam-badge">' +
          esc(item.exam_name) +
          (item.year ? " • " + esc(item.year) : "") +
          "</span>" +
          (item.exam_date && String(item.exam_date) !== String(item.year)
            ? '<span class="pyq-date-pill">' + esc(item.exam_date) + "</span>"
            : "") +
          (item.verified === false
            ? '<span class="pyq-unverified-badge" title="' +
              esc(item.unverified_note || "Source attribution requires verification") +
              '">Unverified Source/Year</span>'
            : "") +
          "</div>";
        return renderQuestionCard(
          {
            number: "PYQ-" + (idx + 1),
            prompts: [item.prompt],
            options: item.options,
            answer: item.answer,
            book_explanation: item.explanation_bn,
          },
          cm.cls,
          metaBar,
          item.id
        );
      })
      .join("");

    const openAttr = atTopicStart && items.length <= 3 ? " open" : "";
    return (
      '<details class="pyq-section' +
      (atTopicStart ? " topic-top-pyq" : "") +
      '" id="pyq-sec-' +
      esc(targetId) +
      '"' +
      openAttr +
      ">" +
      "<summary><span>২০১৮–২০২৬ চাকরি পরীক্ষার প্রশ্নোত্তর (সকল চাকরির পরীক্ষা)</span>" +
      '<span class="pg-badge">' +
      items.length +
      (items.length === 1 ? " Question" : " Questions") +
      "</span></summary>" +
      '<div class="pyq-section-body">' +
      '<div class="pyq-legend">' +
      '<span class="pyq-legend-item bcs">BCS</span>' +
      '<span class="pyq-legend-item bb">Bangladesh Bank</span>' +
      '<span class="pyq-legend-item other_bank">Other Bank</span>' +
      '<span class="pyq-legend-item govt">Govt Job</span>' +
      "</div>" +
      cards +
      "</div></details>"
    );
  }

  function renderBlock(b) {
    const t = b.type;
    switch (t) {
      case "part_banner":
        return '<h3 class="hd">' + esc(b.title) + (b.subtitle ? " — " + esc(b.subtitle) : "") + "</h3>";
      case "chapter_heading":
        return (
          '<div class="blk content-box guidance"><strong>' +
          (b.number ? "অধ্যায় " + esc(b.number) + " — " : "") +
          esc(b.title || "") +
          "</strong>" +
          (b.syllabus ? "<br>" + nl(b.syllabus) : "") +
          "</div>"
        );
      case "topic_heading":
        return '<div class="hd">' + nl(b.title) + starsHtml(b.stars) + "</div>";
      case "subtopic_heading":
        return '<div class="hd sub">' + nl(b.title) + starsHtml(b.stars) + "</div>";
      case "guidance_box":
      case "fact_box":
      case "note":
      case "paragraph": {
        const items = (b.items || []).length
          ? "<ul>" + b.items.map((i) => "<li>" + nl(i) + "</li>").join("") + "</ul>"
          : "";
        const cls = t === "guidance_box" ? "guidance" : t === "note" ? "note-box" : "";
        return (
          '<div class="blk content-box ' +
          cls +
          '">' +
          (b.label || b.title
            ? "<strong>" + esc(b.label || b.title) + (b.original_text ? " " : "") + "</strong>"
            : "") +
          (b.original_text ? nl(b.original_text) : "") +
          items +
          "</div>"
        );
      }
      case "bullet_list":
        return (
          '<div class="blk">' +
          (b.title ? "<strong>" + esc(b.title) + "</strong>" : "") +
          "<ul>" +
          (b.items || []).map((i) => "<li>" + nl(i) + "</li>").join("") +
          "</ul></div>"
        );
      case "table": {
        const thead =
          (b.headers || []).length > 0
            ? "<thead><tr>" + b.headers.map((x) => "<th>" + nl(x) + "</th>").join("") + "</tr></thead>"
            : "";
        const tbody =
          "<tbody>" +
          (b.rows || [])
            .map((r) => "<tr>" + (Array.isArray(r) ? r : [r]).map((c) => "<td>" + nl(c) + "</td>").join("") + "</tr>")
            .join("") +
          "</tbody>";
        return (
          '<div class="blk">' +
          (b.caption ? '<div class="table-caption">' + nl(b.caption) + "</div>" : "") +
          '<div class="table-scroll"><table>' +
          thead +
          tbody +
          "</table></div>" +
          (b.footnote ? '<div class="src-line">' + nl(b.footnote) + "</div>" : "") +
          "</div>"
        );
      }
      case "figure":
        return (
          '<figure class="book-fig"><img loading="lazy" src="' +
          esc(b.fig_src) +
          '" alt="' +
          esc(b.fig_alt || b.caption || "Book figure") +
          '" data-zoom="img" data-caption="' +
          esc(b.caption || b.fig_alt || "") +
          '" />' +
          (b.caption ? "<figcaption>" + nl(b.caption) + "</figcaption>" : "") +
          "</figure>"
        );
      case "question_group":
        return (
          '<div class="blk">' +
          (b.section_label ? '<div class="hd">' + nl(b.section_label) + "</div>" : "") +
          (b.questions || []).map((q) => renderQuestionCard(q)).join("") +
          "</div>"
        );
      case "unreadable_notice":
        return (
          '<div class="notice-box"><strong>Legibility notice (' +
          esc(b.location || "scan") +
          "):</strong> " +
          esc(b.reason || "") +
          (b.partial_text ? "<br>Legible: " + nl(b.partial_text) : "") +
          "</div>"
        );
      default:
        return '<div class="blk">' + nl(JSON.stringify(b)) + "</div>";
    }
  }

  function renderBlocks(bs) {
    return bs
      .map((b) => {
        let marker = "";
        if (b.pdf_page && b.pdf_page !== lastPageRendered) {
          lastPageRendered = b.pdf_page;
          marker =
            '<div class="page-marker" id="pdf-page-' +
            esc(b.pdf_page) +
            '">PDF Page ' +
            esc(b.pdf_page) +
            " • Book Page " +
            esc(b.book_page || "—") +
            "</div>";
        }
        return marker + renderBlock(b);
      })
      .join("");
  }

  function renderTopic(t) {
    const subs = (t.subtopics || [])
      .map(
        (s) =>
          '<div class="subtopic-block" id="' +
          esc(s.id) +
          '"><div class="hd sub">▸ ' +
          nl(s.title) +
          starsHtml(s.stars) +
          pgBadge(s.pdf_page, s.book_page) +
          "</div>" +
          renderTopicAnalysis(s.id) +
          renderPyqSection(s.id, true) +
          renderBlocks(s.blocks) +
          renderVisuals(s.id) +
          renderTricks(s.id) +
          "</div>"
      )
      .join("");

    return (
      '<details class="topic" id="' +
      esc(t.id) +
      '" open><summary>' +
      nl(t.title) +
      starsHtml(t.stars) +
      pgBadge(t.pdf_page, t.book_page) +
      '</summary><div class="topic-body">' +
      renderTopicAnalysis(t.id) +
      renderPyqSection(t.id, true) +
      renderSupp(t.supplementary_bn, t.supplementary_en) +
      renderUpdated(t.updated_note) +
      renderBlocks(t.blocks) +
      subs +
      renderVisuals(t.id) +
      renderTricks(t.id) +
      "</div></details>"
    );
  }

  // Views
  function renderHome(tab) {
    const activeTab = tab || "all";
    const parts = [["all", "সব অধ্যায় (" + chapters.length + ")"]].concat(
      M.parts.filter((p) => p.part_id !== "part0").map((p) => [p.part_id, p.title])
    );

    const stats = [
      [T.pages_processed + " / " + T.total_pdf_pages, "PDF Pages Processed"],
      [T.chapters_count + " (+1 in Index)", "Chapters in PDF"],
      [(T.topics_count + T.subtopics_count).toLocaleString(), "Topics & Subtopics"],
      [T.tables_count.toLocaleString(), "Tables & Key Boxes"],
      [T.questions_count.toLocaleString() + " (100% Expl.)", "Book Questions"],
      [T.figures_count + " + " + (T.visuals_count || 0), "Book Figs + Inline SVGs"],
      [T.tricks_count || 0, "Shortcuts & Tricks"],
      [T.pyq_count || 0, "2018–2026 Job PYQs"],
    ];

    const filtered = chapters.filter((c) => activeTab === "all" || c.part_id === activeTab);

    const totalSolved = Object.keys(solvedMap).filter((k) => solvedMap[k]).length;

    view.innerHTML =
      '<section class="hero-card">' +
      '<img class="hero-cover" src="assets/book-figures/cover.jpg" alt="Khairul Basic Math Cover" data-zoom="img" data-caption="Khairul\'s BASIC MATH — 7th Edition" />' +
      '<div class="hero-body">' +
      '<h1 class="hero-title">' +
      esc(M.book.title) +
      (totalSolved > 0 ? ' <span class="solved-badge">✓ ' + totalSolved + " Solved</span>" : "") +
      "</h1>" +
      '<p class="hero-meta">' +
      esc(M.book.subtitle) +
      " • <strong>" +
      esc(M.book.author) +
      "</strong> • " +
      esc(M.book.publisher) +
      " • " +
      esc(M.book.edition) +
      "</p>" +
      '<div class="stats-grid">' +
      stats
        .map(
          ([v, l]) =>
            '<div class="stat-card"><b>' + esc(v) + "</b><span>" + esc(l) + "</span></div>"
        )
        .join("") +
      "</div>" +
      '<div class="scope-note-box"><strong>Completeness Note:</strong> ' +
      esc(M.book.scope_note) +
      " মোট <strong>" +
      esc(T.supp_explanations_count || 0) +
      "টি অতিরিক্ত সহায়ক সমাধান</strong> (মূল বইয়ের " +
      esc(T.book_explanations_count || 0) +
      "টিসহ মোট ১০০% = " +
      esc(T.questions_count) +
      "টি সমাধানসহ), <strong>" +
      esc(T.analyzed_topics_count || 0) +
      "টি টপিকের ২০১৮–২০২৬ বিশ্লেষণ</strong>, <strong>" +
      esc(T.supplementary_notes || 0) +
      "টি সহায়ক ধারণা</strong>, <strong>" +
      esc(T.tricks_count || 0) +
      "টি শর্টকাট ও কৌশল</strong>, <strong>" +
      esc(T.visuals_count || 0) +
      "টি থিম-অ্যাওয়ার SVG চিত্র</strong> এবং <strong>" +
      esc(T.pyq_count || 0) +
      "টি ২০১৮–২০২৬ চাকরি পরীক্ষার PYQ</strong> প্রতিটি টপিকের শুরুতে যুক্ত করা হয়েছে — মূল বইয়ের কোনো পাঠ্য, ছক, চিত্র বা প্রশ্ন পরিবর্তন করা হয়নি।" +
      "</div></div></section>" +
      '<div class="tabs-bar">' +
      parts
        .map(
          ([pid, lbl]) =>
            '<button type="button" class="pill-btn' +
            (pid === activeTab ? " active" : "") +
            '" data-tab="' +
            esc(pid) +
            '">' +
            esc(lbl) +
            "</button>"
        )
        .join("") +
      "</div>" +
      '<div class="chapter-grid">' +
      filtered
        .map((c) => {
          const st = c.stats || {};
          const pills = [];
          if (st.questions) pills.push('<span class="mini-pill">' + st.questions + " Qs</span>");
          if (st.tables) pills.push('<span class="mini-pill">' + st.tables + " Tables</span>");
          if (st.figures) pills.push('<span class="mini-pill">' + st.figures + " Figs</span>");
          if (st.visuals) pills.push('<span class="mini-pill vis">' + st.visuals + " SVG</span>");
          if (st.tricks) pills.push('<span class="mini-pill trick">' + st.tricks + " Tricks</span>");
          const solvedCh = countSolvedForChapter(c.chapter_id);
          if (st.pyqs) pills.push('<span class="mini-pill pyq">+' + st.pyqs + " PYQ</span>");
          if (solvedCh > 0) pills.push('<span class="mini-pill solved">✓ ' + solvedCh + " Solved</span>");
          return (
            '<a class="chapter-card" href="#' +
            esc(c.chapter_id) +
            '">' +
            '<span class="chapter-card-meta">' +
            esc(c.part_title) +
            " • " +
            esc(c.book_chapter) +
            "</span>" +
            '<span class="chapter-card-title">' +
            esc(chLabel(c)) +
            "</span>" +
            '<span class="chapter-card-en">' +
            esc(c.title_en) +
            "</span>" +
            '<span class="chapter-card-pages">PDF pp. ' +
            esc(c.pdf_page_range) +
            " • Book pp. " +
            esc(c.book_pages) +
            "</span>" +
            '<div class="card-badges">' +
            pills.join("") +
            "</div></a>"
          );
        })
        .join("") +
      "</div>";
  }

  function renderFullIndex() {
    const missingCh = M.missing_from_pdf || [];
    view.innerHTML =
      '<div class="ch-head">' +
      '<h1 class="ch-title">Full 47-Chapter Book Index</h1>' +
      "<p>এই ১,০০০ পৃষ্ঠার PDF-এ বইয়ের প্রচ্ছদ, সূচিপত্র (PDF pp. 1–11) এবং <strong>অধ্যায় ০১–৪৬</strong> (Book pp. 1–994, PDF pp. 12–1000) ১০০% অন্তর্ভুক্ত রয়েছে। " +
      esc(M.omitted_toc_pages || "") +
      "</p></div>" +
      M.parts
        .map((p) => {
          const rows = chapters
            .filter((c) => c.part_id === p.part_id)
            .map((c) => {
              const st = c.stats || {};
              return (
                "<tr><td>" +
                esc(c.book_chapter) +
                '</td><td><a href="#' +
                esc(c.chapter_id) +
                '"><strong>' +
                esc(chLabel(c)) +
                "</strong></a><br><small>" +
                esc(c.title_en) +
                "</small></td><td>" +
                esc(c.book_pages) +
                "</td><td>" +
                esc(c.pdf_page_range) +
                "</td><td>" +
                (st.questions || 0) +
                "</td><td>" +
                (st.figures || 0) +
                "</td><td>" +
                (st.pyqs || 0) +
                '</td><td><span class="mini-pill upd">In PDF</span></td></tr>'
              );
            })
            .join("");
          const extraRows = missingCh
            .filter((mc) => mc.part_id === p.part_id)
            .map(
              (mc) =>
                "<tr><td>" +
                esc(mc.book_chapter) +
                "</td><td><strong>" +
                esc(mc.chapter_num + ". " + mc.title) +
                "</strong><br><small>" +
                esc(mc.title_en) +
                "</small></td><td>" +
                esc(mc.book_pages) +
                '</td><td>—</td><td>—</td><td>—</td><td>—</td><td><span class="mini-pill miss">Beyond PDF p.1000</span></td></tr>'
            )
            .join("");
          return (
            '<div class="ch-head"><h2>' +
            esc(p.title) +
            " • " +
            esc(p.title_en) +
            '</h2><div class="table-scroll"><table><thead><tr>' +
            "<th>Book Section</th><th>Chapter</th><th>Book pp.</th><th>PDF pp.</th><th>Qs</th><th>Figs</th><th>+PYQ</th><th>Status</th>" +
            "</tr></thead><tbody>" +
            rows +
            extraRows +
            "</tbody></table></div></div>"
          );
        })
        .join("");
  }

  function renderCoverage() {
    const C = D.coverage;
    const summaryStats = [
      [T.pages_processed + " / " + T.total_pdf_pages, "Pages Processed"],
      [C.missing_pdf_pages.length, "Missing PDF Pages"],
      [T.tables_count, "Tables"],
      [T.figures_count + " + " + (T.visuals_count || 0), "Figures + SVGs"],
      [T.questions_count + " (100% Expl.)", "Book Questions"],
      [T.supplementary_notes || 0, "Extra Concept Notes"],
      [T.tricks_count || 0, "Shortcuts / Tricks"],
      [T.unreadable_notices_count, "Legibility Notices"],
    ];

    const legNotices = (C.scan_and_incomplete_notices || []).filter((n) => n.type === "unreadable_notice");
    const scanNotes = (C.scan_and_incomplete_notices || []).filter((n) => n.type === "scan_note");
    const pageGaps = C.printed_page_discontinuities || [];

    view.innerHTML =
      '<div class="ch-head">' +
      '<h1 class="ch-title">PDF Coverage &amp; Scan Report</h1>' +
      '<div class="stats-grid">' +
      summaryStats
        .map(([v, l]) => '<div class="stat-card"><b>' + esc(v) + "</b><span>" + esc(l) + "</span></div>")
        .join("") +
      '</div><div class="scope-note-box">' +
      esc(C.incomplete_book_notice || "") +
      "</div></div>" +
      (pageGaps.length
        ? '<div class="ch-head"><h2>Printed Book Page Scan Jumps &amp; Duplicates (' +
          pageGaps.length +
          ')</h2><div class="table-scroll"><table><thead><tr><th>Transition</th><th>Detail</th></tr></thead><tbody>' +
          pageGaps.map((g) => "<tr><td>" + esc(g.location) + "</td><td>" + esc(g.detail) + "</td></tr>").join("") +
          "</tbody></table></div></div>"
        : "") +
      '<div class="ch-head"><h2>Chapter-by-Chapter Audit</h2><div class="table-scroll"><table><thead><tr>' +
      "<th>Chapter</th><th>PDF pp.</th><th>Book pp.</th><th>T+S</th><th>Tables</th><th>Figs</th><th>Qs</th><th>Tricks</th><th>SVGs</th><th>+PYQ</th><th>Notices</th>" +
      "</tr></thead><tbody>" +
      C.chapters
        .map(
          (c) =>
            '<tr><td><a href="#' +
            esc(c.chapter_id) +
            '">' +
            esc(c.title) +
            "</a></td><td>" +
            esc(c.pdf_page_range) +
            "</td><td>" +
            esc(c.book_pages) +
            "</td><td>" +
            (c.topics + c.subtopics) +
            "</td><td>" +
            c.tables +
            "</td><td>" +
            c.figures +
            "</td><td>" +
            c.questions +
            "</td><td>" +
            (c.tricks || 0) +
            "</td><td>" +
            (c.visuals || 0) +
            "</td><td>" +
            (c.pyqs || 0) +
            "</td><td>" +
            c.unreadable_notices +
            "</td></tr>"
        )
        .join("") +
      "</tbody></table></div></div>" +
      '<div class="ch-head"><h2>Legibility Notices (' +
      legNotices.length +
      ")</h2>" +
      (legNotices.length
        ? legNotices
            .map(
              (n) =>
                '<div class="notice-box"><strong>PDF p.' +
                esc(n.pdf_page) +
                " (Book p." +
                esc(n.book_page) +
                "):</strong> " +
                esc(n.text) +
                "</div>"
            )
            .join("")
        : "<p>No unreadable blocks flagged.</p>") +
      "<details style='margin-top:.85rem'><summary><strong>All Scan Notes (" +
      bnDigits(scanNotes.length) +
      " / " +
      scanNotes.length +
      ")</strong></summary><div class='table-scroll' style='margin-top:.5rem'><table><thead><tr><th>PDF Page</th><th>Note</th></tr></thead><tbody>" +
      scanNotes.map((n) => "<tr><td>p." + esc(n.pdf_page) + "</td><td>" + esc(n.text) + "</td></tr>").join("") +
      "</tbody></table></div></details></div>";
  }

  async function renderChapter(id, anchor) {
    const meta = chapters.find((c) => c.chapter_id === id);
    if (!meta) {
      renderHome();
      return;
    }
    view.innerHTML = '<div class="loading-state">Loading chapter ' + esc(chLabel(meta)) + "…</div>";
    try {
      const ch = await loadCh(id);
      lastPageRendered = null;
      const idx = chapters.indexOf(meta);
      const pv = chapters[idx - 1];
      const nx = chapters[idx + 1];
      const st = ch.stats || {};

      view.innerHTML =
        '<header class="ch-head">' +
        '<div><span class="pg-badge">' +
        esc(ch.part_title) +
        '</span><span class="pg-badge muted">PDF pp. ' +
        esc(ch.pdf_page_range) +
        " • Book pp. " +
        esc(ch.book_pages) +
        '</span><span class="pg-badge muted">' +
        (st.questions || 0) +
        " Qs • " +
        (st.tables || 0) +
        " Tables • " +
        (st.figures || 0) +
        " Figs" +
        (st.visuals ? " • " + st.visuals + " SVGs" : "") +
        (st.tricks ? " • " + st.tricks + " Tricks" : "") +
        (st.pyqs ? " • +" + st.pyqs + " PYQ" : "") +
        '</span><span class="pg-badge solved-progress-badge" id="chSolvedBadge"></span></div>' +
        '<h1 class="ch-title">' +
        esc(chLabel(ch)) +
        '</h1><div class="ch-subtitle">' +
        esc(ch.title_en) +
        '</div><div class="ch-controls">' +
        '<button type="button" class="small-btn" id="exA">Expand All Topics</button>' +
        '<button type="button" class="small-btn" id="coA">Collapse All</button>' +
        '<button type="button" class="small-btn" id="shA">Show All Answers</button>' +
        '<button type="button" class="small-btn" id="hiA">Hide All Answers</button>' +
        "</div></header>" +
        renderChapterAnalysis(id) +
        renderPyqSection(id, false) +
        renderVisuals(id) +
        renderTricks(id) +
        ch.topics.map(renderTopic).join("") +
        '<nav class="pg-nav">' +
        (pv ? '<a href="#' + esc(pv.chapter_id) + '">← ' + esc(chLabel(pv)) + "</a>" : "<span></span>") +
        (nx ? '<a href="#' + esc(nx.chapter_id) + '">' + esc(chLabel(nx)) + " →</a>" : "") +
        "</nav>";

      updateChapterSolvedBadge();

      if (anchor) {
        requestAnimationFrame(() => {
          const el = document.getElementById(anchor);
          if (el) {
            const topicDet = el.closest("details.topic");
            if (topicDet) topicDet.open = true;
            const pyqDet = el.closest("details.pyq-section");
            if (pyqDet) pyqDet.open = true;
            if (el.tagName === "DETAILS") el.open = true;
            el.scrollIntoView({ behavior: "smooth", block: "start" });
            el.classList.remove("flash-target");
            void el.offsetWidth;
            el.classList.add("flash-target");
          }
        });
      } else {
        scrollTo(0, 0);
      }
    } catch (e) {
      view.innerHTML = '<div class="notice-box">Error loading chapter: ' + esc(e.message) + "</div>";
    }
  }

  function route() {
    const raw = (location.hash || "#home").slice(1);
    const parts = raw.split("/");
    const a = parts[0] || "home";
    const b = parts[1] || null;
    setSidebar(false);

    if (a === "home") {
      cur = { view: "home", id: null };
      renderTree(tocFilter.value);
      renderHome();
      scrollTo(0, 0);
    } else if (a === "full-index") {
      cur = { view: "full-index", id: null };
      renderTree(tocFilter.value);
      renderFullIndex();
      scrollTo(0, 0);
    } else if (a === "coverage") {
      cur = { view: "coverage", id: null };
      renderTree(tocFilter.value);
      renderCoverage();
      scrollTo(0, 0);
    } else {
      cur = { view: "ch", id: a };
      expandedChapters.add(a);
      renderTree(tocFilter.value);
      renderChapter(a, b);
    }
  }
  addEventListener("hashchange", route);

  // Global Delegated Click Interactions
  document.addEventListener("click", (e) => {
    const t = e.target;
    let x;

    if ((x = t.closest("[data-tab]"))) {
      renderHome(x.dataset.tab);
      return;
    }

    if ((x = t.closest(".opt-btn"))) {
      const card = x.closest(".q-card");
      const hasAns = card.dataset.hasAns === "true";
      card.querySelectorAll(".opt-btn").forEach((o) => {
        o.classList.remove("ok", "bad");
        if (hasAns) {
          if (o.dataset.isCorrect === "true") o.classList.add("ok");
          else if (o === x) o.classList.add("bad");
        }
      });
      card.classList.add("rev");
      if (hasAns ? x.dataset.isCorrect === "true" : true) {
        setCardSolved(card, true);
      }
      return;
    }

    if ((x = t.closest("[data-q-action]"))) {
      const card = x.closest(".q-card");
      if (x.dataset.qAction === "reveal") {
        card.classList.add("rev");
        card.querySelectorAll(".opt-btn").forEach((o) => {
          if (o.dataset.isCorrect === "true") o.classList.add("ok");
        });
      } else if (x.dataset.qAction === "toggle-solved") {
        setCardSolved(card, !card.classList.contains("is-solved"));
      } else {
        card.classList.remove("rev");
        card.querySelectorAll(".opt-btn").forEach((o) => o.classList.remove("ok", "bad"));
      }
      return;
    }

    if (t.id === "exA") document.querySelectorAll("details.topic, details.pyq-section").forEach((d) => (d.open = true));
    if (t.id === "coA") document.querySelectorAll("details.topic, details.pyq-section").forEach((d) => (d.open = false));
    if (t.id === "shA") {
      document.querySelectorAll(".q-card").forEach((q) => {
        q.classList.add("rev");
        q.querySelectorAll(".opt-btn").forEach((o) => {
          if (o.dataset.isCorrect === "true") o.classList.add("ok");
        });
      });
    }
    if (t.id === "hiA") {
      document.querySelectorAll(".q-card").forEach((q) => {
        q.classList.remove("rev");
        q.querySelectorAll(".opt-btn").forEach((o) => o.classList.remove("ok", "bad"));
      });
    }

    if ((x = t.closest("[data-zoom]"))) {
      const mode = x.dataset.zoom;
      if (mode === "img") {
        lbBody.innerHTML = '<img src="' + esc(x.src) + '" alt="' + esc(x.alt || "") + '" />';
      } else {
        const svgEl = x.querySelector("svg");
        lbBody.innerHTML = svgEl ? svgEl.outerHTML : x.outerHTML;
      }
      lbCaption.textContent = x.dataset.caption || "";
      lb.classList.remove("hidden");
      return;
    }

    if (t.id === "lbClose" || t.id === "lightbox") {
      lb.classList.add("hidden");
      return;
    }

    if ((x = t.closest("[data-sf]"))) {
      activeSearchFilter = x.dataset.sf;
      document.querySelectorAll(".sf-pill").forEach((p) => p.classList.toggle("active", p === x));
      runSearch(si.value);
      return;
    }

    if (!t.closest(".header-search-wrap")) {
      dd.classList.add("hidden");
    }
  });

  // Global Search with Filter Pills & <mark> Keyword Highlighting
  function highlightText(text, query) {
    const safeText = esc(text);
    const trimmed = query.trim();
    if (!trimmed) return safeText;
    const escapedQ = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    try {
      return safeText.replace(new RegExp("(" + escapedQ + ")", "gi"), "<mark>$1</mark>");
    } catch (_) {
      return safeText;
    }
  }

  const KIND_LABELS = {
    book: "Book",
    mcq: "MCQ",
    trick: "Trick",
    visual: "SVG",
    pyq: "PYQ",
  };

  function runSearch(rawQuery) {
    const q = (rawQuery || "").trim();
    clearSearchBtn.classList.toggle("hidden", q.length === 0);
    if (q.length < 2) {
      dd.classList.add("hidden");
      return;
    }
    const ql = q.toLowerCase();
    const hits = [];
    const index = D.searchIndex || [];
    for (let i = 0; i < index.length; i++) {
      const e = index[i];
      const kind = e.k || "book";
      if (activeSearchFilter !== "all" && kind !== activeSearchFilter) continue;
      const tl = (e.t || "").toLowerCase();
      const xl = (e.x || "").toLowerCase();
      const inTitle = tl.includes(ql);
      const pos = xl.indexOf(ql);
      if (inTitle || pos >= 0) {
        hits.push({
          e,
          kind,
          pos,
          score: (inTitle ? 25 : 0) + (pos >= 0 ? 5 : 0) + (kind === "pyq" || kind === "trick" ? 2 : 0),
        });
      }
    }
    hits.sort((a, b) => b.score - a.score);
    searchCount.textContent = hits.length + (hits.length === 1 ? " hit" : " hits");

    searchList.innerHTML =
      hits
        .slice(0, 45)
        .map(({ e, kind, pos }) => {
          const snippet =
            pos >= 0
              ? (pos > 35 ? "…" : "") + e.x.slice(Math.max(0, pos - 35), pos + 115) + (pos + 115 < e.x.length ? "…" : "")
              : e.x.slice(0, 125) + (e.x.length > 125 ? "…" : "");
          const meta = chapters.find((c) => c.chapter_id === e.c);
          return (
            '<button type="button" class="search-result-item" data-go="' +
            esc(e.c + "/" + e.a) +
            '">' +
            '<div class="search-result-meta"><span>' +
            esc(meta ? chLabel(meta) : e.c) +
            (e.p ? " • PDF p." + esc(e.p) : "") +
            '</span><span class="sr-kind sr-kind-' +
            esc(kind) +
            '">' +
            esc(KIND_LABELS[kind] || kind) +
            "</span></div>" +
            '<div class="search-result-title">' +
            highlightText(e.t, q) +
            "</div>" +
            '<div class="search-result-snippet">' +
            highlightText(snippet, q) +
            "</div></button>"
          );
        })
        .join("") || '<div class="search-empty">এই ফিল্টারে কোনো ফলাফল পাওয়া যায়নি।</div>';

    dd.classList.remove("hidden");
  }

  si.addEventListener("input", () => runSearch(si.value));
  si.addEventListener("focus", () => {
    if (si.value.trim().length >= 2) dd.classList.remove("hidden");
  });
  clearSearchBtn.onclick = () => {
    si.value = "";
    clearSearchBtn.classList.add("hidden");
    dd.classList.add("hidden");
    si.focus();
  };
  searchList.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-go]");
    if (!btn) return;
    dd.classList.add("hidden");
    const targetHash = "#" + btn.dataset.go;
    if (location.hash === targetHash) route();
    else location.hash = targetHash;
  });

  // Keyboard Shortcuts
  document.addEventListener("keydown", (e) => {
    const tag = (document.activeElement && document.activeElement.tagName) || "";
    if ((e.key === "/" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k")) && !/INPUT|TEXTAREA/.test(tag)) {
      e.preventDefault();
      si.focus();
      si.select();
    }
    if (e.key === "Escape") {
      dd.classList.add("hidden");
      lb.classList.add("hidden");
      setSidebar(false);
    }
  });

  // Back to Top
  addEventListener("scroll", () => toTopBtn.classList.toggle("hidden", scrollY < 450));
  toTopBtn.onclick = () => scrollTo({ top: 0, behavior: "smooth" });

  route();
})();

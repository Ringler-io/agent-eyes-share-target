(function () {
  "use strict";

  const COLLECTION = "reels";
  const SHARE_KEYS = ["url", "text", "title"];
  const DENVER = "America/Denver";
  const MAX_NOTE = 280;

  const GOALS = {
    decide: "Help me decide",
    inspiration: "Inspiration",
    recreate: "Recreate it",
  };

  const DECISIONS = {
    build: "Build it",
    recreate: "Recreate it",
    skip: "Skip it",
  };

  const FREEBIE_KINDS = {
    pdf: "PDF",
    mcp: "MCP link",
    link: "Link",
    url: "Link",
    other: "Freebie",
  };

  const STATUS_ALIASES = {
    queued: "queued",
    waiting: "queued",
    pending: "queued",
    new: "queued",
    watching: "watching",
    watch: "watching",
    inspecting: "watching",
    reading: "watching",
    watching_reel: "watching",
    commented: "commented",
    comment_posted: "commented",
    trigger_commented: "commented",
    trigger_found: "commented",
    no_trigger: "no_trigger",
    no_trigger_word: "no_trigger",
    quiet: "no_trigger",
    skipped_comment: "no_trigger",
    freebie: "freebie",
    freebie_received: "freebie",
    got_freebie: "freebie",
    ready: "ready",
    ready_for_review: "ready",
    ready_for_call: "ready",
    done: "ready",
    complete: "ready",
    completed: "ready",
    blocked: "blocked",
    error: "blocked",
    failed: "blocked",
    needs_attention: "blocked",
  };

  const STATUS_META = {
    queued: { label: "Waiting for agent", tone: "queued" },
    watching: { label: "Watching Reel", tone: "watching" },
    commented: { label: "Trigger commented", tone: "commented" },
    no_trigger: { label: "No trigger word", tone: "quiet" },
    freebie: { label: "Freebie received", tone: "freebie" },
    ready: { label: "Ready for your call", tone: "ready" },
    blocked: { label: "Needs a look", tone: "blocked" },
  };

  function makeFormatter(options) {
    try {
      return new Intl.DateTimeFormat("en-US", Object.assign({}, options, { timeZone: DENVER }));
    } catch (err) {
      return new Intl.DateTimeFormat("en-US", options);
    }
  }

  const fmtTime = makeFormatter({ hour: "numeric", minute: "2-digit" });
  const fmtDayKey = makeFormatter({ year: "numeric", month: "2-digit", day: "2-digit" });
  const fmtMonthDay = makeFormatter({ month: "short", day: "numeric" });
  const fmtMonthDayYear = makeFormatter({ month: "short", day: "numeric", year: "numeric" });

  const state = {
    ready: false,
    records: [],
    pendingLocal: [],
    pendingRaw: 0,
    pendingKnown: false,
    pending: 0,
    loadError: "",
    submitting: false,
    savingDecisionId: null,
    receipt: null,
    refreshTimer: null,
    installPrompt: null,
    toastTimer: null,
    lastRefreshAt: 0,
  };

  const els = {};

  function $(id) {
    return document.getElementById(id);
  }

  function str(value) {
    return value == null ? "" : String(value);
  }

  function humanize(value) {
    const text = str(value).trim().replace(/[_-]+/g, " ");
    if (!text) return "";
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function yesNo(value) {
    const v = str(value).trim().toLowerCase();
    if (v === "yes" || v === "true" || v === "1") return "yes";
    if (v === "no" || v === "false" || v === "0") return "no";
    return "";
  }

  function normalizeGoal(value) {
    const g = str(value).trim().toLowerCase();
    return GOALS[g] ? g : "decide";
  }

  function goalLabel(value) {
    const g = str(value).trim().toLowerCase();
    if (!g) return GOALS.decide;
    return GOALS[g] || humanize(g);
  }

  function normalizeDecision(value) {
    const d = str(value).trim().toLowerCase();
    return DECISIONS[d] ? d : "";
  }

  function decisionLabel(value) {
    const d = normalizeDecision(value);
    return d ? DECISIONS[d] : "";
  }

  function normalizeStatus(value) {
    const raw = str(value).trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (!raw) return "queued";
    return STATUS_ALIASES[raw] || raw;
  }

  function statusFor(value) {
    const key = normalizeStatus(value);
    return STATUS_META[key] || { label: humanize(key) || "In progress", tone: "quiet" };
  }

  function safeHttpUrl(value) {
    const raw = str(value).trim();
    if (!raw) return "";
    try {
      const u = new URL(raw);
      if (u.protocol === "http:" || u.protocol === "https:") return u.href;
    } catch (err) {
      /* not a URL */
    }
    return "";
  }

  function normalizeReelUrl(raw) {
    let s = str(raw).trim();
    s = s.replace(/^[<("'\u201c]+/, "").replace(/[>)"'\u201d.,;!]+$/, "");
    if (!s) return { ok: false, error: "Paste a Reel link first." };

    if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) {
      if (/^(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\//i.test(s)) {
        s = "https://" + s;
      } else {
        return { ok: false, error: "That doesn\u2019t look like a link. Paste the full Reel link from Instagram." };
      }
    }

    let u;
    try {
      u = new URL(s);
    } catch (err) {
      return { ok: false, error: "That doesn\u2019t look like a link. Paste the full Reel link from Instagram." };
    }

    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return { ok: false, error: "That link type isn\u2019t supported. Paste the Reel link from Instagram." };
    }

    const host = u.hostname.toLowerCase();
    const isInstagram = host === "instagram.com" || host.endsWith(".instagram.com");
    const isShort = host === "instagr.am" || host.endsWith(".instagr.am");
    if (!isInstagram && !isShort) {
      return { ok: false, error: "That isn\u2019t an Instagram link. Share or paste the Reel from Instagram." };
    }

    let path = u.pathname.replace(/\/{2,}/g, "/");
    if (!path || path === "/") {
      return { ok: false, error: "That\u2019s Instagram\u2019s home page, not a Reel. Open the Reel and share it again." };
    }
    if (!path.endsWith("/")) path += "/";

    const clean = "https://www.instagram.com" + path;
    const key = path.replace(/\/+$/, "").toLowerCase();
    const isReel = /^\/(?:[^/]+\/)?(?:reels?|p)\//i.test(path);
    return { ok: true, url: clean, key: key, isReel: isReel };
  }

  function canonicalKey(raw) {
    const norm = normalizeReelUrl(raw);
    return norm.ok ? norm.key : "";
  }

  function firstUrl(raw) {
    const s = str(raw).trim();
    const match = s.match(/https?:\/\/[^\s<>"'\u201c\u201d]+/i);
    return match ? match[0].replace(/[),.;!?]+$/, "") : s;
  }

  function extractUrlFromText(text) {
    const s = str(text);
    const instagramMatches = s.match(/(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|instagr\.am)\/[^\s<>"'\u201c\u201d]+/gi) || [];
    for (let i = 0; i < instagramMatches.length; i += 1) {
      const candidate = instagramMatches[i].replace(/[),.;!?]+$/, "");
      const norm = normalizeReelUrl(candidate);
      if (norm.ok) return candidate;
    }
    const any = s.match(/https?:\/\/[^\s<>"'\u201c\u201d]+/i);
    return any ? any[0].replace(/[),.;!?]+$/, "") : "";
  }

  function prettyUrl(raw) {
    const safe = safeHttpUrl(raw);
    if (!safe) return str(raw) || "Link unavailable";
    try {
      const u = new URL(safe);
      const host = u.hostname.replace(/^www\./, "");
      let path = u.pathname.replace(/\/+$/, "");
      if (path.length > 28) path = path.slice(0, 27) + "\u2026";
      return host + path;
    } catch (err) {
      return safe;
    }
  }

  function reelLabel(raw) {
    const norm = normalizeReelUrl(raw);
    if (norm.ok) return norm.isReel ? "Instagram Reel" : "Instagram link";
    return "Reel link";
  }

  function parseDate(value) {
    if (value == null || value === "") return null;
    if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
    if (typeof value === "number") {
      const ms = value < 1e12 ? value * 1000 : value;
      const d = new Date(ms);
      return isNaN(d.getTime()) ? null : d;
    }
    const s = String(value).trim();
    if (!s) return null;
    if (/^\d+(?:\.\d+)?$/.test(s)) {
      const n = Number(s);
      const ms = n < 1e12 ? n * 1000 : n;
      const d = new Date(ms);
      return isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(s);
    return isNaN(d.getTime()) ? null : d;
  }

  function denverDayKey(date) {
    const parts = fmtDayKey.formatToParts(date);
    let year = "";
    let month = "";
    let day = "";
    for (let i = 0; i < parts.length; i += 1) {
      if (parts[i].type === "year") year = parts[i].value;
      if (parts[i].type === "month") month = parts[i].value;
      if (parts[i].type === "day") day = parts[i].value;
    }
    return year + "-" + month + "-" + day;
  }

  function formatWhen(value) {
    const d = parseDate(value);
    if (!d) return "";
    const now = new Date();
    const key = denverDayKey(d);
    const today = denverDayKey(now);
    const yesterday = denverDayKey(new Date(now.getTime() - 86400000));
    const time = fmtTime.format(d);
    if (key === today) return "Today, " + time;
    if (key === yesterday) return "Yesterday, " + time;
    const sameYear = key.slice(0, 4) === today.slice(0, 4);
    return (sameYear ? fmtMonthDay : fmtMonthDayYear).format(d) + ", " + time;
  }

  function dateValue(value) {
    const d = parseDate(value);
    return d ? d.getTime() : 0;
  }

  function friendlyError(err, fallback) {
    const raw = err && (typeof err === "string" ? err : err.message || err.error);
    if (typeof raw === "string" && raw.trim() && !/failed to fetch|networkerror|load failed|network request failed|fetch failed|offline/i.test(raw)) {
      return raw.trim();
    }
    return fallback;
  }

  function showToast(message, duration) {
    if (!els.toast) return;
    window.clearTimeout(state.toastTimer);
    els.toast.textContent = message;
    els.toast.classList.add("is-visible");
    state.toastTimer = window.setTimeout(function () {
      els.toast.classList.remove("is-visible");
    }, typeof duration === "number" ? duration : 3400);
  }

  /* ---------- Screens ---------- */

  function showGate(mode) {
    els.boot.hidden = true;
    els.appShell.hidden = true;
    els.syncPill.hidden = true;
    els.gate.hidden = false;

    if (mode === "error") {
      els.gateEyebrow.textContent = "Connection hiccup";
      els.gateTitle.textContent = "Couldn\u2019t open your queue.";
      els.gateCopy.textContent = "Agent Eyes couldn\u2019t reach its crew service. Check your connection and try again.";
      els.gateSmall.textContent = "Your handoffs are safe.";
      els.gateRetry.hidden = false;
    } else {
      els.gateEyebrow.textContent = "Crew only";
      els.gateTitle.textContent = "This one\u2019s for Gil\u2019s crew.";
      els.gateCopy.textContent = "Agent Eyes keeps Reel handoffs private. Ask Gil for your crew link, open it on this phone, and this page will unlock.";
      els.gateSmall.textContent = "Already have the link? Open it once, then come back here.";
      els.gateRetry.hidden = true;
    }
  }

  function showApp() {
    els.boot.hidden = true;
    els.gate.hidden = true;
    els.appShell.hidden = false;
    els.syncPill.hidden = false;
    state.ready = true;
    updateSyncPill();
  }

  /* ---------- Sync status ---------- */

  function updateSyncPill() {
    if (!els.syncPill || els.syncPill.hidden) return;
    const count = Math.max(0, Number(state.pending) || 0);
    let tone = "ok";
    let text = "Synced";
    let title = "Your queue is up to date.";

    if (count > 0) {
      tone = "waiting";
      text = count + " waiting for signal";
      title = count + (count === 1 ? " handoff is" : " handoffs are") + " waiting for a connection.";
    } else if (navigator.onLine === false) {
      tone = "offline";
      text = "Offline";
      title = "You\u2019re offline. Handoffs will wait safely on this phone.";
    } else if (state.loadError) {
      tone = "offline";
      text = "Sync issue";
      title = state.loadError;
    }

    els.syncPill.dataset.tone = tone;
    els.syncText.textContent = text;
    els.syncPill.title = title;
    els.syncPill.setAttribute("aria-label", title);
  }

  async function updatePending() {
    const r = window.ringler;
    if (r && typeof r.pending === "function") {
      try {
        const result = await r.pending();
        let count = 0;
        if (typeof result === "number") count = result;
        else if (result && typeof result.pending === "number") count = result.pending;
        else if (result && typeof result.count === "number") count = result.count;
        state.pendingRaw = Math.max(0, Number(count) || 0);
        state.pendingKnown = true;
      } catch (err) {
        /* keep what we knew before */
      }
    }
    state.pending = Math.max(state.pendingRaw, state.pendingLocal.length);
    updateSyncPill();
    return state.pending;
  }

  function scheduleRefresh(delay) {
    window.clearTimeout(state.refreshTimer);
    state.refreshTimer = window.setTimeout(function () {
      refreshReels({ silent: true });
    }, typeof delay === "number" ? delay : 250);
  }

  async function refreshReels(options) {
    const silent = Boolean(options && options.silent);
    const r = window.ringler;
    if (!r) return;

    if (!silent) {
      els.refreshBtn.disabled = true;
      els.refreshIcon.classList.add("is-spinning");
    }

    try {
      const result = await r.list(COLLECTION);
      state.records = result && Array.isArray(result.records) ? result.records.filter(function (rec) { return rec && typeof rec === "object"; }) : [];
      state.loadError = "";
    } catch (err) {
      state.loadError = friendlyError(err, "Couldn\u2019t load your queue. Check your connection and tap Refresh.");
    }

    await updatePending();

    if (state.pendingKnown && state.pendingRaw === 0) {
      state.pendingLocal = [];
    } else {
      const serverKeys = {};
      state.records.forEach(function (rec) {
        const key = canonicalKey(rec.reel_url);
        if (key) serverKeys[key] = true;
      });
      state.pendingLocal = state.pendingLocal.filter(function (item) {
        return !serverKeys[item._key];
      });
    }

    state.pending = Math.max(state.pendingRaw, state.pendingLocal.length);
    state.lastRefreshAt = Date.now();
    renderQueue();
    updateSyncPill();

    if (!silent) {
      els.refreshBtn.disabled = false;
      els.refreshIcon.classList.remove("is-spinning");
    }
  }

  /* ---------- Handoff ---------- */

  function findExistingRecord(key) {
    if (!key) return null;
    const all = state.pendingLocal.concat(state.records);
    for (let i = 0; i < all.length; i += 1) {
      if (canonicalKey(all[i].reel_url) === key) return all[i];
    }
    return null;
  }

  async function handOff(input) {
    const norm = normalizeReelUrl(input.reelUrl);
    if (!norm.ok) return { ok: false, error: norm.error };

    const existing = findExistingRecord(norm.key);
    if (existing) {
      return { ok: true, duplicate: true, queued: Boolean(existing._pending), record: existing, key: norm.key };
    }

    const payload = {
      reel_url: norm.url,
      goal: normalizeGoal(input.goal),
      note: str(input.note).trim().slice(0, MAX_NOTE),
      status: "queued",
      trigger_word: "",
      commented: "",
      freebie_kind: "",
      freebie_url: "",
      report: "",
      decision: "",
    };

    let result;
    try {
      result = await window.ringler.add(COLLECTION, payload);
    } catch (err) {
      return { ok: false, error: friendlyError(err, "Couldn\u2019t hand this Reel off. Check your connection and try again.") };
    }

    const created = new Date().toISOString();

    if (result && result.queued) {
      const localId = result.local != null ? String(result.local) : "local-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7);
      const local = Object.assign({}, payload, {
        id: localId,
        _localId: localId,
        _created: created,
        _pending: true,
        _key: norm.key,
      });
      state.pendingLocal.unshift(local);
      state.pending = Math.max(state.pendingRaw, state.pendingLocal.length);
      updateSyncPill();
      renderQueue();
      updatePending();
      return { ok: true, duplicate: false, queued: true, record: local, key: norm.key };
    }

    const id = result && result.id != null ? String(result.id) : "";
    const record = Object.assign({}, payload, {
      id: id,
      _created: created,
      _key: norm.key,
    });

    if (id) {
      state.records = [record].concat(state.records.filter(function (rec) { return String(rec.id) !== id; }));
    } else {
      state.records = [record].concat(state.records);
    }
    renderQueue();
    return { ok: true, duplicate: false, queued: false, record: record, key: norm.key };
  }

  function cleanShareParams() {
    try {
      const u = new URL(window.location.href);
      SHARE_KEYS.forEach(function (key) { u.searchParams.delete(key); });
      const search = u.searchParams.toString();
      window.history.replaceState(null, "", u.pathname + (search ? "?" + search : "") + u.hash);
    } catch (err) {
      /* history is a nicety, not a requirement */
    }
  }

  async function handleShareArrival() {
    const loc = new URL(window.location.href);
    const rawUrl = str(loc.searchParams.get("url")).trim();
    const rawText = str(loc.searchParams.get("text")).trim();
    const rawTitle = str(loc.searchParams.get("title")).trim();
    if (!rawUrl && !rawText && !rawTitle) return false;

    let candidate = rawUrl ? firstUrl(rawUrl) : "";
    if (!candidate) candidate = extractUrlFromText(rawText) || extractUrlFromText(rawTitle) || "";

    const norm = normalizeReelUrl(candidate);
    if (!norm.ok) {
      if (candidate) els.reelUrl.value = candidate;
      else if (rawText && rawText.length <= MAX_NOTE) els.note.value = rawText;
      setUrlError("That share didn\u2019t include an Instagram Reel link. Paste it below and try again.");
      cleanShareParams();
      showComposer();
      return false;
    }

    const result = await handOff({ reelUrl: norm.url, goal: "decide", note: "" });
    if (result.ok) {
      cleanShareParams();
      showReceipt(result);
      renderQueue();
      return true;
    }

    els.reelUrl.value = norm.url;
    setUrlError(result.error);
    showComposer();
    return false;
  }

  /* ---------- Receipt + composer ---------- */

  function showComposer(options) {
    state.receipt = null;
    els.receipt.hidden = true;
    els.formWrap.hidden = false;
    if (options && options.clear) {
      els.handoffForm.reset();
      setUrlError("");
    }
  }

  function showReceipt(result, options) {
    state.receipt = result;
    els.formWrap.hidden = true;
    els.receipt.hidden = false;

    const rec = result.record || {};
    const duplicate = Boolean(result.duplicate);
    const queued = Boolean(result.queued);
    const seal = duplicate ? "duplicate" : queued ? "queued" : "done";

    els.receiptSeal.dataset.seal = seal;
    Array.prototype.forEach.call(els.receiptSeal.querySelectorAll("[data-seal-icon]"), function (icon) {
      icon.hidden = icon.dataset.sealIcon !== seal;
    });

    let eyebrow;
    let title;
    let copy;

    if (duplicate) {
      eyebrow = "Already handed over";
      title = "Already in your queue.";
      if (queued) {
        copy = "This Reel is already saved on this phone and waiting for signal. You\u2019ll find it in the queue below.";
      } else {
        const when = formatWhen(rec._created);
        copy = "This Reel was already handed over" + (when ? " " + when : "") + ". You\u2019ll find it in the queue below.";
      }
    } else if (queued) {
      eyebrow = "Saved for later";
      title = "Saved for your agent.";
      copy = "No signal right now, so this Reel is waiting safely on your phone. It\u2019ll sync to your drop box as soon as you\u2019re back online, ready for your agent to pick up.";
    } else {
      eyebrow = "Handoff received";
      title = "It\u2019s in your agent\u2019s drop box.";
      const goal = normalizeGoal(rec.goal);
      if (goal === "decide") {
        copy = "It waits in the drop box until your agent checks it \u2014 nothing is sent automatically. When it picks this up, it\u2019ll watch the Reel, read the caption, and only comment if there\u2019s a trigger word.";
      } else {
        copy = "It waits in the drop box until your agent checks it \u2014 nothing is sent automatically. It\u2019ll pick this up with the goal \u201c" + goalLabel(goal) + ",\u201d watch the Reel, read the caption, and only comment if there\u2019s a trigger word.";
      }
    }

    els.receiptEyebrow.textContent = eyebrow;
    els.receiptTitle.textContent = title;
    els.receiptCopy.textContent = copy;

    const url = safeHttpUrl(rec.reel_url);
    if (url) {
      els.receiptLink.hidden = false;
      els.receiptLink.href = url;
      els.receiptLinkText.textContent = prettyUrl(url);
    } else {
      els.receiptLink.hidden = true;
      els.receiptLink.removeAttribute("href");
    }

    if (options && options.focus) {
      try {
        els.receiptTitle.focus({ preventScroll: true });
      } catch (err) {
        els.receiptTitle.focus();
      }
    }
  }

  function setUrlError(message) {
    if (message) {
      els.urlError.textContent = message;
      els.urlError.hidden = false;
      els.urlField.classList.add("is-error");
      els.reelUrl.setAttribute("aria-invalid", "true");
    } else {
      els.urlError.textContent = "";
      els.urlError.hidden = true;
      els.urlField.classList.remove("is-error");
      els.reelUrl.removeAttribute("aria-invalid");
    }
  }

  function setSubmitting(flag) {
    state.submitting = flag;
    els.handoffSubmit.disabled = flag;
    els.handoffSubmitText.textContent = flag ? "Handing off\u2026" : "Hand it to my agent";
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (state.submitting) return;

    const norm = normalizeReelUrl(els.reelUrl.value);
    if (!norm.ok) {
      setUrlError(norm.error);
      els.reelUrl.focus();
      return;
    }
    setUrlError("");

    const goalInput = els.handoffForm.querySelector('input[name="goal"]:checked');
    const goal = goalInput ? goalInput.value : "decide";
    const note = els.note.value.trim().slice(0, MAX_NOTE);

    setSubmitting(true);
    const result = await handOff({ reelUrl: norm.url, goal: goal, note: note });
    setSubmitting(false);

    if (!result.ok) {
      setUrlError(result.error);
      return;
    }

    els.handoffForm.reset();
    setUrlError("");
    showReceipt(result, { focus: true });
    renderQueue();

    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (els.receipt.scrollIntoView) {
      els.receipt.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
    }
  }

  async function handlePaste() {
    if (!navigator.clipboard || typeof navigator.clipboard.readText !== "function") {
      els.reelUrl.focus();
      showToast("Press and hold the link box to paste your Reel link.");
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text || !text.trim()) {
        els.reelUrl.focus();
        showToast("Your clipboard is empty. Copy the Reel link from Instagram first.");
        return;
      }
      els.reelUrl.value = firstUrl(text) || text.trim();
      setUrlError("");
      els.reelUrl.focus();
      try {
        els.reelUrl.setSelectionRange(els.reelUrl.value.length, els.reelUrl.value.length);
      } catch (err) {
        /* selection is optional */
      }
      showToast("Link pasted.");
    } catch (err) {
      els.reelUrl.focus();
      showToast("Press and hold the link box to paste your Reel link.");
    }
  }

  /* ---------- Agent brief + clipboard ---------- */

  function buildBrief(rec) {
    const url = safeHttpUrl(rec.reel_url) || str(rec.reel_url).trim();
    const goal = normalizeGoal(rec.goal);
    const note = str(rec.note).trim();
    const lines = [
      "Agent Eyes handoff",
      "Reel: " + url,
      "Goal: " + goalLabel(goal),
    ];
    if (note) lines.push("Note from Gil: " + note);
    lines.push(
      "",
      "What I need you to do:",
      "1. Watch the Reel and read its caption/description.",
      "2. Check the caption for a trigger word \u2014 for example, \u201ccomment \u2018workflow\u2019 and I\u2019ll send you the full workflow.\u201d",
      "3. If there is a trigger word, comment that word on the Reel to get the freebie. If there is no trigger word, do not comment.",
      "4. Once the freebie arrives: if it is a PDF, read it. If it is an MCP link, connect through it and see what it offers.",
      "5. Tell me what the Reel shows, what the freebie contains, and whether it is worth building or recreating."
    );
    if (goal === "inspiration") {
      lines.push("", "Focus: inspiration \u2014 pull out the hooks, format, and ideas worth borrowing.");
    } else if (goal === "recreate") {
      lines.push("", "Focus: recreation \u2014 work out the steps, tools, and assets needed to remake it.");
    } else {
      lines.push("", "Focus: help me decide \u2014 summarize what it is and give me your recommendation.");
    }
    return lines.join("\n");
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function" && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) {
      /* fall through to the old way */
    }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "0";
      area.style.left = "-9999px";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.focus();
      area.select();
      area.setSelectionRange(0, area.value.length);
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (err) {
      return false;
    }
  }

  async function copyBrief(rec) {
    if (!rec) return;
    const text = buildBrief(rec);
    const ok = await copyText(text);
    if (ok) {
      showToast("Brief copied. Paste it to your agent.");
    } else {
      window.prompt("Copy this brief for your agent:", text);
    }
  }

  /* ---------- Queue rendering ---------- */

  function getDisplayRecords() {
    const serverKeys = {};
    state.records.forEach(function (rec) {
      const key = canonicalKey(rec.reel_url);
      if (key) serverKeys[key] = true;
    });
    const pending = state.pendingLocal.filter(function (item) {
      return !serverKeys[item._key];
    });
    const items = pending.concat(state.records);
    return items
      .map(function (rec, index) { return { rec: rec, index: index }; })
      .sort(function (a, b) {
        const diff = dateValue(b.rec._created) - dateValue(a.rec._created);
        return diff !== 0 ? diff : a.index - b.index;
      })
      .map(function (item) { return item.rec; });
  }

  function waitingText(rec, statusKey, isPending, hasReport) {
    if (isPending) return "";
    switch (statusKey) {
      case "queued":
        return "Waiting in the drop box for your agent to open this Reel.";
      case "watching":
        return "Your agent is watching this Reel and reading the caption.";
      case "commented":
        return "Trigger word commented. Waiting for the freebie to arrive.";
      case "no_trigger":
        return "No trigger word, so no comment was posted.";
      case "freebie":
        return hasReport ? "" : "Freebie received. Your agent is putting together the report.";
      case "ready":
        return hasReport ? "" : "Ready for your call.";
      case "blocked":
        return "Your agent needs a hand with this one. Copy the brief and take a look.";
      default:
        return hasReport ? "" : "Waiting in the drop box for your agent to open this Reel.";
    }
  }

  function buildReelCard(rec) {
    const node = els.reelTemplate.content.firstElementChild.cloneNode(true);
    const id = rec.id != null ? String(rec.id) : str(rec._localId);
    const isPending = Boolean(rec._pending);
    const statusKey = normalizeStatus(rec.status);
    const status = statusFor(rec.status);
    const url = safeHttpUrl(rec.reel_url);

    node.dataset.id = id;
    if (isPending) node.dataset.pending = "true";

    node.querySelector(".reel__kicker").textContent = reelLabel(rec.reel_url);

    const dateEl = node.querySelector(".reel__date");
    const dateText = formatWhen(rec._created);
    if (dateText) dateEl.textContent = dateText;
    else dateEl.hidden = true;

    const statusEl = node.querySelector(".status");
    statusEl.dataset.tone = status.tone;
    statusEl.querySelector(".status__text").textContent = status.label;

    const linkEl = node.querySelector(".reel__link");
    linkEl.querySelector(".reel__link-text").textContent = prettyUrl(rec.reel_url);
    if (url) {
      linkEl.href = url;
      linkEl.setAttribute("aria-label", "Open " + prettyUrl(url) + " on Instagram in a new tab");
    } else {
      linkEl.removeAttribute("href");
      linkEl.removeAttribute("target");
      linkEl.setAttribute("aria-disabled", "true");
    }

    node.querySelector(".tag__goal-text").textContent = goalLabel(rec.goal);

    const note = str(rec.note).trim();
    const noteEl = node.querySelector(".tag--note");
    if (note) {
      noteEl.hidden = false;
      noteEl.textContent = "\u201c" + note + "\u201d";
    }

    if (isPending) {
      const pendingEl = node.querySelector(".reel__pending");
      pendingEl.hidden = false;
      pendingEl.textContent = "Saved on this phone \u2014 waiting for signal.";
    }

    const reportEl = node.querySelector(".report");
    const summary = str(rec.report).trim();
    let hasReport = false;

    if (summary) {
      const summaryEl = reportEl.querySelector(".report__summary");
      summaryEl.hidden = false;
      summaryEl.textContent = summary;
      hasReport = true;
    }

    const trigger = str(rec.trigger_word).trim();
    const commented = yesNo(rec.commented);
    let triggerLine = "";
    if (trigger) {
      triggerLine = "Trigger word: \u201c" + trigger + "\u201d";
      if (commented === "yes") triggerLine += " \u2014 commented on the Reel.";
      else if (commented === "no") triggerLine += " \u2014 not commented.";
    } else if (commented === "yes") {
      triggerLine = "Commented on the Reel.";
    } else if (commented === "no" || statusKey === "no_trigger") {
      triggerLine = "No trigger word found \u2014 no comment posted.";
    }

    if (triggerLine) {
      const factEl = reportEl.querySelector(".fact--trigger");
      factEl.hidden = false;
      factEl.querySelector(".fact__text").textContent = triggerLine;
      hasReport = true;
    }

    const kindRaw = str(rec.freebie_kind).trim().toLowerCase();
    const kindLabel = FREEBIE_KINDS[kindRaw] || (kindRaw ? humanize(kindRaw) : "");
    const freebieUrl = safeHttpUrl(rec.freebie_url);
    if (kindLabel || freebieUrl) {
      const factEl = reportEl.querySelector(".fact--freebie");
      factEl.hidden = false;
      const textEl = factEl.querySelector(".fact__text");
      textEl.textContent = kindLabel ? "Freebie: " + kindLabel : "Freebie";
      if (freebieUrl) {
        textEl.appendChild(document.createTextNode(" \u00b7 "));
        const a = document.createElement("a");
        a.href = freebieUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        a.textContent = "Open";
        textEl.appendChild(a);
      }
      hasReport = true;
    }

    reportEl.hidden = !hasReport;

    const waiting = waitingText(rec, statusKey, isPending, hasReport);
    const waitingEl = node.querySelector(".reel__waiting");
    if (waiting) {
      waitingEl.hidden = false;
      waitingEl.textContent = waiting;
    }

    const decision = normalizeDecision(rec.decision);
    const decisionEl = node.querySelector(".decision");
    const showDecision = statusKey === "ready" || statusKey === "freebie" || Boolean(decision);
    if (showDecision) {
      decisionEl.hidden = false;
      const saving = state.savingDecisionId != null && String(state.savingDecisionId) === id;
      Array.prototype.forEach.call(decisionEl.querySelectorAll(".decision__btn"), function (btn) {
        const value = btn.dataset.decision;
        btn.setAttribute("aria-pressed", decision === value ? "true" : "false");
        btn.disabled = isPending || saving;
        btn.addEventListener("click", function () {
          setDecision(rec, value);
        });
      });
    }

    const copyBtn = node.querySelector(".action-copy");
    copyBtn.addEventListener("click", function () {
      copyBrief(rec);
    });

    const removeBtn = node.querySelector(".action-remove");
    if (isPending || !id) {
      removeBtn.disabled = true;
      removeBtn.title = isPending ? "Available once this handoff has synced." : "This handoff can\u2019t be removed yet.";
    } else {
      removeBtn.addEventListener("click", function () {
        removeRecord(rec);
      });
    }

    return node;
  }

  function renderQueue() {
    const items = getDisplayRecords();
    const count = items.length;
    els.queueCount.textContent = count + (count === 1 ? " Reel" : " Reels");

    const hasError = Boolean(state.loadError);
    els.queueError.hidden = !hasError;
    if (hasError) els.queueErrorText.textContent = state.loadError;

    const pendingCount = Math.max(0, Number(state.pending) || 0);
    els.queuePending.hidden = pendingCount === 0;
    if (pendingCount > 0) {
      els.queuePendingText.textContent = pendingCount === 1
        ? "1 handoff is waiting for signal. It\u2019ll sync by itself."
        : pendingCount + " handoffs are waiting for signal. They\u2019ll sync by themselves.";
    }

    els.queueEmpty.hidden = count > 0 || hasError;

    const frag = document.createDocumentFragment();
    items.forEach(function (rec) {
      frag.appendChild(buildReelCard(rec));
    });
    els.reelList.replaceChildren(frag);
  }

  /* ---------- Decisions + removal ---------- */

  async function setDecision(rec, decision) {
    if (!rec || state.savingDecisionId != null) return;
    const value = normalizeDecision(decision);
    if (!value) return;
    if (!rec.id || rec._pending) {
      showToast("This handoff hasn\u2019t synced yet. Try again once you have signal.");
      return;
    }
    const previous = str(rec.decision);
    if (previous === value) return;

    state.savingDecisionId = String(rec.id);
    rec.decision = value;
    renderQueue();

    try {
      const result = await window.ringler.update(COLLECTION, rec.id, { decision: value });
      state.savingDecisionId = null;
      renderQueue();
      if (result && result.queued) {
        updatePending();
        showToast("Decision saved on this phone. It\u2019ll sync when you have signal.");
      } else {
        showToast("Noted: " + decisionLabel(value) + ".");
      }
    } catch (err) {
      rec.decision = previous;
      state.savingDecisionId = null;
      renderQueue();
      showToast(friendlyError(err, "Couldn\u2019t save your decision. Try again."));
    }
  }

  async function removeRecord(rec) {
    if (!rec) return;
    if (!rec.id || rec._pending) {
      showToast("This handoff can\u2019t be removed yet.");
      return;
    }
    const ok = window.confirm("Remove this Reel from your queue? This can\u2019t be undone.");
    if (!ok) return;

    try {
      await window.ringler.remove(COLLECTION, rec.id);
      state.records = state.records.filter(function (item) { return String(item.id) !== String(rec.id); });
      if (state.receipt && state.receipt.record && String(state.receipt.record.id) === String(rec.id)) {
        showComposer({ clear: true });
      }
      renderQueue();
      updateSyncPill();
      showToast("Removed from your queue.");
    } catch (err) {
      showToast(friendlyError(err, "Couldn\u2019t remove this handoff. Try again."));
    }
  }

  /* ---------- Events ---------- */

  function setupInstall() {
    if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) return;

    window.addEventListener("beforeinstallprompt", function (event) {
      event.preventDefault();
      state.installPrompt = event;
      els.installCard.hidden = false;
    });

    els.installBtn.addEventListener("click", async function () {
      const prompt = state.installPrompt;
      state.installPrompt = null;
      if (!prompt) {
        els.installCard.hidden = true;
        return;
      }
      try {
        prompt.prompt();
        const choice = await prompt.userChoice;
        if (choice && choice.outcome === "accepted") {
          showToast("Agent Eyes installed. Look for it in your Share sheet.");
        }
      } catch (err) {
        /* the browser changed its mind; nothing to do */
      }
      els.installCard.hidden = true;
    });

    window.addEventListener("appinstalled", function () {
      state.installPrompt = null;
      els.installCard.hidden = true;
      showToast("Agent Eyes installed.");
    });
  }

  function bindRinglerEvents() {
    const r = window.ringler;
    if (r && typeof r.on === "function") {
      r.on("sync", function (info) {
        if (info && typeof info.pending === "number") {
          state.pendingRaw = Math.max(0, Number(info.pending) || 0);
          state.pendingKnown = true;
          state.pending = Math.max(state.pendingRaw, state.pendingLocal.length);
          updateSyncPill();
        }
        scheduleRefresh(250);
      });
    }

    window.addEventListener("online", function () {
      updateSyncPill();
      if (state.ready) {
        showToast("Back online. Syncing your handoffs.");
        scheduleRefresh(100);
      }
    });

    window.addEventListener("offline", function () {
      updateSyncPill();
      if (state.ready) showToast("You\u2019re offline. New handoffs will wait safely on this phone.");
    });

    document.addEventListener("visibilitychange", function () {
      if (!document.hidden && state.ready && Date.now() - state.lastRefreshAt > 15000) {
        refreshReels({ silent: true });
      }
    });
  }

  function bindUi() {
    els.handoffForm.addEventListener("submit", handleSubmit);
    els.reelUrl.addEventListener("input", function () { setUrlError(""); });
    els.pasteBtn.addEventListener("click", handlePaste);

    els.receiptCopyBtn.addEventListener("click", function () {
      if (state.receipt && state.receipt.record) copyBrief(state.receipt.record);
    });

    els.sendAnotherBtn.addEventListener("click", function () {
      showComposer({ clear: true });
      const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (els.composer.scrollIntoView) {
        els.composer.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "center" });
      }
      try {
        els.reelUrl.focus({ preventScroll: true });
      } catch (err) {
        els.reelUrl.focus();
      }
    });

    els.refreshBtn.addEventListener("click", async function () {
      await refreshReels();
      if (state.loadError) showToast(state.loadError);
      else showToast("Queue refreshed.");
    });

    els.gateRetry.addEventListener("click", function () {
      window.location.reload();
    });

    setupInstall();
  }

  function cacheEls() {
    els.boot = $("boot");
    els.gate = $("gate");
    els.gateEyebrow = $("gate-eyebrow");
    els.gateTitle = $("gate-title");
    els.gateCopy = $("gate-copy");
    els.gateSmall = $("gate-small");
    els.gateRetry = $("gate-retry");
    els.appShell = $("app-shell");
    els.syncPill = $("sync-pill");
    els.syncText = $("sync-text");

    els.composer = $("composer");
    els.formWrap = $("form-wrap");
    els.handoffForm = $("handoff-form");
    els.reelUrl = $("reel-url");
    els.urlField = els.reelUrl.closest(".url-field");
    els.pasteBtn = $("paste-btn");
    els.urlError = $("url-error");
    els.note = $("note");
    els.handoffSubmit = $("handoff-submit");
    els.handoffSubmitText = $("handoff-submit-text");

    els.receipt = $("receipt");
    els.receiptSeal = $("receipt-seal");
    els.receiptEyebrow = $("receipt-eyebrow");
    els.receiptTitle = $("receipt-title");
    els.receiptCopy = $("receipt-copy");
    els.receiptLink = $("receipt-link");
    els.receiptLinkText = $("receipt-link-text");
    els.receiptCopyBtn = $("receipt-copy-btn");
    els.sendAnotherBtn = $("send-another-btn");

    els.installCard = $("install-card");
    els.installBtn = $("install-btn");

    els.queueCount = $("queue-count");
    els.refreshBtn = $("refresh-btn");
    els.refreshIcon = els.refreshBtn.querySelector(".btn-small__icon");
    els.queueError = $("queue-error");
    els.queueErrorText = $("queue-error-text");
    els.queuePending = $("queue-pending");
    els.queuePendingText = $("queue-pending-text");
    els.queueEmpty = $("queue-empty");
    els.reelList = $("reel-list");

    els.toast = $("toast");
    els.reelTemplate = $("reel-template");
  }

  async function init() {
    cacheEls();
    bindUi();

    if (!window.ringler) {
      showGate("error");
      return;
    }
    if (!window.ringler.crew) {
      showGate("crew");
      return;
    }

    bindRinglerEvents();
    await refreshReels({ silent: true });
    await handleShareArrival();
    showApp();
  }

  init().catch(function (err) {
    if (window.console && console.error) console.error("Agent Eyes failed to start:", err);
    showGate("error");
  });
})();

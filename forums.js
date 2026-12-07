// Arasaka Forums Frontend (DOM APIs only)

(function () {
  "use strict";

  let currentUser = null;
  let activeCategory = "ALL";
  let activeThreadId = null;
  let currentThreadObj = null;
  let wsConn = null;
  let backendOnline = false;

  const $ = (id) => document.getElementById(id);

  function show(el) {
    if (el) el.classList.remove("hidden");
  }

  function hide(el) {
    if (el) el.classList.add("hidden");
  }

  function setMsg(el, text, isOk = false) {
    if (!el) return;
    if (!text) {
      el.textContent = "";
      hide(el);
      return;
    }
    el.textContent = text;
    el.classList.toggle("ok", Boolean(isOk));
    el.classList.toggle("error", !isOk);
    show(el);
  }

  function formatTime(iso) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleString();
    } catch {
      return String(iso);
    }
  }

  function openAuthModal(tab) {
    show($("auth-backdrop"));
    setMsg(
      $("auth-error"),
      backendOnline
        ? ""
        : "project-capri.tech is hosted on GitHub Pages (static files only), so server logins cannot run here yet. Open http://localhost:3000/forums on your PC to run the live backend & Capri Bot, or connect a hosted API URL via capri-api-base."
    );
    if (tab === "register") {
      hide($("form-login"));
      show($("form-register"));
      $("tab-register").classList.add("f-btn-primary");
      $("tab-login").classList.remove("f-btn-primary");
    } else {
      show($("form-login"));
      hide($("form-register"));
      $("tab-login").classList.add("f-btn-primary");
      $("tab-register").classList.remove("f-btn-primary");
    }
  }

  function closeAuthModal() {
    hide($("auth-backdrop"));
    setMsg($("auth-error"), "");
  }

  function renderAuthorInline(author) {
    const wrap = document.createElement("span");
    wrap.style.display = "inline-flex";
    wrap.style.alignItems = "center";
    wrap.style.gap = "6px";

    const avSrc = window.CapriApi.safeImageSrc(author && author.avatarUrl);
    if (avSrc) {
      const img = document.createElement("img");
      img.className = "f-mini-avatar";
      img.src = avSrc;
      img.alt = "";
      wrap.appendChild(img);
    }

    const link = document.createElement("a");
    link.href = "profile?u=" + encodeURIComponent(author ? author.username : "unknown");
    link.className = "f-author-link";
    link.textContent =
      (author && author.displayName ? author.displayName : "unknown") +
      " (@" +
      (author ? author.username : "unknown") +
      ")";
    wrap.appendChild(link);

    if (author && author.role === "admin") {
      const adm = document.createElement("span");
      adm.className = "f-badge f-badge-admin";
      adm.textContent = "ADMIN";
      wrap.appendChild(adm);
    }
    return wrap;
  }

  function updateAuthUi() {
    const userPill = $("auth-user-pill");
    const openAuth = $("btn-open-auth");
    const logoutBtn = $("btn-logout");

    if (currentUser) {
      const roleTag = currentUser.role === "admin" ? "ADMIN · " : "";
      userPill.textContent = roleTag + "@" + currentUser.username;
      if (currentUser.role === "admin") userPill.classList.add("f-badge-admin");
      else userPill.classList.remove("f-badge-admin");
      show(userPill);
      hide(openAuth);
      show(logoutBtn);
      closeAuthModal();
    } else {
      hide(userPill);
      show(openAuth);
      hide(logoutBtn);
    }
  }

  async function initForumSession() {
    if (window.CapriApi.hasConfiguredBackend && !window.CapriApi.hasConfiguredBackend()) {
      backendOnline = false;
      renderPinnedStaticPreview();
      return;
    }
    try {
      await window.CapriApi.request("/api/health");
      backendOnline = true;
    } catch {
      backendOnline = false;
      renderPinnedStaticPreview();
      return;
    }

    try {
      const me = await window.CapriApi.request("/api/auth/session");
      currentUser = me.user || null;
      updateAuthUi();
      if (currentUser) connectLiveFeed();
    } catch {
      currentUser = null;
      updateAuthUi();
    }

    await loadThreads();
  }

  async function connectLiveFeed() {
    if (wsConn || !currentUser) return;
    try {
      wsConn = await window.CapriApi.connectWs((msg) => {
        if (msg.type === "new_thread") {
          loadThreads();
        } else if (msg.type === "new_post" && activeThreadId && msg.threadId === activeThreadId) {
          openThread(activeThreadId);
        } else if (msg.type === "moderation_event" && !$("modlog-panel").classList.contains("hidden")) {
          loadModLog();
        }
      });
    } catch {
      // Optional realtime upgrade
    }
  }

  function renderPinnedStaticPreview() {
    const container = $("threads-container");
    container.replaceChildren();
    const empty = document.createElement("div");
    empty.className = "f-empty";
    empty.textContent =
      "Read-only preview on GitHub Pages: live accounts, threads, and Capri Bot run on a Node.js backend (working locally at http://localhost:3000/forums; deploy render.yaml to enable live logins on project-capri.tech).";
    container.appendChild(empty);
  }

  async function loadThreads() {
    const container = $("threads-container");
    const q = $("input-search").value.trim();
    const params = new URLSearchParams();
    if (activeCategory && activeCategory !== "ALL") params.set("category", activeCategory);
    if (q) params.set("q", q);

    try {
      const data = await window.CapriApi.request("/api/threads?" + params.toString());
      const threads = data.threads || [];
      container.replaceChildren();

      if (threads.length === 0) {
        const empty = document.createElement("div");
        empty.className = "f-empty";
        empty.textContent = "No threads in this section yet. Start the first discussion.";
        container.appendChild(empty);
        return;
      }

      for (let i = 0; i < threads.length; i++) {
        const t = threads[i];
        const row = document.createElement("div");
        row.className = "f-thread-item";

        const left = document.createElement("div");
        const titleBtn = document.createElement("button");
        titleBtn.type = "button";
        titleBtn.className = "f-thread-title";
        titleBtn.textContent = (t.pinned ? "[PINNED] " : "") + (t.locked ? "[LOCKED] " : "") + t.title;
        titleBtn.addEventListener("click", () => openThread(t.id));

        const meta = document.createElement("div");
        meta.className = "f-thread-meta";
        meta.appendChild(renderAuthorInline(t.author));

        const ts = document.createElement("span");
        ts.textContent = formatTime(t.createdAt);
        meta.appendChild(ts);

        left.appendChild(titleBtn);
        left.appendChild(meta);

        const right = document.createElement("div");
        right.className = "f-thread-right";

        const badge = document.createElement("span");
        badge.className = "f-badge";
        badge.textContent = t.category;

        const stats = document.createElement("span");
        stats.textContent = t.replyCount + (t.replyCount === 1 ? " reply" : " replies");

        right.appendChild(badge);
        right.appendChild(stats);

        row.appendChild(left);
        row.appendChild(right);
        container.appendChild(row);
      }
    } catch (err) {
      container.replaceChildren();
      const empty = document.createElement("div");
      empty.className = "f-empty";
      empty.textContent = err.message;
      container.appendChild(empty);
    }
  }

  async function openThread(threadId) {
    activeThreadId = threadId;
    try {
      const data = await window.CapriApi.request("/api/threads/" + encodeURIComponent(threadId));
      const t = data.thread;
      currentThreadObj = t;
      const posts = data.posts || [];

      hide($("thread-list-view"));
      show($("thread-detail-view"));
      $("detail-cat").textContent = t.category;
      $("detail-title").textContent = (t.pinned ? "[PINNED] " : "") + t.title;

      const meta = $("detail-meta");
      meta.replaceChildren();
      meta.appendChild(renderAuthorInline(t.author));
      const ts = document.createElement("span");
      ts.textContent = formatTime(t.createdAt);
      meta.appendChild(ts);

      $("detail-body").textContent = t.body;

      const isAdmin = currentUser && currentUser.role === "admin";
      $("btn-admin-pin").classList.toggle("hidden", !isAdmin);
      $("btn-admin-lock").classList.toggle("hidden", !isAdmin);
      $("btn-admin-delete").classList.toggle("hidden", !isAdmin);

      const repliesEl = $("replies-container");
      repliesEl.replaceChildren();
      if (posts.length === 0) {
        const empty = document.createElement("div");
        empty.className = "f-empty";
        empty.textContent = "No replies yet.";
        repliesEl.appendChild(empty);
      } else {
        for (let i = 0; i < posts.length; i++) {
          const p = posts[i];
          const card = document.createElement("article");
          card.className = "f-reply";

          const rHead = document.createElement("div");
          rHead.className = "f-reply-head";
          rHead.appendChild(renderAuthorInline(p.author));

          const rightWrap = document.createElement("span");
          rightWrap.style.display = "inline-flex";
          rightWrap.style.alignItems = "center";
          rightWrap.style.gap = "8px";

          const rTime = document.createElement("span");
          rTime.textContent = formatTime(p.createdAt);
          rightWrap.appendChild(rTime);

          if (isAdmin) {
            const delBtn = document.createElement("button");
            delBtn.type = "button";
            delBtn.className = "f-btn f-btn-sm";
            delBtn.textContent = "Remove";
            delBtn.addEventListener("click", async () => {
              await window.CapriApi.request("/api/admin/posts/" + encodeURIComponent(p.id), { method: "DELETE" });
              openThread(activeThreadId);
            });
            rightWrap.appendChild(delBtn);
          }

          rHead.appendChild(rightWrap);

          const rBody = document.createElement("div");
          rBody.className = "f-reply-body";
          rBody.textContent = p.body;

          card.appendChild(rHead);
          card.appendChild(rBody);
          repliesEl.appendChild(card);
        }
      }
    } catch (err) {
      setMsg($("reply-msg"), err.message);
    }
  }

  async function loadModLog() {
    const list = $("modlog-list");
    try {
      const data = await window.CapriApi.request("/api/moderation/log");
      const events = data.events || [];
      list.replaceChildren();
      if (events.length === 0) {
        const empty = document.createElement("div");
        empty.className = "f-modlog-item";
        empty.textContent = "No moderation events logged.";
        list.appendChild(empty);
        return;
      }
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        const row = document.createElement("div");
        row.className = "f-modlog-item";
        row.textContent =
          "[" +
          e.decision.toUpperCase() +
          "] @" +
          e.username +
          " (" +
          e.targetType +
          ") — " +
          e.reason;
        list.appendChild(row);
      }
    } catch (err) {
      list.textContent = err.message;
    }
  }

  function updatePasswordStrengthHint(pw) {
    const hint = $("pw-strength-hint");
    if (!hint) return;
    const checks = [
      pw.length >= 12 ? "12+ chars [OK]" : "12+ chars",
      /[A-Z]/.test(pw) ? "upper [OK]" : "upper",
      /[a-z]/.test(pw) ? "lower [OK]" : "lower",
      /[0-9]/.test(pw) ? "number [OK]" : "number",
      /[^a-zA-Z0-9]/.test(pw) ? "symbol [OK]" : "symbol",
    ];
    hint.textContent = "Requirements: " + checks.join(" · ");
  }

  function initEvents() {
    $("btn-toggle-modlog").addEventListener("click", () => {
      const panel = $("modlog-panel");
      panel.classList.toggle("hidden");
      if (!panel.classList.contains("hidden")) loadModLog();
    });

    $("btn-open-auth").addEventListener("click", () => openAuthModal("login"));
    $("btn-close-auth").addEventListener("click", closeAuthModal);
    $("auth-backdrop").addEventListener("click", (e) => {
      if (e.target === $("auth-backdrop")) closeAuthModal();
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeAuthModal();
    });

    $("tab-login").addEventListener("click", () => openAuthModal("login"));
    $("tab-register").addEventListener("click", () => openAuthModal("register"));
    $("reg-pw").addEventListener("input", (e) => updatePasswordStrengthHint(e.target.value));

    $("form-login").addEventListener("submit", async (e) => {
      e.preventDefault();
      setMsg($("auth-error"), "");
      try {
        const res = await window.CapriApi.request("/api/auth/login", {
          method: "POST",
          body: {
            identifier: $("login-id").value.trim(),
            password: $("login-pw").value,
            totpCode: $("login-2fa").value.trim(),
          },
        });
        window.CapriApi.setSession(res.token, res.csrfToken);
        currentUser = res.user;
        updateAuthUi();
        connectLiveFeed();
      } catch (err) {
        setMsg($("auth-error"), err.message);
      }
    });

    $("form-register").addEventListener("submit", async (e) => {
      e.preventDefault();
      setMsg($("auth-error"), "");
      try {
        const res = await window.CapriApi.request("/api/auth/register", {
          method: "POST",
          body: {
            username: $("reg-username").value.trim(),
            email: $("reg-email").value.trim(),
            password: $("reg-pw").value,
          },
        });
        window.CapriApi.setSession(res.token, res.csrfToken);
        currentUser = res.user;
        updateAuthUi();
        connectLiveFeed();
      } catch (err) {
        setMsg($("auth-error"), err.message);
      }
    });

    $("btn-logout").addEventListener("click", async () => {
      try {
        await window.CapriApi.request("/api/auth/logout", { method: "POST" });
      } catch {
        // ignore
      }
      window.CapriApi.setSession("", "");
      currentUser = null;
      if (wsConn) {
        wsConn.close();
        wsConn = null;
      }
      updateAuthUi();
    });

    const catBtns = document.querySelectorAll("[data-cat]");
    for (let i = 0; i < catBtns.length; i++) {
      catBtns[i].addEventListener("click", () => {
        activeCategory = catBtns[i].getAttribute("data-cat");
        for (let k = 0; k < catBtns.length; k++) {
          catBtns[k].classList.toggle("active", catBtns[k] === catBtns[i]);
        }
        if (backendOnline) loadThreads();
      });
    }

    $("input-search").addEventListener("input", () => {
      if (backendOnline) loadThreads();
    });

    $("btn-new-thread").addEventListener("click", () => {
      if (!currentUser) {
        openAuthModal("login");
        setMsg($("auth-error"), "Please sign in or register to start a thread.");
        return;
      }
      $("new-thread-panel").classList.toggle("hidden");
      setMsg($("thread-form-msg"), "");
    });

    $("btn-cancel-thread").addEventListener("click", () => hide($("new-thread-panel")));

    $("form-new-thread").addEventListener("submit", async (e) => {
      e.preventDefault();
      setMsg($("thread-form-msg"), "");
      try {
        const res = await window.CapriApi.request("/api/threads", {
          method: "POST",
          body: {
            category: $("thread-cat").value,
            title: $("thread-title").value.trim(),
            body: $("thread-body").value.trim(),
          },
        });
        $("thread-title").value = "";
        $("thread-body").value = "";
        hide($("new-thread-panel"));
        await loadThreads();
        if (res.thread && res.thread.id) openThread(res.thread.id);
      } catch (err) {
        setMsg($("thread-form-msg"), err.message);
      }
    });

    $("btn-back-threads").addEventListener("click", () => {
      activeThreadId = null;
      currentThreadObj = null;
      hide($("thread-detail-view"));
      show($("thread-list-view"));
      if (backendOnline) loadThreads();
    });

    $("form-reply").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!currentUser) {
        openAuthModal("login");
        setMsg($("auth-error"), "Please sign in to post a reply.");
        return;
      }
      setMsg($("reply-msg"), "");
      try {
        await window.CapriApi.request(
          "/api/threads/" + encodeURIComponent(activeThreadId) + "/posts",
          {
            method: "POST",
            body: { body: $("reply-body").value.trim() },
          }
        );
        $("reply-body").value = "";
        await openThread(activeThreadId);
      } catch (err) {
        setMsg($("reply-msg"), err.message);
      }
    });

    $("btn-report-thread").addEventListener("click", async () => {
      if (!currentUser) {
        openAuthModal("login");
        setMsg($("auth-error"), "Please sign in to report a post.");
        return;
      }
      try {
        await window.CapriApi.request("/api/reports", {
          method: "POST",
          body: { targetId: activeThreadId, reason: "Flagged by member for Capri Moderator review" },
        });
        setMsg($("reply-msg"), "Report submitted to Capri Moderator.", true);
      } catch (err) {
        setMsg($("reply-msg"), err.message);
      }
    });

    $("btn-admin-pin").addEventListener("click", async () => {
      if (!activeThreadId || !currentThreadObj) return;
      await window.CapriApi.request("/api/admin/threads/" + encodeURIComponent(activeThreadId) + "/pin", {
        method: "POST",
        body: { pinned: !currentThreadObj.pinned },
      });
      openThread(activeThreadId);
    });

    $("btn-admin-lock").addEventListener("click", async () => {
      if (!activeThreadId || !currentThreadObj) return;
      await window.CapriApi.request("/api/admin/threads/" + encodeURIComponent(activeThreadId) + "/lock", {
        method: "POST",
        body: { locked: !currentThreadObj.locked },
      });
      openThread(activeThreadId);
    });

    $("btn-admin-delete").addEventListener("click", async () => {
      if (!activeThreadId) return;
      await window.CapriApi.request("/api/admin/threads/" + encodeURIComponent(activeThreadId), {
        method: "DELETE",
      });
      hide($("thread-detail-view"));
      show($("thread-list-view"));
      loadThreads();
    });
  }

  initEvents();
  initForumSession();
})();

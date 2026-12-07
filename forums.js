// Capri Forums Frontend (DOM APIs only)

(function () {
  "use strict";

  let currentUser = null;
  let activeCategory = "ALL";
  let activeThreadId = null;
  let wsConn = null;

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

  function renderAuthorInline(author) {
    const wrap = document.createElement("span");
    wrap.className = "author-inline";

    const avSrc = window.CapriApi.safeImageSrc(author && author.avatarUrl);
    if (avSrc) {
      const img = document.createElement("img");
      img.className = "mini-avatar";
      img.src = avSrc;
      img.alt = "";
      wrap.appendChild(img);
    }

    const link = document.createElement("a");
    link.href = "profile?u=" + encodeURIComponent(author ? author.username : "unknown");
    link.className = "author-link";
    link.textContent =
      (author && author.displayName ? author.displayName : "unknown") +
      " (@" +
      (author ? author.username : "unknown") +
      ")";
    wrap.appendChild(link);
    return wrap;
  }

  function updateAuthUi() {
    const userPill = $("auth-user-pill");
    const myProf = $("link-my-profile");
    const openAuth = $("btn-open-auth");
    const logoutBtn = $("btn-logout");

    if (currentUser) {
      userPill.textContent = "@" + currentUser.username + " // " + currentUser.strikes + " strikes";
      show(userPill);
      show(myProf);
      hide(openAuth);
      show(logoutBtn);
      hide($("auth-modal"));
    } else {
      hide(userPill);
      hide(myProf);
      show(openAuth);
      hide(logoutBtn);
    }
  }

  async function checkNodeAndSession() {
    const statusEl = $("node-status");
    try {
      await window.CapriApi.request("/api/health");
      statusEl.textContent = "[ NODE: CONNECTED ]";
      statusEl.classList.add("online");
    } catch {
      statusEl.textContent = "[ NODE: OFFLINE ]";
      statusEl.classList.remove("online");
      renderOfflineHint();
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
      // WebSocket optional when polling/REST works
    }
  }

  function renderOfflineHint() {
    const container = $("threads-container");
    container.replaceChildren();
    const row = document.createElement("div");
    row.className = "forum-empty";
    row.textContent =
      "Forum backend node is offline or not configured. Click [ api node ] above to connect to your deployed Docker/Nginx backend, or run `docker compose up` locally.";
    container.appendChild(row);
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
        empty.className = "forum-empty";
        empty.textContent = "No threads in this channel yet. Start the first discussion.";
        container.appendChild(empty);
        return;
      }

      for (let i = 0; i < threads.length; i++) {
        const t = threads[i];
        const row = document.createElement("div");
        row.className = "forum-row";

        const topicCol = document.createElement("div");
        topicCol.className = "topic-col";

        const titleBtn = document.createElement("button");
        titleBtn.type = "button";
        titleBtn.className = "topic-link";
        titleBtn.textContent = t.title;
        titleBtn.addEventListener("click", () => openThread(t.id));

        const meta = document.createElement("div");
        meta.className = "topic-meta";
        meta.appendChild(renderAuthorInline(t.author));
        const ts = document.createElement("span");
        ts.textContent = " · " + formatTime(t.createdAt);
        meta.appendChild(ts);

        topicCol.appendChild(titleBtn);
        topicCol.appendChild(meta);

        const catCol = document.createElement("div");
        const tag = document.createElement("span");
        tag.className = "forum-tag";
        tag.textContent = t.category;
        catCol.appendChild(tag);

        const statsCol = document.createElement("div");
        statsCol.className = "forum-stats";
        statsCol.textContent = t.replyCount + (t.replyCount === 1 ? " reply" : " replies");

        row.appendChild(topicCol);
        row.appendChild(catCol);
        row.appendChild(statsCol);
        container.appendChild(row);
      }
    } catch (err) {
      container.replaceChildren();
      const empty = document.createElement("div");
      empty.className = "forum-empty";
      empty.textContent = err.message;
      container.appendChild(empty);
    }
  }

  async function openThread(threadId) {
    activeThreadId = threadId;
    try {
      const data = await window.CapriApi.request("/api/threads/" + encodeURIComponent(threadId));
      const t = data.thread;
      const posts = data.posts || [];

      hide($("thread-list-view"));
      show($("thread-detail-view"));
      $("detail-cat").textContent = "[ " + t.category + " ]";
      $("detail-title").textContent = t.title;

      const meta = $("detail-meta");
      meta.replaceChildren();
      meta.appendChild(renderAuthorInline(t.author));
      const ts = document.createElement("span");
      ts.textContent = " · " + formatTime(t.createdAt);
      meta.appendChild(ts);

      $("detail-body").textContent = t.body;

      const repliesEl = $("replies-container");
      repliesEl.replaceChildren();
      if (posts.length === 0) {
        const empty = document.createElement("div");
        empty.className = "forum-empty";
        empty.textContent = "No replies yet.";
        repliesEl.appendChild(empty);
      } else {
        for (let i = 0; i < posts.length; i++) {
          const p = posts[i];
          const card = document.createElement("article");
          card.className = "reply-card";

          const rHead = document.createElement("div");
          rHead.className = "reply-head";
          rHead.appendChild(renderAuthorInline(p.author));
          const rTime = document.createElement("span");
          rTime.className = "reply-time";
          rTime.textContent = formatTime(p.createdAt);
          rHead.appendChild(rTime);

          const rBody = document.createElement("pre");
          rBody.className = "reply-body";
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
        empty.className = "forum-empty";
        empty.textContent = "No moderation incidents recorded.";
        list.appendChild(empty);
        return;
      }
      for (let i = 0; i < events.length; i++) {
        const e = events[i];
        const row = document.createElement("div");
        row.className = "modlog-row";
        row.textContent =
          "[" +
          e.decision.toUpperCase() +
          " // " +
          e.severity.toUpperCase() +
          "] @" +
          e.username +
          " (" +
          e.targetType +
          ") :: " +
          (e.categories || []).join(", ") +
          " — " +
          e.reason;
        list.appendChild(row);
      }
    } catch (err) {
      list.textContent = err.message;
    }
  }

  function initEvents() {
    $("input-api-base").value = window.CapriApi.getApiBase();

    $("btn-toggle-node").addEventListener("click", () => {
      $("node-config-panel").classList.toggle("hidden");
    });

    $("btn-save-api").addEventListener("click", () => {
      try {
        window.CapriApi.setApiBase($("input-api-base").value);
        hide($("node-config-panel"));
        checkNodeAndSession();
      } catch (err) {
        $("node-status").textContent = err.message;
      }
    });

    $("btn-clear-api").addEventListener("click", () => {
      window.CapriApi.setApiBase("");
      $("input-api-base").value = "";
      checkNodeAndSession();
    });

    $("btn-toggle-modlog").addEventListener("click", () => {
      const panel = $("modlog-panel");
      panel.classList.toggle("hidden");
      if (!panel.classList.contains("hidden")) loadModLog();
    });

    $("btn-refresh-modlog").addEventListener("click", loadModLog);

    $("btn-open-auth").addEventListener("click", () => {
      show($("auth-modal"));
      setMsg($("auth-error"), "");
    });

    $("btn-close-auth").addEventListener("click", () => hide($("auth-modal")));

    $("tab-login").addEventListener("click", () => {
      show($("form-login"));
      hide($("form-register"));
      $("tab-login").classList.add("term-btn-primary");
      $("tab-register").classList.remove("term-btn-primary");
      setMsg($("auth-error"), "");
    });

    $("tab-register").addEventListener("click", () => {
      hide($("form-login"));
      show($("form-register"));
      $("tab-register").classList.add("term-btn-primary");
      $("tab-login").classList.remove("term-btn-primary");
      setMsg($("auth-error"), "");
    });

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
          catBtns[k].classList.toggle("term-btn-primary", catBtns[k] === catBtns[i]);
        }
        loadThreads();
      });
    }

    $("input-search").addEventListener("input", () => {
      loadThreads();
    });

    $("btn-new-thread").addEventListener("click", () => {
      if (!currentUser) {
        show($("auth-modal"));
        setMsg($("auth-error"), "Please login or register to start a thread.");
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
      hide($("thread-detail-view"));
      show($("thread-list-view"));
      loadThreads();
    });

    $("form-reply").addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!currentUser) {
        show($("auth-modal"));
        setMsg($("auth-error"), "Please login to post a reply.");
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
        show($("auth-modal"));
        setMsg($("auth-error"), "Please login to submit a report to Capri.");
        return;
      }
      try {
        await window.CapriApi.request("/api/reports", {
          method: "POST",
          body: { targetId: activeThreadId, reason: "Flagged from forums UI for Capri Moderator review" },
        });
        setMsg($("reply-msg"), "Reported to Capri Moderator queue.", true);
      } catch (err) {
        setMsg($("reply-msg"), err.message);
      }
    });
  }

  initEvents();
  checkNodeAndSession();
})();

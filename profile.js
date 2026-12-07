// Capri Profile & Editor Frontend (DOM APIs only)

(function () {
  "use strict";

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

  function renderProfileCard(p) {
    show($("profile-card"));
    const bannerEl = $("prof-banner");
    bannerEl.replaceChildren();
    const bannerSrc = window.CapriApi.safeImageSrc(p.bannerUrl);
    if (bannerSrc) {
      const img = document.createElement("img");
      img.className = "banner-img";
      img.src = bannerSrc;
      img.alt = p.username + " banner";
      bannerEl.appendChild(img);
    }

    const avBox = $("prof-avatar-box");
    avBox.replaceChildren();
    const avSrc = window.CapriApi.safeImageSrc(p.avatarUrl);
    if (avSrc) {
      const img = document.createElement("img");
      img.className = "profile-avatar-img";
      img.src = avSrc;
      img.alt = p.username + " avatar";
      avBox.appendChild(img);
    } else {
      const fallback = document.createElement("span");
      fallback.className = "profile-avatar-fallback";
      fallback.textContent = (p.username || "?").slice(0, 2).toUpperCase();
      avBox.appendChild(fallback);
    }

    $("prof-display-name").textContent = p.displayName || p.username;
    $("prof-accent-tag").textContent = p.accentTag || "[ MEMBER ]";
    $("prof-handle").textContent = "@" + p.username + " · " + String(p.role || "member").toUpperCase();
    $("prof-status").textContent = p.statusText ? "// " + p.statusText : "";
    $("prof-bio").textContent = p.bio || "No bio set yet.";

    const webEl = $("prof-website");
    const safeWeb = window.CapriApi.safeImageSrc(p.websiteUrl);
    // Website uses https URL check directly
    let validHttps = "";
    if (p.websiteUrl) {
      try {
        const u = new URL(p.websiteUrl);
        if (u.protocol === "https:") validHttps = u.toString();
      } catch {
        // ignore
      }
    }
    if (validHttps) {
      webEl.href = validHttps;
      webEl.textContent = validHttps;
      show(webEl);
    } else {
      hide(webEl);
    }

    $("prof-standing").textContent =
      p.strikes > 0 ? "CAPRI STANDING: " + p.strikes + " STRIKE(S)" : "CAPRI STANDING: CLEAR";
    $("prof-joined").textContent = p.createdAt
      ? "JOINED: " + new Date(p.createdAt).toLocaleDateString()
      : "";
  }

  function populateEditor(u) {
    $("edit-display-name").value = u.displayName || "";
    $("edit-username").value = u.username || "";
    $("edit-status").value = u.statusText || "";
    $("edit-accent").value = u.accentTag || "";
    $("edit-website").value = u.websiteUrl || "";
    $("edit-avatar-url").value = u.avatarUrl || "";
    $("edit-banner-url").value = u.bannerUrl || "";
    $("edit-bio").value = u.bio || "";

    const badge = $("twofa-status-badge");
    if (u.totpEnabled) {
      badge.textContent = "2FA: ENABLED";
      hide($("btn-start-2fa"));
      show($("disable-2fa-pw"));
      show($("btn-disable-2fa"));
    } else {
      badge.textContent = "2FA: DISABLED";
      show($("btn-start-2fa"));
      hide($("disable-2fa-pw"));
      hide($("btn-disable-2fa"));
    }
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      if (file.size > 2 * 1024 * 1024) {
        reject(new Error("Image exceeds 2MB limit."));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error("Failed to read file."));
      reader.readAsDataURL(file);
    });
  }

  async function uploadImageFile(file, targetInputId) {
    setMsg($("edit-msg"), "");
    try {
      const b64 = await fileToBase64(file);
      const res = await window.CapriApi.request("/api/uploads", {
        method: "POST",
        body: { data: b64 },
      });
      $(targetInputId).value = res.url;
      setMsg($("edit-msg"), "Image validated & EXIF-stripped (" + res.bytes + " bytes). Click [ save profile ].", true);
    } catch (err) {
      setMsg($("edit-msg"), err.message);
    }
  }

  async function loadPage() {
    const statusEl = $("prof-node-status");
    try {
      await window.CapriApi.request("/api/health");
      statusEl.textContent = "[ NODE: CONNECTED ]";
      statusEl.classList.add("online");
    } catch {
      statusEl.textContent = "[ NODE: OFFLINE ]";
      show($("profile-guest-notice"));
      return;
    }

    const params = new URLSearchParams(window.location.search);
    const requestedUser = params.get("u");

    let me = null;
    try {
      const meRes = await window.CapriApi.request("/api/auth/session");
      me = meRes.user || null;
    } catch {
      me = null;
    }

    if (requestedUser) {
      try {
        const res = await window.CapriApi.request(
          "/api/profiles/" + encodeURIComponent(requestedUser)
        );
        renderProfileCard(res.profile);
      } catch (err) {
        show($("profile-guest-notice"));
        return;
      }
    } else if (me) {
      renderProfileCard(me);
    } else {
      show($("profile-guest-notice"));
    }

    if (me && (!requestedUser || requestedUser.toLowerCase() === me.username.toLowerCase())) {
      show($("profile-editor"));
      show($("security-panel"));
      populateEditor(me);
    }
  }

  function initEvents() {
    $("file-avatar").addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        uploadImageFile(e.target.files[0], "edit-avatar-url");
      }
    });

    $("file-banner").addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        uploadImageFile(e.target.files[0], "edit-banner-url");
      }
    });

    $("form-edit-profile").addEventListener("submit", async (e) => {
      e.preventDefault();
      setMsg($("edit-msg"), "");
      try {
        const res = await window.CapriApi.request("/api/profile", {
          method: "PATCH",
          body: {
            displayName: $("edit-display-name").value.trim(),
            username: $("edit-username").value.trim(),
            statusText: $("edit-status").value.trim(),
            accentTag: $("edit-accent").value.trim(),
            websiteUrl: $("edit-website").value.trim(),
            avatarUrl: $("edit-avatar-url").value.trim(),
            bannerUrl: $("edit-banner-url").value.trim(),
            bio: $("edit-bio").value.trim(),
          },
        });
        renderProfileCard(res.profile);
        setMsg($("edit-msg"), "Profile updated.", true);
      } catch (err) {
        setMsg($("edit-msg"), err.message);
      }
    });

    $("btn-start-2fa").addEventListener("click", async () => {
      setMsg($("twofa-msg"), "");
      try {
        const res = await window.CapriApi.request("/api/auth/2fa/setup", { method: "POST" });
        $("twofa-secret-out").textContent =
          "SECRET: " + res.secret + "\nURI: " + res.otpauthUri;
        show($("twofa-setup-box"));
      } catch (err) {
        setMsg($("twofa-msg"), err.message);
      }
    });

    $("btn-confirm-2fa").addEventListener("click", async () => {
      setMsg($("twofa-msg"), "");
      try {
        await window.CapriApi.request("/api/auth/2fa/enable", {
          method: "POST",
          body: { code: $("twofa-enable-code").value.trim() },
        });
        hide($("twofa-setup-box"));
        setMsg($("twofa-msg"), "2FA enabled with anti-replay protection.", true);
        await loadPage();
      } catch (err) {
        setMsg($("twofa-msg"), err.message);
      }
    });

    $("btn-disable-2fa").addEventListener("click", async () => {
      setMsg($("twofa-msg"), "");
      try {
        await window.CapriApi.request("/api/auth/2fa/disable", {
          method: "POST",
          body: { password: $("disable-2fa-pw").value },
        });
        $("disable-2fa-pw").value = "";
        setMsg($("twofa-msg"), "2FA disabled.", true);
        await loadPage();
      } catch (err) {
        setMsg($("twofa-msg"), err.message);
      }
    });
  }

  initEvents();
  loadPage();
})();

"use strict";

(function (root) {
  function escape(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]));
  }

  function stamp(value) {
    return value ? escape(value) : "Not checked yet";
  }

  function panelHtml(connection = {}, view = {}) {
    const active = connection.authorized === true;
    const status = connection.status || "not_connected";
    const busy = view.busy === true;
    const disabled = busy ? "disabled" : "";
    const statusText = active
      ? (status === "failed" ? "Check failed" : status === "ready" ? (connection.stale ? "Connected · last evidence may be stale" : "Connected · checked") : "Connected · awaiting check")
      : status === "revoked" ? "Access revoked" : "Not connected";
    const controls = active
      ? `<div class="form-actions"><button type="button" class="secondary-button" data-git-action="capture" ${disabled}>${busy ? "Checking…" : "Check repository"}</button><button type="button" class="text-button" data-git-action="revoke" ${disabled}>Disconnect / revoke access</button></div>`
      : `<form data-git-form><label for="build-git-path">Absolute repository path</label><input id="build-git-path" data-git-path required autocomplete="off" spellcheck="false" value="${escape(view.path || "")}" placeholder="C:\\projects\\my-project" ${disabled}><label class="build-git-consent" for="build-git-consent"><input id="build-git-consent" data-git-consent type="checkbox" ${view.consent ? "checked" : ""} ${disabled}> I authorize this repository for this BUILD project only.</label><button class="secondary-button" type="submit" data-git-submit ${disabled || !view.consent ? "disabled" : ""}>${busy ? "Connecting…" : "Authorize repository"}</button></form>`;
    return `<div class="section-heading"><div><span>CONNECTED CONTEXT</span><h2>Local Git evidence.</h2></div><span class="badge">${escape(statusText)}</span></div><p class="small-copy">ACC checks branch, HEAD and latest commit metadata, plus tracked-file paths and change metadata. It skips sensitive paths and runs no repository scripts. In live AI mode, a bounded Git metadata summary is used in this project’s ACC conversation. Source contents and diffs are never accessed. Git evidence cannot prove a feature works or tests passed.</p>${connection.repository_path ? `<p class="build-git-path">${escape(connection.repository_path)}</p>` : ""}${status === "revoked" ? '<p class="small-copy">To restore access, authorize the same repository path again.</p>' : ""}${active || connection.last_attempt_at ? `<dl class="build-git-checks"><div><dt>Last check attempted</dt><dd>${stamp(connection.last_attempt_at)}</dd></div><div><dt>Last successful check</dt><dd>${stamp(connection.last_success_at)}</dd></div>${connection.last_capture_at ? `<div><dt>Evidence captured</dt><dd>${stamp(connection.last_capture_at)}</dd></div>` : ""}</dl>` : ""}${connection.notice ? `<p class="notice" role="status">${escape(connection.notice)}</p>` : ""}${busy ? `<p class="small-copy" role="status">${view.action === "revoke" ? "Revoking repository access…" : "Checking authorized Git metadata…"}</p>` : ""}<div class="error-box" role="alert">${escape(view.error || "")}</div>${controls}`;
  }

  function mount({ host, projectId, connection = {}, request, win = root, onUpdate = () => {} }) {
    if (!host || !projectId) return null;
    let current = connection;
    let busy = false;
    let pendingPath = connection.status === "revoked" ? connection.repository_path || "" : "";
    let pendingConsent = false;

    function render(view = {}) {
      const page = { x: Number(win.scrollX) || 0, y: Number(win.scrollY) || 0 };
      host.innerHTML = panelHtml(current, { path: pendingPath, consent: pendingConsent, busy, ...view });
      const form = host.querySelector("[data-git-form]");
      const consent = host.querySelector("[data-git-consent]");
      const path = host.querySelector("[data-git-path]");
      const submit = host.querySelector("[data-git-submit]");
      consent?.addEventListener("change", () => {
        pendingConsent = consent.checked === true;
        submit.disabled = busy || !pendingConsent;
      });
      path?.addEventListener("input", () => { pendingPath = path.value; });
      form?.addEventListener("submit", (event) => {
        event.preventDefault();
        pendingPath = path.value;
        pendingConsent = consent.checked === true;
        if (!pendingConsent || !pendingPath.trim()) return;
        return perform("authorize", { repository_path: pendingPath.trim(), authorized: true });
      });
      host.querySelector('[data-git-action="capture"]')?.addEventListener("click", () => perform("capture"));
      host.querySelector('[data-git-action="revoke"]')?.addEventListener("click", () => perform("revoke"));
      if (typeof win.scrollTo === "function") win.scrollTo(page.x, page.y);
    }

    async function perform(action, body = {}) {
      if (busy) return;
      busy = true;
      render({ action });
      try {
        const suffix = action === "authorize" ? "" : `/${action}`;
        const result = await request(`/api/build/projects/${encodeURIComponent(projectId)}/repository${suffix}`, { method: "POST", body: JSON.stringify(body) });
        if (!result || !result.git_connection || typeof result.git_connection !== "object") throw new Error("ACC could not read the repository connection state. Try checking again.");
        current = result.git_connection;
        pendingPath = "";
        pendingConsent = false;
        onUpdate(current);
        busy = false;
        render();
      } catch (error) {
        busy = false;
        render({ error: error.message || "The repository connection could not be updated." });
      }
    }

    render();
    return { getConnection: () => current };
  }

  const api = { panelHtml, mount };
  root.ACCBuildGit = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis === "undefined" ? window : globalThis);

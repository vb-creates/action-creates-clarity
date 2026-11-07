"use strict";

(function (root) {
  function escape(value) {
    return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function panelHtml(connection = {}, view = {}) {
    const active = connection.authorized === true;
    const disabled = view.busy ? "disabled" : "";
    const controls = active
      ? `<div class="form-actions"><button type="button" class="secondary-button" data-codex-action="discover" ${disabled}>${view.busy ? "Checking…" : "Check activity metadata"}</button><button type="button" class="text-button" data-codex-action="revoke" ${disabled}>Disconnect / revoke access</button></div>`
      : `<form data-codex-form><label for="build-codex-root">Absolute local Codex data root</label><input id="build-codex-root" data-codex-root required autocomplete="off" spellcheck="false" value="${escape(view.sourceRoot || "")}" placeholder="C:\\Users\\you\\.codex" ${disabled}><label for="build-codex-repository">Approved repository for this project</label><input id="build-codex-repository" data-codex-repository required autocomplete="off" spellcheck="false" value="${escape(view.repository || "")}" placeholder="C:\\projects\\my-project" ${disabled}><label class="build-git-consent"><input data-codex-consent type="checkbox" ${view.consent ? "checked" : ""} ${disabled}> I authorize structural Codex metadata for this repository and this BUILD project only.</label><button type="submit" class="secondary-button" data-codex-submit ${disabled || !view.consent ? "disabled" : ""}>${view.busy ? "Connecting…" : "Authorize Codex metadata"}</button></form>`;
    const activityConsent = active && !connection.ingestion_authorized
      ? `<label class="build-git-consent"><input data-codex-activity-consent type="checkbox" ${view.activityConsent ? "checked" : ""} ${disabled}> I authorize bounded visible user requests and assistant reports for this repository only. Records may contain private text; filtering cannot detect every secret. No reasoning, command output or AI prompt ingestion.</label><button type="button" class="secondary-button" data-codex-action="authorize-ingestion" ${disabled || !view.activityConsent ? "disabled" : ""}>Authorize visible activity</button>` : "";
    const activity = connection.ingestion;
    const activityStatus = connection.ingestion_authorized
      ? `<p class="small-copy">Visible activity ingestion authorized. ${activity ? `Last check: ${escape(activity.checked_at)}. ${escape(activity.summary.events)} records retained in this pass.${activity.summary.pending ? " More activity may remain; check again to continue." : ""}` : "Not ingested yet."}</p><button type="button" class="secondary-button" data-codex-action="ingest" ${disabled}>Check visible activity</button>` : "";
    const summary = connection.summary;
    const skipped = summary ? Object.values(summary.skipped || {}).reduce((total, n) => total + n, 0) : 0;
    return `<div class="section-heading"><div><span>CONNECTED CONTEXT · FOUNDATION</span><h2>Local Codex connection.</h2></div><span class="badge">${escape(active ? connection.status === "failed" ? "Check failed" : "Authorized" : connection.status === "revoked" ? "Access revoked" : "Not connected")}</span></div><p class="small-copy">Read-only metadata discovery for your approved repository. ACC checks the local metadata index and journal file metadata, no transcript content under metadata-only consent. With separate visible-activity consent, ACC retains bounded requests/reports and action names, skips reasoning, command arguments/output, patches and attachments, and filters suspected secrets. Nothing from Codex enters AI prompts yet. Authorization does not scan files; use Check activity metadata when ready.</p>${connection.source_root ? `<p class="build-git-path">Codex root: ${escape(connection.source_root)}<br>Repository: ${escape(connection.repository_path)}</p>` : ""}${active || connection.last_attempt_at ? `<dl class="build-git-checks"><div><dt>Last attempt</dt><dd>${escape(connection.last_attempt_at || "Not checked yet")}</dd></div><div><dt>Last successful structural check</dt><dd>${escape(connection.last_success_at || "Not checked yet")}</dd></div></dl>` : ""}${summary ? `<p class="small-copy">${escape(summary.available_files)} candidate activity files available; ${escape(skipped)} skipped. Contents and development outcomes remain unverified.${summary.index_may_lag ? " The metadata checkpoint may lag live Codex activity." : ""}${summary.bounded ? " Discovery reached its bounded record limit." : ""}</p>` : ""}${connection.notice ? `<p class="notice" role="status">${escape(connection.notice)}</p>` : ""}${view.busy ? '<p class="small-copy" role="status">Updating authorized Codex connection…</p>' : ""}<div class="error-box" role="alert">${escape(view.error || "")}</div>${controls}${activityConsent}${activityStatus}`;
  }

  function mount({ host, projectId, connection = {}, request, win = root, onUpdate = () => {} }) {
    if (!host || !projectId) return null;
    let current = connection;
    let busy = false;
    let consent = false;
    let activityConsent = false;
    let sourceRoot = connection.status === "revoked" ? connection.source_root || "" : "";
    let repository = connection.status === "revoked" ? connection.repository_path || "" : "";

    function render(view = {}) {
      const x = Number(win.scrollX) || 0, y = Number(win.scrollY) || 0;
      host.innerHTML = panelHtml(current, { busy, consent, activityConsent, sourceRoot, repository, ...view });
      const form = host.querySelector("[data-codex-form]");
      const checkbox = host.querySelector("[data-codex-consent]");
      const rootInput = host.querySelector("[data-codex-root]");
      const repoInput = host.querySelector("[data-codex-repository]");
      checkbox?.addEventListener("change", () => {
        consent = checkbox.checked === true;
        host.querySelector("[data-codex-submit]").disabled = busy || !consent;
      });
      rootInput?.addEventListener("input", () => { sourceRoot = rootInput.value; });
      repoInput?.addEventListener("input", () => { repository = repoInput.value; });
      form?.addEventListener("submit", (event) => {
        event.preventDefault();
        sourceRoot = rootInput.value.trim();
        repository = repoInput.value.trim();
        consent = checkbox.checked === true;
        if (!consent || !sourceRoot || !repository) return;
        return perform("authorize", { source_root: sourceRoot, repository_path: repository, authorized: true });
      });
      const activityCheckbox = host.querySelector("[data-codex-activity-consent]");
      activityCheckbox?.addEventListener("change", () => {
        activityConsent = activityCheckbox.checked === true;
        host.querySelector('[data-codex-action="authorize-ingestion"]').disabled = busy || !activityConsent;
      });
      for (const action of ["discover", "revoke", "ingest", "authorize-ingestion"]) {
        host.querySelector(`[data-codex-action="${action}"]`)?.addEventListener("click", () => {
          if (action === "authorize-ingestion" && !activityConsent) return;
          return perform(action, action === "authorize-ingestion" ? { authorized: true } : {});
        });
      }
      if (typeof win.scrollTo === "function") win.scrollTo(x, y);
    }

    async function perform(action, body = {}) {
      if (busy) return;
      busy = true;
      render();
      try {
        const suffix = action === "authorize" ? "" : `/${action}`;
        const result = await request(`/api/build/projects/${encodeURIComponent(projectId)}/codex${suffix}`, { method: "POST", body: JSON.stringify(body) });
        if (!result?.codex_connection || typeof result.codex_connection !== "object") throw new Error("ACC could not read the Codex connection state.");
        current = result.codex_connection;
        consent = false;
        activityConsent = false;
        sourceRoot = current.status === "revoked" ? current.source_root || "" : "";
        repository = current.status === "revoked" ? current.repository_path || "" : "";
        onUpdate(current);
        busy = false;
        render();
      } catch (error) {
        busy = false;
        render({ error: error.message || "The Codex connection could not be updated." });
      }
    }
    render();
    return { getConnection: () => current };
  }

  const api = { panelHtml, mount };
  root.ACCBuildCodex = api;
  if (typeof module === "object" && module.exports) module.exports = api;
})(typeof globalThis === "undefined" ? window : globalThis);

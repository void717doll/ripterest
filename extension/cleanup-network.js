"use strict";

function installNetworkCleanup(api) {
  let pending = Promise.resolve();

  function sync() {
    // read the latest setting inside the queue so rapid toggles cannot leave stale rules.
    pending = pending.catch(() => {}).then(async () => {
      const settings = await api.storage.local.get("cleanupEnabled");
      const enabled = settings.cleanupEnabled !== false;
      await api.declarativeNetRequest.updateEnabledRulesets({
        enableRulesetIds: enabled ? ["minimal"] : [],
        disableRulesetIds: enabled ? [] : ["minimal"]
      });
    });
    pending.catch(error => console.error("ripterest cleanup:", error));
    return pending;
  }

  api.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.cleanupEnabled) sync();
  });
  api.runtime.onInstalled.addListener(sync);
  api.runtime.onStartup.addListener(sync);
  sync();
  return sync;
}

if (typeof module !== "undefined" && module.exports) module.exports = { installNetworkCleanup };
if (typeof browser !== "undefined" || typeof chrome !== "undefined") {
  installNetworkCleanup(typeof browser !== "undefined" ? browser : chrome);
}

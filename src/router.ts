type RouteHandler = (params: Record<string, string>) => void | Promise<void>;

const routes: Array<{ pattern: RegExp; handler: RouteHandler }> = [];
let started = false;

export function route(pattern: string, handler: RouteHandler) {
  const regexStr = pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)");
  routes.push({ pattern: new RegExp(`^${regexStr}$`), handler });
}

export function clearRoutes() {
  routes.length = 0;
}

const tabs = new Set(["/crate", "/on-deck", "/journal", "/add-reco"]);

export function getCurrentPath() {
  return window.location.hash.slice(1) || "/crate";
}

export function getActiveTab() {
  const path = getCurrentPath();
  if (tabs.has(path)) return path;

  const parentTab = window.history.state?.discoveriesTab;
  return tabs.has(parentTab) ? parentTab as string : "/crate";
}

export function navigate(path: string) {
  if (window.location.hash.slice(1) === path) return;
  const parentTab = getActiveTab();
  window.location.hash = path;
  if (!tabs.has(path)) {
    window.history.replaceState({ ...window.history.state, discoveriesTab: parentTab }, "");
  }
}

export function start() {
  const handleHash = () => {
    const hash = getCurrentPath();
    for (const r of routes) {
      const match = hash.match(r.pattern);
      if (match) {
        try {
          const result = r.handler(match.groups || {});
          if (result instanceof Promise) {
            result.catch((err) => {
              console.error("Route error:", err);
              const screen = document.querySelector("#screen");
              if (screen) {
                screen.innerHTML = `<p class="error">Error: ${err.message}</p>`;
              }
            });
          }
        } catch (err: any) {
          console.error("Route error:", err);
          const screen = document.querySelector("#screen");
          if (screen) {
            screen.innerHTML = `<p class="error">Error: ${err.message}</p>`;
          }
        }
        return;
      }
    }
  };

  if (!started) {
    window.addEventListener("hashchange", handleHash);
    started = true;
  }
  handleHash();
}

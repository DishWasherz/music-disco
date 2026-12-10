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

export function navigate(path: string) {
  window.location.hash = path;
}

export function start() {
  const handleHash = () => {
    const hash = window.location.hash.slice(1) || "/crate";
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

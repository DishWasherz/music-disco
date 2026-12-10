type RouteHandler = (params: Record<string, string>) => void;

const routes: Array<{ pattern: RegExp; handler: RouteHandler }> = [];

export function route(pattern: string, handler: RouteHandler) {
  const regexStr = pattern.replace(/:(\w+)/g, "(?<$1>[^/]+)");
  routes.push({ pattern: new RegExp(`^${regexStr}$`), handler });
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
        r.handler(match.groups || {});
        return;
      }
    }
  };

  window.addEventListener("hashchange", handleHash);
  handleHash();
}

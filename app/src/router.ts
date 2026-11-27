// A tiny client-side router: three routes, history API, no dependency.

import { useEffect, useState } from "react";

export type Route =
  | { name: "home" }
  | { name: "watch"; matchId: string }
  | { name: "replay"; matchId: string }
  | { name: "missing" };

export function parseRoute(pathname: string): Route {
  if (pathname === "/" || pathname === "") return { name: "home" };
  const m = /^\/(watch|replay)\/([^/]+)\/?$/.exec(pathname);
  if (m) {
    try {
      return { name: m[1] as "watch" | "replay", matchId: decodeURIComponent(m[2]).slice(0, 64) };
    } catch {
      return { name: "missing" };
    }
  }
  return { name: "missing" };
}

export function navigate(path: string): void {
  window.history.pushState(null, "", path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function useLocation(): { route: Route; search: URLSearchParams } {
  const read = () => ({ route: parseRoute(window.location.pathname), search: new URLSearchParams(window.location.search) });
  const [loc, setLoc] = useState(read);
  useEffect(() => {
    const on = () => setLoc(read());
    window.addEventListener("popstate", on);
    return () => window.removeEventListener("popstate", on);
  }, []);
  return loc;
}

// The local app fetches canonical Markdown through /api/data; HTML contains no snapshot.
export function buildAppShell({ phone = false } = {}) {
  return `<!doctype html>
<html lang="en" data-theme="blue"><head><meta charset="utf-8">${phone ? '<meta name="pm-access" content="tailscale">' : ""}<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#0a1628"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-capable" content="yes"><link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/assets/pm-icon.svg"><title>ERA — In the making</title><link rel="stylesheet" href="/app/assets/pm.css"></head><body><div id="app"></div><noscript>Enable JavaScript to open ERA.</noscript><script type="module" src="/app/assets/pm.js"></script></body></html>`;
}
// The script names its own build, so a tab reports exactly the code it runs (R142).
const stamped = bundle => bundle.build ? `globalThis.__PM_BUILD__=${JSON.stringify(bundle.build)};\n${bundle.js}` : bundle.js;
export function appAsset(path, bundle) {
  return path === "/app/assets/pm.js"
    ? { type: "text/javascript; charset=utf-8", body: stamped(bundle) }
    : path === "/app/assets/pm.css"
      ? { type: "text/css; charset=utf-8", body: bundle.css }
      : path === "/app/assets/brain-room.js" && bundle.room
        ? { type: "text/javascript; charset=utf-8", body: bundle.room }
        : null;
}

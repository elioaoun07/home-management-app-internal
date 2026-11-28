// Mobile setup on synthetic HTTPS origins. No live login, tailnet, or database calls.
import assert from "node:assert/strict";
import { build } from "esbuild";

const { chromium } = await import(process.env.ERA_PLAYWRIGHT_MODULE || "playwright");
const origin = "https://hosted.example";
const laptop = "https://fixture.test-tailnet.ts.net:8443";
const bundle = await build({
  stdin: { contents: `import React from 'react'; import { createRoot } from 'react-dom/client';
    import Page from './src/app/pm/live/page'; createRoot(document.getElementById('root')).render(<Page />);`,
    resolveDir: process.cwd(), loader: "tsx" },
  define: { "process.env.PM_TAILSCALE_URL": "window.hostedPm", "process.env.NODE_ENV": '"production"' },
  bundle: true, write: false, jsx: "automatic", format: "iife",
});
const browser = await chromium.launch({ channel: process.env.ERA_PLAYWRIGHT_CHANNEL || "chrome", headless: true });
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const html = (body) => ({ contentType: "text/html", body: `<meta name="viewport" content="width=device-width,initial-scale=1">${body}` });
  await context.route("**/*", async (request) => {
    const url = new URL(request.request().url());
    if (url.origin === laptop && url.pathname === "/") return request.fulfill(html("Private PM"));
    assert.equal(url.origin, origin);
    assert.equal(request.request().method(), "GET");
    if (url.pathname === "/bundle.js") return request.fulfill({ contentType: "application/javascript", body: bundle.outputFiles[0].text });
    assert.equal(url.pathname, "/pm/live");
    return request.fulfill(html(`<div id="root"></div><script>window.hostedPm=${JSON.stringify(url.searchParams.get("invalid-config") || "")}</script><script src="/bundle.js"></script>`));
  });

  const phone = await context.newPage();
  await phone.goto(`${origin}/pm/live?ui=legacy&destination=${encodeURIComponent(laptop)}#/delivery/run/42`);
  const address = phone.getByRole("textbox");
  await address.fill("https://public.example:8443");
  await phone.getByRole("button", { name: "Connect" }).click();
  await phone.getByRole("alert").waitFor();
  assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);

  await address.fill(laptop);
  await phone.getByRole("button", { name: "Connect" }).click();
  await phone.waitForURL(`${laptop}/#/delivery/run/42`);
  await phone.goto(`${origin}/pm/live?view=delivery&session=abc`);
  await phone.waitForURL(`${laptop}/#/delivery/session/abc`);

  await phone.goto(`${origin}/pm/live?connect=1`);
  await address.waitFor();
  assert.equal(await address.inputValue(), laptop);
  await phone.goto(`${origin}/pm/live?invalid-config=1`);
  await phone.getByText(/Correct .* in the hosted app/).waitFor();
  assert.equal(await address.count(), 0);
  await context.close();
  console.log("Phone handoff passed at 390 × 844: first connection, invalid input, saved device, hash and session links, address change, hosted configuration precedence.");
} finally {
  await browser.close();
}

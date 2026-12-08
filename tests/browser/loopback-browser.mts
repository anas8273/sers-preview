import puppeteer from "puppeteer";

export function launchLoopbackBrowser() {
  // Apply the same network boundary to tabs opened by the application or the
  // test. External stylesheets must not block these local protocol checks.
  return puppeteer.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--no-proxy-server",
      "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost"],
  });
}

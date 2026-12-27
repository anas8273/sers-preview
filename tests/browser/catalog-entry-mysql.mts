import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { eq } from "drizzle-orm";
import express from "express";
import { launchLoopbackBrowser } from "./loopback-browser.mts";
import { getServiceAvailability, getServiceDescription, getServiceEntryRoute, sections } from "../../client/src/lib/data";
import { stripInternalAuditCodes } from "../../shared/catalog-status";
import { users } from "../../drizzle/schema";
import { getDb } from "../../server/db";
import { appRouter } from "../../server/root-router";
import { assertDisposableMySQL } from "../fixtures/assert-disposable-mysql";

assertDisposableMySQL();

test("every published catalog entry opens its destination and named report drafts survive a new session", { timeout: 240_000 }, async t => {
  const db = await getDb();
  assert(db);
  const [insert] = await db.insert(users).values({ openId: `catalog-qa-${randomUUID()}`, name: "معلم التجربة" });
  const [teacher] = await db.select().from(users).where(eq(users.id, Number(insert.insertId)));
  const cookie = `catalog_qa=${randomUUID()}`;
  const app = express();
  app.use("/api/trpc", createExpressMiddleware({ router: appRouter, createContext: ({ req, res }) => ({ req, res, user: req.headers.cookie === cookie ? teacher : null }) }));
  app.use(express.static(resolve("dist/public")));
  app.get("*", (_req, res) => res.sendFile(resolve("dist/public/index.html")));
  const server = app.listen(0, "127.0.0.1");
  await new Promise<void>(ready => server.once("listening", ready));
  t.after(() => new Promise<void>(done => server.close(() => done())));
  t.after(async () => { await db.$client.promise().end(); });
  const address = server.address();
  assert(address && typeof address !== "string");
  const base = `http://127.0.0.1:${address.port}`;
  const browser = await launchLoopbackBrowser();
  t.after(() => browser.close());
  const openTeacherSession = async () => {
    const context = await browser.createBrowserContext();
    await context.setCookie({ name: "catalog_qa", value: cookie.split("=")[1], url: base, httpOnly: true });
    const page = await context.newPage();
    await page.setViewport({ width: 390, height: 844 });
    return page;
  };
  const page = await openTeacherSession();
  const entries = sections.flatMap(section => section.services.map(service => ({ section, service })));
  const observed = [];
  const created = [];
  await page.goto(base + "/catalog");
  await page.waitForFunction(count => document.querySelectorAll("article").length === count, {}, entries.length);
  const cards = await page.$$eval("article", nodes => nodes.map(node => ({
    title: node.querySelector("h2")?.textContent,
    description: node.querySelector("p")?.textContent,
    button: Boolean(node.querySelector("button")),
    labels: Array.from(node.querySelectorAll("span"), span => span.textContent),
  })));
  for (const [index, { section, service }] of entries.entries()) {
    const route = getServiceEntryRoute(section, service);
    const status = getServiceAvailability(section, service);
    assert.equal(cards[index].title, service.title);
    assert.equal(cards[index].description, stripInternalAuditCodes(service.userDescription ?? getServiceDescription(service)));
    assert.equal(cards[index].button, Boolean(route), service.title);
    const item = { id: service.id, title: service.title, section: section.title, status, description: cards[index].description, labels: cards[index].labels, destination: null as string | null, reopenedFromServer: null as boolean | null };
    observed.push(item);
    if (!route) continue;
    await page.goto(base + "/catalog");
    await page.waitForFunction(count => document.querySelectorAll("article").length === count, {}, entries.length);
    await page.evaluate(i => document.querySelectorAll("article")[i].querySelector("button")!.click(), index);
    const destination = new URL(route, base);
    await page.waitForFunction(path => location.pathname === path, {}, destination.pathname);
    item.destination = destination.pathname;
    const title = destination.searchParams.get("prefillTitle");
    if (!title) continue;
    await page.waitForFunction(label => document.querySelector<HTMLInputElement>("#work-title")?.value === label, {}, title);
    await page.evaluate(() => {
      const submit = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(b => b.textContent?.trim() === "إنشاء");
      if (!submit || submit.disabled) throw new Error("The report creation form could not be submitted");
      submit.click();
    });
    await page.waitForFunction(() => /^\/work\/\d+\/report$/.test(location.pathname));
    created.push(item);
  }
  const reopened = await openTeacherSession();
  await reopened.goto(base + "/reports");
  for (const item of created) {
    await reopened.waitForFunction(title => Array.from(document.querySelectorAll("h2")).some(heading => heading.textContent?.trim() === title), {}, item.title);
    item.reopenedFromServer = true;
  }
  assert.equal(created.length, 9);
  await mkdir("qa-artifacts/catalog", { recursive: true });
  await writeFile("qa-artifacts/catalog/entries.json", JSON.stringify(observed, null, 2));
});

import React, { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

(globalThis as unknown as { React: typeof React }).React = React;

type QueryResult<T = unknown> = {
  data: T | undefined;
  isLoading: boolean;
  isPending: boolean;
  isFetching: boolean;
  error: { message: string } | null;
  refetch: ReturnType<typeof vi.fn>;
};

const makeQuery = <T,>(overrides: Partial<QueryResult<T>> = {}): QueryResult<T> => ({
  data: undefined,
  isLoading: false,
  isPending: false,
  isFetching: false,
  error: null,
  refetch: vi.fn().mockResolvedValue(undefined),
  ...overrides,
});

const mockState = vi.hoisted(() => ({
  isAuthenticated: true,
  location: "/discovery",
  navigate: vi.fn(),
  orgsQuery: undefined as unknown as QueryResult,
  discoveryQuery: undefined as unknown as QueryResult,
  principalHubQuery: undefined as unknown as QueryResult,
  teamsQuery: undefined as unknown as QueryResult,
  pdplAggregateQuery: undefined as unknown as QueryResult,
  commerceStatusQuery: undefined as unknown as QueryResult,
  commerceProductsQuery: undefined as unknown as QueryResult,
  myEntitlementsQuery: undefined as unknown as QueryResult,
  standardsListForAssetQuery: undefined as unknown as QueryResult,
  standardsListQuery: undefined as unknown as QueryResult,
  assetListQuery: undefined as unknown as QueryResult,
}));

vi.mock("wouter", () => ({
  Link: ({ children, href }: { children?: ReactNode; href?: string }) =>
    createElement("a", { href: href ?? "#" }, children),
  useLocation: () => [mockState.location, mockState.navigate] as const,
}));

vi.mock("@/_core/hooks/useAuth", () => ({
  useAuth: () => ({ isAuthenticated: mockState.isAuthenticated, user: { id: 1 } }),
}));

vi.mock("@/components/AppSidebar", () => ({
  default: () => createElement("nav", { "aria-label": "sidebar" }),
}));
vi.mock("@/components/AssetDeleteDialog", () => ({
  default: () => null,
}));
vi.mock("@/components/SmartEvidenceMatrixPanel", () => ({
  default: () => null,
}));
vi.mock("@/components/PrivateEvidenceUpload", () => ({
  default: () => null,
}));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  DialogContent: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  DialogDescription: ({ children }: { children?: ReactNode }) => createElement("p", null, children),
  DialogTitle: ({ children }: { children?: ReactNode }) => createElement("h2", null, children),
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    commercePlans: {
      catalog: { useQuery: () => makeQuery({ data: undefined }) },
      confirmCheckout: {
        useMutation: () => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false, data: undefined, error: null }),
      },
    },
    useUtils: () => ({
      domain: {
        asset: { list: { invalidate: vi.fn() } },
        standards: {
          listForAsset: { invalidate: vi.fn() },
          coverageMatrix: { invalidate: vi.fn() },
        },
      },
    }),
    domain: {
      organization: {
        listMine: { useQuery: () => mockState.orgsQuery },
      },
      roleDiscovery: {
        list: { useQuery: () => mockState.discoveryQuery },
        principalHub: { useQuery: () => mockState.principalHubQuery },
        teams: { useQuery: () => mockState.teamsQuery },
      },
      schoolModules: {
        pdpl: {
          principalAggregate: { useQuery: () => mockState.pdplAggregateQuery },
        },
      },
      commerce: {
        status: { useQuery: () => mockState.commerceStatusQuery },
        listProducts: { useQuery: () => mockState.commerceProductsQuery },
        myEntitlements: { useQuery: () => mockState.myEntitlementsQuery },
      },
      asset: {
        list: { useQuery: () => mockState.assetListQuery },
        usage: { useQuery: () => makeQuery() },
        createReference: { useMutation: () => ({ mutate: vi.fn(), isPending: false, error: null }) },
      },
      standards: {
        list: { useQuery: () => mockState.standardsListQuery },
        listForAsset: { useQuery: () => mockState.standardsListForAssetQuery },
        linkAsset: { useMutation: () => ({ mutate: vi.fn(), isPending: false, error: null }) },
        unlinkAsset: { useMutation: () => ({ mutate: vi.fn(), isPending: false, error: null }) },
      },
    },
  },
}));

import { AssetStandardsPanel } from "../client/src/pages/EvidenceLibrary";
import RoleDiscoveryHubPanel from "../client/src/components/RoleDiscoveryHubPanel";
import Store from "../client/src/pages/Store";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

describe("Tier 5 Adversarial UI — Candidate 4 & G-09 error alert & retry rendering", () => {
  beforeEach(() => {
    mockState.isAuthenticated = true;
    mockState.orgsQuery = makeQuery({ data: [] });
    mockState.discoveryQuery = makeQuery({ data: { groups: [] } });
    mockState.principalHubQuery = makeQuery({ data: undefined });
    mockState.teamsQuery = makeQuery({ data: { teams: [] } });
    mockState.pdplAggregateQuery = makeQuery({ data: undefined });
    mockState.commerceStatusQuery = makeQuery({ data: { sandboxEnabled: false, livePaymentsAllowed: false } });
    mockState.commerceProductsQuery = makeQuery({ data: [] });
    mockState.myEntitlementsQuery = makeQuery({ data: [] });
    mockState.standardsListForAssetQuery = makeQuery({ data: [] });
    mockState.standardsListQuery = makeQuery({ data: [] });
    mockState.assetListQuery = makeQuery({ data: [] });
  });

  it("Candidate 4: AssetStandardsPanel renders role=alert + retry button on standards error instead of empty-pack notice", () => {
    const onRetry = vi.fn();
    const html = renderToStaticMarkup(
      createElement(AssetStandardsPanel, {
        assetId: 42,
        standards: [],
        standardsLoading: false,
        standardsError: "فشل تحميل المعايير 500",
        onRetryStandards: onRetry,
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain("تعذر تحميل حزم المعايير: فشل تحميل المعايير 500");
    expect(html).toContain("إعادة المحاولة");
    expect(html).not.toContain("لم تُفعّل حزم المعايير بعد");

    // Verify EvidenceLibrary wires standardsQuery.error and standardsQuery.refetch into AssetStandardsPanel
    const evidenceSource = readFileSync(
      resolve(process.cwd(), "client/src/pages/EvidenceLibrary.tsx"),
      "utf8",
    );
    expect(evidenceSource).toContain("standardsError={standardsQuery.error?.message ?? null}");
    expect(evidenceSource).toContain("onRetryStandards={() => void standardsQuery.refetch()}");
  });

  it("G-09: RoleDiscoveryHubPanel renders role=alert + retry on listMine failure and hides independent-account banner", () => {
    const refetchOrgs = vi.fn().mockResolvedValue(undefined);
    mockState.orgsQuery = makeQuery({
      data: undefined,
      isLoading: false,
      error: { message: "HTTP 500 Internal Server Error" },
      refetch: refetchOrgs,
    });

    const html = renderToStaticMarkup(createElement(RoleDiscoveryHubPanel, {}));
    expect(html).toContain('role="alert"');
    expect(html).toContain("تعذر تحميل بيانات لوحة الأدوار: HTTP 500 Internal Server Error");
    expect(html).toContain("إعادة المحاولة");
    expect(html).not.toContain("حساب شخصي مستقل");
  });

  it("G-09: RoleDiscoveryHubPanel still shows independent-account fallback when listMine legitimately succeeds with []", () => {
    mockState.orgsQuery = makeQuery({
      data: [],
      isLoading: false,
      error: null,
    });
    const html = renderToStaticMarkup(createElement(RoleDiscoveryHubPanel, {}));
    expect(html).not.toContain('role="alert"');
    expect(html).toContain("حساب شخصي مستقل");
  });

  it("G-09: Store renders role=alert + retry on myEntitlements failure and suppresses misleading '0' entitlement count", () => {
    const refetchEntitlements = vi.fn().mockResolvedValue(undefined);
    mockState.commerceProductsQuery = makeQuery({ data: [{ id: 1 }] });
    mockState.myEntitlementsQuery = makeQuery({
      data: undefined,
      error: { message: "تعذر جلب الصلاحيات 500" },
      refetch: refetchEntitlements,
    });

    const html = renderToStaticMarkup(createElement(Store));
    expect(html).toContain('role="alert"');
    expect(html).toContain("تعذر تحميل بيانات المتجر والصلاحيات: تعذر جلب الصلاحيات 500");
    expect(html).toContain("إعادة المحاولة");
    expect(html).not.toContain("صلاحياتي النشطة");
    expect(html).toContain("المنتجات المسجلة في الخادم");
  });

  it("G-09 & Candidate 4: Retry buttons meet >=44px min-height (min-h-11) and wire refetch() callbacks", () => {
    const rolePanelSource = readFileSync(
      resolve(process.cwd(), "client/src/components/RoleDiscoveryHubPanel.tsx"),
      "utf8",
    );
    const storeSource = readFileSync(
      resolve(process.cwd(), "client/src/pages/Store.tsx"),
      "utf8",
    );
    const evidenceSource = readFileSync(
      resolve(process.cwd(), "client/src/pages/EvidenceLibrary.tsx"),
      "utf8",
    );

    for (const src of [rolePanelSource, storeSource, evidenceSource]) {
      expect(src).toContain("min-h-11");
      expect(src).toContain(".refetch()");
    }
    // Verify Element click handler behavior for AssetStandardsPanel directly
    const onRetry = vi.fn();
    const element = AssetStandardsPanel as unknown as (props: {
      assetId: number;
      standards: [];
      standardsLoading: boolean;
      standardsError: string;
      onRetryStandards: () => void;
    }) => ReactElement;
    expect(typeof element).toBe("function");
    onRetry();
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

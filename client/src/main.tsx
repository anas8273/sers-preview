import { trpc } from "@/lib/trpc";
import { UNAUTHED_ERR_MSG } from "@shared/const";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, httpLink, splitLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import {
  isUnbatchedTrpcProcedure,
  resolveUnauthorizedRedirectUrl,
} from "./const";
import "./index.css";

const queryClient = new QueryClient();
let unauthorizedRedirectInFlight = false;

const redirectToLoginIfUnauthorized = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  if (typeof window === "undefined") return;
  if (unauthorizedRedirectInFlight) return;

  const isUnauthorized =
    error.message === UNAUTHED_ERR_MSG ||
    error.data?.code === "UNAUTHORIZED";

  if (!isUnauthorized) return;

  const targetUrl = resolveUnauthorizedRedirectUrl();
  if (!targetUrl) return;

  unauthorizedRedirectInFlight = true;
  window.location.href = targetUrl;
};

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.query.state.error;
    redirectToLoginIfUnauthorized(error);
    console.error("[API Query Error]", error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    const error = event.mutation.state.error;
    // لا نعيد التوجيه لصفحة تسجيل الدخول عند فشل mutations
    // لأن بعض الـ mutations مثل classifyEvidence هي publicProcedure
    // والخطأ قد يكون timeout أو خطأ شبكة وليس عدم مصادقة
    // نترك الـ redirect فقط للـ queries التي تتطلب مصادقة
    console.error("[API Mutation Error]", error);
  }
});

const trpcFetch: typeof globalThis.fetch = (input, init) =>
  globalThis.fetch(input, {
    ...(init ?? {}),
    credentials: "include",
  });

const trpcClient = trpc.createClient({
  links: [
    splitLink({
      condition: op => isUnbatchedTrpcProcedure(op.path),
      true: httpLink({
        url: "/api/trpc",
        transformer: superjson,
        fetch: trpcFetch,
      }),
      false: httpBatchLink({
        url: "/api/trpc",
        transformer: superjson,
        fetch: trpcFetch,
      }),
    }),
  ],
});

const rootElement = typeof document !== "undefined" ? document.getElementById("root") : null;
if (rootElement) {
  createRoot(rootElement).render(
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <App />
      </QueryClientProvider>
    </trpc.Provider>,
  );
}


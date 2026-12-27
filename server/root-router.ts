import { mergeRouters, router } from "./_core/trpc";
import { domainRouter } from "./domain-router";
import { publicOutputRouter } from "./public-output-router";
import { reviewSupportRouter } from "./review-support-router";
import { shareOutputRouter } from "./share-output-router";
import { appRouter as legacyAppRouter } from "./routers";
import { accountRouter } from "./account-router";
import { evidenceUploadRouter } from "./evidence-upload-router";
import { notificationRouter } from "./notification-router";
import { workVersionDocxRouter } from "./work-version-docx-router";
import { aiAccessRouter } from "./ai-admission";
import { assignmentRouter } from "./assignment-router";
import { shareGrantRouter } from "./share-grant-router";
import { supportRouter } from "./support-router";
import { studioRouter } from "./studio-router";
import { etecPlanRouter } from "./etec-plan-generator";
import { upgradeRouter } from "./upgrade-router";

const domainRootRouter = router({ domain: domainRouter });
const publicOutputRootRouter = router({ publicOutput: publicOutputRouter });
const reviewSupportRootRouter = router({ reviewSupport: reviewSupportRouter });
const shareOutputRootRouter = router({ shareOutput: shareOutputRouter });

export const appRouter = mergeRouters(
  legacyAppRouter,
  domainRootRouter,
  publicOutputRootRouter,
  reviewSupportRootRouter,
  shareOutputRootRouter,
  router({
    account: accountRouter,
    evidenceUpload: evidenceUploadRouter,
    notification: notificationRouter,
    workVersionDocx: workVersionDocxRouter,
    aiAccess: aiAccessRouter,
    assignment: assignmentRouter,
    shareGrant: shareGrantRouter,
    support: supportRouter,
    studio: studioRouter,
    etecPlan: etecPlanRouter,
    upgrade: upgradeRouter,
  }),
);
export type AppRouter = typeof appRouter;

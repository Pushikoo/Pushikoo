import { useEffect } from "react";
import { useBlocker } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";

/**
 * Guards a page with unsaved changes.
 * In-app navigation (sidebar, links, back/forward) is blocked with an in-app
 * confirm dialog. Closing or reloading the tab can only use the browser's own
 * prompt, which browsers do not allow pages to customize.
 * Requires a data router (createBrowserRouter / createMemoryRouter).
 */
export function useUnsavedChangesGuard(isDirty: boolean) {
  const { t } = useTranslation();
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isDirty && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isDirty]);

  return (
    <ConfirmDialog
      open={blocker.state === "blocked"}
      onOpenChange={(open) => {
        if (!open && blocker.state === "blocked") blocker.reset();
      }}
      title={t("common.leavePageTitle")}
      description={t("common.leavePageDesc")}
      confirmLabel={t("common.leavePage")}
      cancelLabel={t("common.keepEditing")}
      onConfirm={() => {
        if (blocker.state === "blocked") blocker.proceed();
      }}
    />
  );
}

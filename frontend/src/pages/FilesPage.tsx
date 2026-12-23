import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ChevronRight,
  Copy,
  Eye,
  FileText,
  FolderOpen,
  LayoutGrid,
  List,
  Search,
} from "lucide-react";
import { toast } from "@/components/ui/toast";
import { useFilesQuery } from "@/api/hooks";
import type { FileRecord, FileStatus } from "@/api/types";
import { PaginationBar } from "@/components/common/PaginationBar";
import {
  EmptyState,
  ErrorState,
  PageHeader,
  TableSkeleton,
} from "@/components/common/StateViews";
import { useDebouncedSearch } from "@/hooks/useDebouncedSearch";
import { useClampPage, usePaginationParams } from "@/hooks/usePaginationParams";
import { useUrlState } from "@/hooks/useUrlState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn, formatBytes, formatDateTime, getIntlLocale } from "@/lib/utils";

function FilesGridSkeleton() {
  return (
    <div className="grid gap-3.5 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="overflow-hidden rounded-lg border bg-card">
          <Skeleton className="aspect-video w-full rounded-none" />
          <div className="flex flex-col gap-2 p-3">
            <Skeleton className="h-3.5 w-32" />
            <Skeleton className="h-3 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function FilesPage() {
  const { t, i18n } = useTranslation();
  const locale = getIntlLocale(i18n.language);

  const [urlSearch, setUrlSearch] = useUrlState("q", "", {
    resetParams: ["page"],
  });
  const [statusFilter, setStatusFilter] = useUrlState("status", "all", {
    resetParams: ["page"],
  });
  // FIL-1 / D-9: Default to list view, stored in URL
  const [viewModeParam, setViewModeParam] = useUrlState("view", "list");
  const viewMode: "list" | "grid" =
    viewModeParam === "grid" ? "grid" : "list";
  const [previewFile, setPreviewFile] = useState<FileRecord | null>(null);
  const [techOpen, setTechOpen] = useState(false);

  const searchState = useDebouncedSearch(urlSearch, 300, (committed) => {
    if (committed !== urlSearch) setUrlSearch(committed);
  });

  const pagination = usePaginationParams();
  const filesQuery = useFilesQuery({
    status: statusFilter === "all" ? undefined : (statusFilter as FileStatus),
    search: searchState.debouncedValue.trim() || undefined,
    limit: pagination.limit,
    offset: pagination.offset,
  });

  const total = filesQuery.data?.total ?? 0;
  useClampPage(
    pagination.page,
    pagination.pageSize,
    filesQuery.data?.total,
    !filesQuery.isLoading && !filesQuery.isPlaceholderData,
    pagination.setPage,
  );

  const statusItems = [
    { value: "all", label: t("files.allStatuses") },
    { value: "attached", label: t("files.status.attached") },
    { value: "pending", label: t("files.status.pending") },
  ];

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.add({ title: t("common.copied"), type: "success" });
    } catch {
      toast.add({ title: text, type: "info" });
    }
  };

  const files = filesQuery.data?.items ?? [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("files.title")}
        description={t("files.retentionNote")}
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <InputGroup className="h-9 rounded-md bg-card sm:max-w-xs">
            <InputGroupAddon align="inline-start">
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              value={searchState.inputValue}
              onChange={(e) => searchState.handleChange(e.target.value)}
              onCompositionStart={searchState.handleCompositionStart}
              onCompositionEnd={(e) =>
                searchState.handleCompositionEnd(e.currentTarget.value)
              }
              placeholder={t("files.searchPlaceholder")}
            />
          </InputGroup>
          <Select
            items={statusItems}
            value={statusFilter}
            onValueChange={(v) => v && setStatusFilter(v)}
          >
            <SelectTrigger className="h-9 w-44 rounded-md bg-card">
              <SelectValue />
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectGroup>
                {statusItems.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </div>

        <ToggleGroup
          variant="outline"
          size="default"
          spacing={0}
          value={[viewMode]}
          onValueChange={(vals) => {
            if (vals[0] === "grid" || vals[0] === "list") {
              setViewModeParam(vals[0]);
            }
          }}
        >
          <ToggleGroupItem value="list" aria-label={t("files.viewList")}>
            <List />
          </ToggleGroupItem>
          <ToggleGroupItem value="grid" aria-label={t("files.viewGrid")}>
            <LayoutGrid />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {/* ALT-4: Pagination bar lives inside the same Card container */}
      <Card className="gap-0 py-0">
        {filesQuery.isLoading ? (
          viewMode === "grid" ? (
            <FilesGridSkeleton />
          ) : (
            <TableSkeleton rows={6} cols={6} />
          )
        ) : filesQuery.isError ? (
          <ErrorState
            error={filesQuery.error}
            onRetry={() => void filesQuery.refetch()}
          />
        ) : files.length === 0 ? (
          <EmptyState
            icon={<FolderOpen />}
            title={
              searchState.debouncedValue.trim() || statusFilter !== "all"
                ? t("common.noResults")
                : t("files.emptyTitle")
            }
            description={
              searchState.debouncedValue.trim() || statusFilter !== "all"
                ? undefined
                : t("files.emptyDesc")
            }
            action={
              searchState.debouncedValue.trim() || statusFilter !== "all" ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    searchState.reset("");
                    setUrlSearch("");
                    setStatusFilter("all");
                  }}
                >
                  {t("common.clearFilters")}
                </Button>
              ) : undefined
            }
          />
        ) : viewMode === "grid" ? (
          <div className="grid gap-3.5 p-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {files.map((file) => {
              const isImg = file.mime.startsWith("image/") && file.preview_url;
              if (!isImg) {
                return (
                  <Card
                    key={file.id}
                    className="flex flex-row items-center gap-3 self-start p-3 shadow-none"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setTechOpen(false);
                        setPreviewFile(file);
                      }}
                      className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-md bg-muted text-muted-foreground hover:text-foreground"
                    >
                      <FileText className="size-5" />
                    </button>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          setTechOpen(false);
                          setPreviewFile(file);
                        }}
                        className="truncate text-left text-sm font-medium hover:text-primary"
                      >
                        {file.filename}
                      </button>
                      <span className="truncate text-xs text-muted-foreground tabular-nums">
                        {formatBytes(file.size)} ·{" "}
                        {t("files.refCount", { count: file.ref_count })}
                      </span>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={t("files.copyUri")}
                      onClick={() => void copyText(`pushikoo://files/${file.id}`)}
                    >
                      <Copy />
                    </Button>
                  </Card>
                );
              }

              return (
                <Card
                  key={file.id}
                  className="group flex flex-col gap-0 overflow-hidden py-0 shadow-none"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setTechOpen(false);
                      setPreviewFile(file);
                    }}
                    className="relative flex aspect-video cursor-pointer items-center justify-center overflow-hidden border-b border-border/70 bg-muted/60"
                  >
                    <img
                      src={file.preview_url}
                      alt={file.filename}
                      className="size-full object-cover"
                    />
                  </button>
                  <CardContent className="flex flex-1 items-start justify-between gap-2 p-3">
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setTechOpen(false);
                            setPreviewFile(file);
                          }}
                          className="truncate text-left text-xs font-medium hover:text-primary"
                        >
                          {file.filename}
                        </button>
                        {file.status === "pending" && (
                          <Badge variant="warning">
                            {t(`files.status.${file.status}`)}
                          </Badge>
                        )}
                      </div>
                      <span className="truncate text-xs text-muted-foreground tabular-nums">
                        {formatBytes(file.size)}
                        {file.width && file.height
                          ? ` · ${file.width}×${file.height}`
                          : ""}
                        {" · "}
                        {t("files.refCount", { count: file.ref_count })}
                      </span>
                    </div>

                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            className="shrink-0 text-muted-foreground hover:text-foreground"
                            aria-label={t("files.copyUri")}
                            onClick={() =>
                              void copyText(`pushikoo://files/${file.id}`)
                            }
                          />
                        }
                      >
                        <Copy />
                      </TooltipTrigger>
                      <TooltipContent>{t("files.copyUri")}</TooltipContent>
                    </Tooltip>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{t("files.colFile")}</TableHead>
                <TableHead>{t("files.colType")}</TableHead>
                <TableHead className="text-right">
                  {t("files.colSize")}
                </TableHead>
                <TableHead className="text-right">
                  {t("files.colRefs")}
                </TableHead>
                <TableHead>{t("files.colCreated")}</TableHead>
                <TableHead className="sticky right-0 bg-muted/95 pr-4 text-right">
                  {t("common.actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {files.map((file) => (
                <TableRow key={file.id}>
                  <TableCell className="pl-4">
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setTechOpen(false);
                            setPreviewFile(file);
                          }}
                          className="text-left text-sm font-medium hover:text-primary hover:underline"
                        >
                          {file.filename}
                        </button>
                        {file.status === "pending" && (
                          <Badge variant="warning">
                            {t(`files.status.${file.status}`)}
                          </Badge>
                        )}
                      </div>
                      <span className="font-mono text-2xs text-muted-foreground">
                        {file.id}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground tabular-nums">
                    {file.mime}
                    {file.width && file.height
                      ? ` (${file.width}×${file.height})`
                      : ""}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    {formatBytes(file.size)}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    {file.ref_count}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(file.created_at, locale)}
                  </TableCell>
                  <TableCell className="sticky right-0 bg-card pr-4">
                    <div className="flex items-center justify-end gap-0.5">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("common.view")}
                              onClick={() => {
                                setTechOpen(false);
                                setPreviewFile(file);
                              }}
                            />
                          }
                        >
                          <Eye />
                        </TooltipTrigger>
                        <TooltipContent>{t("common.view")}</TooltipContent>
                      </Tooltip>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("files.copyUri")}
                              onClick={() =>
                                void copyText(`pushikoo://files/${file.id}`)
                              }
                            />
                          }
                        >
                          <Copy />
                        </TooltipTrigger>
                        <TooltipContent>{t("files.copyUri")}</TooltipContent>
                      </Tooltip>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}

        {!filesQuery.isLoading && !filesQuery.isError && (
          <PaginationBar
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={total}
            disabled={filesQuery.isFetching}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
          />
        )}
      </Card>

      <Dialog
        open={Boolean(previewFile)}
        onOpenChange={(open) => !open && setPreviewFile(null)}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle className="truncate">
              {previewFile?.filename ?? t("files.previewTitle")}
            </DialogTitle>
          </DialogHeader>

          {previewFile && (
            <div className="flex flex-col gap-4">
              {previewFile.mime.startsWith("image/") &&
              previewFile.preview_url ? (
                <div className="flex items-center justify-center overflow-hidden rounded-lg border bg-muted/40 p-2">
                  <img
                    src={previewFile.preview_url}
                    alt={previewFile.filename}
                    className="max-h-96 w-auto rounded-md"
                  />
                </div>
              ) : (
                <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-10 text-muted-foreground">
                  <FileText className="size-10" />
                  <p className="text-xs">{t("files.nonImageHint")}</p>
                </div>
              )}

              {/* FIL-2: Primary user-facing metadata first */}
              <dl className="grid gap-3 rounded-lg border bg-muted/20 p-3.5 text-xs sm:grid-cols-2">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-muted-foreground">
                    {t("files.metaSize")}
                  </dt>
                  <dd className="font-medium tabular-nums">
                    {formatBytes(previewFile.size)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-muted-foreground">
                    {t("files.metaMime")}
                  </dt>
                  <dd className="font-medium tabular-nums">
                    {previewFile.mime}
                    {previewFile.width && previewFile.height
                      ? ` (${previewFile.width}×${previewFile.height})`
                      : ""}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-muted-foreground">
                    {t("files.metaCreated")}
                  </dt>
                  <dd className="font-medium tabular-nums">
                    {formatDateTime(previewFile.created_at, locale)}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-muted-foreground">
                    {t("files.metaRefs")}
                  </dt>
                  <dd className="font-medium tabular-nums">
                    {t("files.refCount", { count: previewFile.ref_count })}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 sm:col-span-2">
                  <dt className="text-muted-foreground">{t("files.uriRef")}</dt>
                  <dd className="flex items-center gap-1.5 font-mono break-all">
                    <span>pushikoo://files/{previewFile.id}</span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() =>
                        void copyText(`pushikoo://files/${previewFile.id}`)
                      }
                      aria-label={t("files.copyUri")}
                    >
                      <Copy />
                    </Button>
                  </dd>
                </div>
              </dl>

              {/* Technical hashes folded by default */}
              <Collapsible open={techOpen} onOpenChange={setTechOpen}>
                <CollapsibleTrigger
                  render={
                    <button
                      type="button"
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                    />
                  }
                >
                  <ChevronRight
                    className={cn(
                      "size-3.5 transition-transform",
                      techOpen && "rotate-90",
                    )}
                    aria-hidden="true"
                  />
                  <span>{t("files.technicalDetails")}</span>
                </CollapsibleTrigger>
                <CollapsibleContent className="pt-2">
                  <dl className="grid gap-3 rounded-lg border bg-muted/20 p-3.5 text-xs sm:grid-cols-2">
                    <div className="flex flex-col gap-0.5">
                      <dt className="text-muted-foreground">
                        {t("files.fileId")}
                      </dt>
                      <dd className="font-mono break-all">{previewFile.id}</dd>
                    </div>
                    <div className="flex flex-col gap-0.5">
                      <dt className="text-muted-foreground">
                        {t("files.callId")}
                      </dt>
                      <dd className="font-mono">{previewFile.call_id ?? "—"}</dd>
                    </div>
                    <div className="flex flex-col gap-0.5 sm:col-span-2">
                      <dt className="text-muted-foreground">
                        {t("files.blobSha")}
                      </dt>
                      <dd className="flex items-center gap-1.5 font-mono break-all">
                        <span>{previewFile.blob_sha256}</span>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label={t("common.copy")}
                          onClick={() =>
                            void copyText(previewFile.blob_sha256)
                          }
                        >
                          <Copy />
                        </Button>
                      </dd>
                    </div>
                  </dl>
                </CollapsibleContent>
              </Collapsible>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

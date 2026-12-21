import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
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
import {
  EmptyState,
  ErrorState,
  PageHeader,
  TableSkeleton,
} from "@/components/common/StateViews";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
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
import { formatBytes, formatDateTime } from "@/lib/utils";

function FilesGridSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="overflow-hidden rounded-xl border bg-card">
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
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | FileStatus>("all");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [previewFile, setPreviewFile] = useState<FileRecord | null>(null);

  const filesQuery = useFilesQuery({
    status: statusFilter === "all" ? undefined : statusFilter,
    search: search.trim() || undefined,
  });

  const statusItems = [
    { value: "all", label: t("common.all") },
    { value: "attached", label: t("files.status.attached") },
    { value: "pending", label: t("files.status.pending") },
  ];

  const copyUri = async (id: string) => {
    const uri = `pushikoo://files/${id}`;
    try {
      await navigator.clipboard.writeText(uri);
      toast.add({ title: t("common.copied"), type: "success" });
    } catch {
      toast.add({ title: uri, type: "info" });
    }
  };

  const files = filesQuery.data ?? [];

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("files.title")}
        description={t("files.subtitle")}
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center">
          <InputGroup className="sm:max-w-xs">
            <InputGroupAddon align="inline-start">
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("files.searchPlaceholder")}
            />
          </InputGroup>
          <Select
            items={statusItems}
            value={statusFilter}
            onValueChange={(v) =>
              v && setStatusFilter(v as "all" | FileStatus)
            }
          >
            <SelectTrigger className="w-44">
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
          size="sm"
          spacing={0}
          value={[viewMode]}
          onValueChange={(vals) => {
            if (vals[0] === "grid" || vals[0] === "list") {
              setViewMode(vals[0]);
            }
          }}
        >
          <ToggleGroupItem value="grid" aria-label={t("files.viewGrid")}>
            <LayoutGrid />
          </ToggleGroupItem>
          <ToggleGroupItem value="list" aria-label={t("files.viewList")}>
            <List />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {filesQuery.isLoading ? (
        viewMode === "grid" ? (
          <FilesGridSkeleton />
        ) : (
          <Card className="gap-0 py-0">
            <TableSkeleton rows={6} cols={7} />
          </Card>
        )
      ) : filesQuery.isError ? (
        <Card className="gap-0 py-0">
          <ErrorState
            error={filesQuery.error}
            onRetry={() => void filesQuery.refetch()}
          />
        </Card>
      ) : files.length === 0 ? (
        <Card className="gap-0 py-0">
          <EmptyState
            icon={<FolderOpen />}
            title={t("files.emptyTitle")}
            description={t("files.emptyDesc")}
          />
        </Card>
      ) : viewMode === "grid" ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {files.map((file) => {
            const isImg = file.mime.startsWith("image/") && file.preview_url;
            return (
              <Card
                key={file.id}
                className="flex flex-col gap-0 overflow-hidden py-0 transition-colors hover:ring-ring/40"
              >
                <button
                  type="button"
                  onClick={() => setPreviewFile(file)}
                  className="flex aspect-video cursor-pointer items-center justify-center overflow-hidden bg-muted"
                >
                  {isImg ? (
                    <img
                      src={file.preview_url}
                      alt={file.filename}
                      className="size-full object-cover"
                    />
                  ) : (
                    <FileText className="size-9 text-muted-foreground" />
                  )}
                </button>
                <CardContent className="flex flex-1 flex-col justify-between gap-2 p-3">
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-xs font-medium">
                        {file.filename}
                      </span>
                      {file.status === "pending" && (
                        <Badge variant="warning">{file.status}</Badge>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                      {formatBytes(file.size)}
                      {file.width && file.height
                        ? `  ${file.width}×${file.height}`
                        : ""}
                      {"  "}
                      {t("files.refCount", { count: file.ref_count })}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 pt-1">
                    <Button
                      variant="outline"
                      size="xs"
                      className="flex-1"
                      onClick={() => setPreviewFile(file)}
                    >
                      <Eye data-icon="inline-start" />
                      {t("common.view")}
                    </Button>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={t("files.copyUri")}
                            onClick={() => void copyUri(file.id)}
                          />
                        }
                      >
                        <Copy />
                      </TooltipTrigger>
                      <TooltipContent>{t("files.copyUri")}</TooltipContent>
                    </Tooltip>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card className="gap-0 py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">{t("files.colFile")}</TableHead>
                <TableHead>{t("files.colType")}</TableHead>
                <TableHead className="text-right">{t("files.colSize")}</TableHead>
                <TableHead>{t("files.colStatus")}</TableHead>
                <TableHead className="text-right">{t("files.colRefs")}</TableHead>
                <TableHead>{t("files.colCreated")}</TableHead>
                <TableHead className="pr-4 text-right">
                  {t("common.actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {files.map((file) => (
                <TableRow key={file.id}>
                  <TableCell className="pl-4">
                    <div className="flex flex-col gap-0.5">
                      <span className="text-sm font-medium">{file.filename}</span>
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {file.id}
                      </span>
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                    {file.mime}
                    {file.width && file.height
                      ? ` (${file.width}×${file.height})`
                      : ""}
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums">
                    {formatBytes(file.size)}
                  </TableCell>
                  <TableCell>
                    {file.status === "pending" ? (
                      <Badge variant="warning">{file.status}</Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {file.status}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-xs tabular-nums">
                    {file.ref_count}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(
                      file.created_at,
                      i18n.language === "en" ? "en-US" : "zh-CN",
                    )}
                  </TableCell>
                  <TableCell className="pr-4">
                    <div className="flex items-center justify-end gap-0.5">
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label={t("common.view")}
                              onClick={() => setPreviewFile(file)}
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
                              onClick={() => void copyUri(file.id)}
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
        </Card>
      )}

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

              <dl className="grid gap-3 rounded-lg border bg-muted/20 p-3.5 text-xs sm:grid-cols-2">
                <div className="flex flex-col gap-0.5">
                  <dt className="text-muted-foreground">{t("files.fileId")}</dt>
                  <dd className="font-mono break-all">{previewFile.id}</dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-muted-foreground">{t("files.uriRef")}</dt>
                  <dd className="flex items-center gap-1.5 font-mono break-all">
                    <span>pushikoo://files/{previewFile.id}</span>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      onClick={() => void copyUri(previewFile.id)}
                      aria-label={t("files.copyUri")}
                    >
                      <Copy />
                    </Button>
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-muted-foreground">{t("files.blobSha")}</dt>
                  <dd className="font-mono break-all">
                    {previewFile.blob_sha256}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5">
                  <dt className="text-muted-foreground">{t("files.callId")}</dt>
                  <dd className="font-mono">{previewFile.call_id ?? "—"}</dd>
                </div>
              </dl>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

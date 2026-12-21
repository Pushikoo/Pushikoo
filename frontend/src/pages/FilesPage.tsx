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
import { toast } from "sonner";
import { useFilesQuery } from "@/api/hooks";
import type { FileRecord, FileStatus } from "@/api/types";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from "@/components/common/StateViews";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBytes, formatDateTime } from "@/lib/utils";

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

  const copyUri = async (id: string) => {
    const uri = `pushikoo://files/${id}`;
    try {
      await navigator.clipboard.writeText(uri);
      toast.success(t("common.copied"));
    } catch {
      toast.info(uri);
    }
  };

  const files = filesQuery.data ?? [];

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("files.title")}
        description={t("files.subtitle")}
      />

      {/* Toolbar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center flex-1">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("files.searchPlaceholder")}
              className="pl-9"
            />
          </div>
          <Select
            value={statusFilter}
            onValueChange={(v) => setStatusFilter(v as "all" | FileStatus)}
          >
            <SelectTrigger className="w-[180px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("common.all")}</SelectItem>
              <SelectItem value="attached">
                {t("files.status.attached")}
              </SelectItem>
              <SelectItem value="pending">
                {t("files.status.pending")}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="inline-flex rounded-md border bg-background p-0.5 self-start">
          <Button
            variant={viewMode === "grid" ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={t("files.viewGrid")}
            onClick={() => setViewMode("grid")}
          >
            <LayoutGrid className="h-4 w-4" />
          </Button>
          <Button
            variant={viewMode === "list" ? "secondary" : "ghost"}
            size="icon-sm"
            aria-label={t("files.viewList")}
            onClick={() => setViewMode("list")}
          >
            <List className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {filesQuery.isLoading ? (
        <Card>
          <LoadingState />
        </Card>
      ) : filesQuery.isError ? (
        <Card>
          <ErrorState error={filesQuery.error} onRetry={() => void filesQuery.refetch()} />
        </Card>
      ) : files.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FolderOpen className="h-5 w-5" />}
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
                className="overflow-hidden flex flex-col hover:border-primary/40 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => setPreviewFile(file)}
                  className="aspect-video bg-muted flex items-center justify-center overflow-hidden cursor-pointer"
                >
                  {isImg ? (
                    <img
                      src={file.preview_url}
                      alt={file.filename}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <FileText className="h-10 w-10 text-muted-foreground" />
                  )}
                </button>
                <CardContent className="p-3.5 space-y-2 flex-1 flex flex-col justify-between">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate">
                        {file.filename}
                      </span>
                      <Badge
                        variant={
                          file.status === "attached" ? "success" : "warning"
                        }
                        className="text-[10px] px-1.5 py-0 shrink-0"
                      >
                        {file.status}
                      </Badge>
                    </div>
                    <div className="text-[11px] font-mono text-muted-foreground">
                      {formatBytes(file.size)}
                      {file.width && file.height
                        ? ` · ${file.width}×${file.height}`
                        : ""}{" "}
                      · {t("files.refCount", { count: file.ref_count })}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-7 text-xs flex-1"
                      onClick={() => setPreviewFile(file)}
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {t("common.view")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      title={t("files.copyUri")}
                      aria-label={t("files.copyUri")}
                      onClick={() => void copyUri(file.id)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t("files.colFile")}</TableHead>
                <TableHead>{t("files.colType")}</TableHead>
                <TableHead>{t("files.colSize")}</TableHead>
                <TableHead>{t("files.colStatus")}</TableHead>
                <TableHead>{t("files.colRefs")}</TableHead>
                <TableHead>{t("files.colCreated")}</TableHead>
                <TableHead className="text-right">
                  {t("common.actions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {files.map((file) => (
                <TableRow key={file.id}>
                  <TableCell>
                    <div className="space-y-0.5">
                      <div className="text-sm font-medium">{file.filename}</div>
                      <div className="text-[11px] font-mono text-muted-foreground">
                        {file.id}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs font-mono text-muted-foreground">
                    {file.mime}
                    {file.width && file.height
                      ? ` (${file.width}×${file.height})`
                      : ""}
                  </TableCell>
                  <TableCell className="text-xs font-mono">
                    {formatBytes(file.size)}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={
                        file.status === "attached" ? "success" : "warning"
                      }
                    >
                      {file.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">{file.ref_count}</TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                    {formatDateTime(
                      file.created_at,
                      i18n.language === "en" ? "en-US" : "zh-CN",
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setPreviewFile(file)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        {t("common.view")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={t("files.copyUri")}
                        onClick={() => void copyUri(file.id)}
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      {/* Preview Dialog */}
      <Dialog
        open={Boolean(previewFile)}
        onOpenChange={(open) => !open && setPreviewFile(null)}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="truncate">
              {previewFile?.filename ?? t("files.previewTitle")}
            </DialogTitle>
          </DialogHeader>

          {previewFile && (
            <div className="space-y-4">
              {previewFile.mime.startsWith("image/") &&
              previewFile.preview_url ? (
                <div className="rounded-lg border bg-muted/40 overflow-hidden flex items-center justify-center p-2">
                  <img
                    src={previewFile.preview_url}
                    alt={previewFile.filename}
                    className="max-h-[420px] w-auto rounded"
                  />
                </div>
              ) : (
                <div className="rounded-lg border border-dashed py-10 flex flex-col items-center gap-2 text-muted-foreground">
                  <FileText className="h-10 w-10" />
                  <p className="text-xs">{t("files.nonImageHint")}</p>
                </div>
              )}

              <dl className="grid gap-2 text-xs sm:grid-cols-2 rounded-md border bg-muted/20 p-3.5">
                <div>
                  <dt className="text-muted-foreground">{t("files.fileId")}</dt>
                  <dd className="font-mono break-all mt-0.5">{previewFile.id}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("files.uriRef")}</dt>
                  <dd className="font-mono break-all mt-0.5 flex items-center gap-1.5">
                    <span>pushikoo://files/{previewFile.id}</span>
                    <button
                      type="button"
                      onClick={() => void copyUri(previewFile.id)}
                      className="text-primary cursor-pointer"
                      aria-label={t("files.copyUri")}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </button>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("files.blobSha")}</dt>
                  <dd className="font-mono break-all mt-0.5">
                    {previewFile.blob_sha256}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("files.callId")}</dt>
                  <dd className="font-mono mt-0.5">
                    {previewFile.call_id ?? "—"}
                  </dd>
                </div>
              </dl>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

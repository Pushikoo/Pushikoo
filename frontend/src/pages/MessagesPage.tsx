import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ExternalLink,
  Eye,
  MessageSquareText,
  Search,
  Send,
} from "lucide-react";
import { useInstancesQuery, useMessagesQuery } from "@/api/hooks";
import type { Message } from "@/api/types";
import {
  EmptyState,
  ErrorState,
  LoadingState,
  PageHeader,
} from "@/components/common/StateViews";
import { ManualSendDialog } from "@/components/common/ManualSendDialog";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import { formatDateTime } from "@/lib/utils";

export function MessagesPage() {
  const { t, i18n } = useTranslation();
  const [search, setSearch] = useState("");
  const [getterFilter, setGetterFilter] = useState("all");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [viewingMsg, setViewingMsg] = useState<Message | null>(null);
  const [resendIds, setResendIds] = useState<string[] | null>(null);

  const instancesQuery = useInstancesQuery();
  const messagesQuery = useMessagesQuery({
    search: search.trim() || undefined,
    getter_instance_id: getterFilter === "all" ? undefined : getterFilter,
  });

  const getters = useMemo(
    () =>
      (instancesQuery.data ?? []).filter((i) => i.plugin_role === "getter"),
    [instancesQuery.data],
  );

  const messages = messagesQuery.data ?? [];

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleAll = (checked: boolean) => {
    setSelectedIds(checked ? messages.map((m) => m.id) : []);
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={t("messages.title")}
        description={t("messages.subtitle")}
        badge={
          <Badge variant="outline" className="font-mono text-xs">
            {t("messages.markdownSpecBadge")}
          </Badge>
        }
        actions={
          selectedIds.length > 0 ? (
            <Button size="sm" onClick={() => setResendIds(selectedIds)}>
              <Send className="h-3.5 w-3.5" />
              {t("messages.resendSelected")} ({selectedIds.length})
            </Button>
          ) : undefined
        }
      />

      {/* Filter bar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t("messages.searchPlaceholder")}
            className="pl-9"
          />
        </div>
        <Select value={getterFilter} onValueChange={setGetterFilter}>
          <SelectTrigger className="w-[240px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("messages.allGetters")}</SelectItem>
            {getters.map((g) => (
              <SelectItem key={g.id} value={g.id}>
                <span className="font-mono text-xs">
                  {g.plugin_name} / {g.identifier}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <Card>
        {messagesQuery.isLoading ? (
          <LoadingState />
        ) : messagesQuery.isError ? (
          <ErrorState error={messagesQuery.error} onRetry={() => void messagesQuery.refetch()} />
        ) : messages.length === 0 ? (
          <EmptyState
            icon={<MessageSquareText className="h-5 w-5" />}
            title={
              search || getterFilter !== "all"
                ? t("common.noResults")
                : t("messages.emptyTitle")
            }
            description={
              search || getterFilter !== "all"
                ? undefined
                : t("messages.emptyDesc")
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox
                    checked={
                      messages.length > 0 &&
                      selectedIds.length === messages.length
                    }
                    onCheckedChange={(v) => toggleAll(Boolean(v))}
                    aria-label={t("common.selectAll")}
                  />
                </TableHead>
                <TableHead>{t("messages.colMessage")}</TableHead>
                <TableHead>{t("messages.colSource")}</TableHead>
                <TableHead>{t("messages.colAuthor")}</TableHead>
                <TableHead>{t("messages.colTime")}</TableHead>
                <TableHead className="text-right">
                  {t("messages.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {messages.map((msg) => (
                <TableRow key={msg.id}>
                  <TableCell>
                    <Checkbox
                      checked={selectedIds.includes(msg.id)}
                      onCheckedChange={() => toggleSelect(msg.id)}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="space-y-0.5 max-w-md min-w-[200px]">
                      <div className="font-medium text-sm truncate">
                        {msg.title || t("messages.untitled")}
                      </div>
                      <div className="text-[11px] font-mono text-muted-foreground">
                        {msg.source_id}
                        {msg.covers.length > 1
                          ? ` (covers ${msg.covers.length})`
                          : ""}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-xs font-mono text-muted-foreground">
                    {msg.getter_instance_label}
                  </TableCell>
                  <TableCell className="text-xs">
                    {msg.author?.name ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                    {formatDateTime(
                      msg.ts,
                      i18n.language === "en" ? "en-US" : "zh-CN",
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setViewingMsg(msg)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        {t("common.view")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        title={t("messages.manualResend")}
                        aria-label={t("messages.manualResend")}
                        onClick={() => setResendIds([msg.id])}
                      >
                        <Send className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <MessageDetailDialog
        message={viewingMsg}
        onClose={() => setViewingMsg(null)}
        onResend={(id) => {
          setViewingMsg(null);
          setResendIds([id]);
        }}
      />

      <ManualSendDialog
        open={Boolean(resendIds)}
        onOpenChange={(open) => !open && setResendIds(null)}
        messageIds={resendIds ?? []}
      />
    </div>
  );
}

function MessageDetailDialog({
  message,
  onClose,
  onResend,
}: {
  message: Message | null;
  onClose: () => void;
  onResend: (messageId: string) => void;
}) {
  const { t, i18n } = useTranslation();

  return (
    <Dialog open={Boolean(message)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {message?.title || t("messages.untitled")}
          </DialogTitle>
          {message && (
            <DialogDescription className="flex flex-wrap items-center gap-2 pt-1">
              <span>{message.author?.name ?? "—"}</span>
              <span>·</span>
              <span className="font-mono text-xs">
                {message.getter_instance_label}
              </span>
              <span>·</span>
              <span>
                {formatDateTime(
                  message.ts,
                  i18n.language === "en" ? "en-US" : "zh-CN",
                )}
              </span>
            </DialogDescription>
          )}
        </DialogHeader>

        {message && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2 text-xs">
              <Badge variant="muted" className="font-mono">
                {t("messages.sourceId")}: {message.source_id}
              </Badge>
              {message.covers.length > 0 && (
                <Badge variant="outline" className="font-mono">
                  {t("messages.coversIds")}: {message.covers.join(", ")}
                </Badge>
              )}
              {message.urls.map((url) => (
                <a
                  key={url}
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-primary hover:underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  {t("messages.originalLinks")}
                </a>
              ))}
            </div>

            <Tabs defaultValue="rendered">
              <TabsList>
                <TabsTrigger value="rendered">
                  {t("messages.tabRendered")}
                </TabsTrigger>
                <TabsTrigger value="source">
                  {t("messages.tabSource")}
                </TabsTrigger>
                <TabsTrigger value="extra">
                  {t("messages.tabExtra")}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="rendered">
                <div className="rounded-lg border bg-card p-5">
                  <MarkdownView content={message.body} />
                </div>
              </TabsContent>

              <TabsContent value="source">
                <pre className="rounded-lg border bg-muted/40 p-4 text-xs font-mono whitespace-pre-wrap break-words">
                  {message.body}
                </pre>
              </TabsContent>

              <TabsContent value="extra">
                {Object.keys(message.extra).length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4">
                    {t("messages.noExtra")}
                  </p>
                ) : (
                  <pre className="rounded-lg border bg-muted/40 p-4 text-xs font-mono whitespace-pre-wrap">
                    {JSON.stringify(message.extra, null, 2)}
                  </pre>
                )}
              </TabsContent>
            </Tabs>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          {message && (
            <Button onClick={() => onResend(message.id)}>
              <Send className="h-3.5 w-3.5" />
              {t("messages.manualResend")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

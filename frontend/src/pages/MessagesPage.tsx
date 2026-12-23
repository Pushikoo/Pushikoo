import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ExternalLink,
  Eye,
  MessageSquareText,
  Search,
  Send,
  X,
} from "lucide-react";
import { useInstancesQuery, useMessagesQuery } from "@/api/hooks";
import type { Message } from "@/api/types";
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
import { ManualSendDialog } from "@/components/common/ManualSendDialog";
import { MarkdownView } from "@/components/markdown/MarkdownView";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { buildPreviewText } from "@/lib/markdownText";
import { formatInstanceLabel, parseInstanceLabel } from "@/lib/pluginName";
import { formatDateTime, getIntlLocale } from "@/lib/utils";

export function MessagesPage() {
  const { t, i18n } = useTranslation();
  const locale = getIntlLocale(i18n.language);
  const [urlSearch, setUrlSearch] = useUrlState("q", "", {
    resetParams: ["page"],
  });
  const [getterFilter, setGetterFilter] = useUrlState("getter", "all", {
    resetParams: ["page"],
  });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [viewingMsg, setViewingMsg] = useState<Message | null>(null);
  const [resendIds, setResendIds] = useState<string[] | null>(null);

  const searchState = useDebouncedSearch(urlSearch, 300, (committed) => {
    if (committed !== urlSearch) {
      setUrlSearch(committed);
      setSelectedIds([]);
    }
  });

  const pagination = usePaginationParams();
  const instancesQuery = useInstancesQuery();
  const messagesQuery = useMessagesQuery({
    search: searchState.debouncedValue.trim() || undefined,
    getter_instance_id: getterFilter === "all" ? undefined : getterFilter,
    limit: pagination.limit,
    offset: pagination.offset,
  });

  const total = messagesQuery.data?.total ?? 0;
  useClampPage(
    pagination.page,
    pagination.pageSize,
    messagesQuery.data?.total,
    !messagesQuery.isLoading && !messagesQuery.isPlaceholderData,
    pagination.setPage,
  );

  const getters = useMemo(
    () => (instancesQuery.data ?? []).filter((i) => i.plugin_role === "getter"),
    [instancesQuery.data],
  );

  const getterItems = useMemo(
    () => [
      { value: "all", label: t("messages.allGetters") },
      ...getters.map((g) => ({
        value: g.id,
        label: formatInstanceLabel(g.plugin_name, g.identifier),
      })),
    ],
    [getters, t],
  );

  const messages = messagesQuery.data?.items ?? [];
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const currentPageSelectedCount = messages.filter((m) =>
    selectedSet.has(m.id),
  ).length;
  const allCurrentPageSelected =
    messages.length > 0 && currentPageSelectedCount === messages.length;
  const someCurrentPageSelected =
    currentPageSelectedCount > 0 && !allCurrentPageSelected;

  const hasActiveFilter =
    Boolean(searchState.debouncedValue.trim()) || getterFilter !== "all";

  const handleGetterChange = (value: string) => {
    setGetterFilter(value);
    setSelectedIds([]);
  };

  const handleClearFilters = () => {
    searchState.reset("");
    setUrlSearch("");
    setGetterFilter("all");
    setSelectedIds([]);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const toggleAllCurrentPage = (checked: boolean) => {
    const pageIds = messages.map((m) => m.id);
    const pageIdSet = new Set(pageIds);
    setSelectedIds((prev) => {
      if (checked) {
        const merged = new Set(prev);
        for (const id of pageIds) merged.add(id);
        return Array.from(merged);
      }
      return prev.filter((id) => !pageIdSet.has(id));
    });
  };

  const imagePlaceholder = t("messages.imagePlaceholder");
  const untitled = t("messages.untitled");

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("messages.title")}
        actions={
          selectedIds.length > 0 ? (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setSelectedIds([])}
              >
                <X data-icon="inline-start" />
                {t("messages.clearSelection")}
              </Button>
              <Button size="sm" onClick={() => setResendIds(selectedIds)}>
                <Send data-icon="inline-start" />
                {t("messages.resendSelected")} ({selectedIds.length})
              </Button>
            </div>
          ) : undefined
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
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
            placeholder={t("messages.searchPlaceholder")}
          />
        </InputGroup>
        <Select
          items={getterItems}
          value={getterFilter}
          onValueChange={(v) => v && handleGetterChange(v)}
        >
          <SelectTrigger className="h-9 w-56 rounded-md bg-card">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false}>
            <SelectGroup>
              {getterItems.map((item) => (
                <SelectItem key={item.value} value={item.value}>
                  <span className="truncate text-xs">{item.label}</span>
                </SelectItem>
              ))}
            </SelectGroup>
          </SelectContent>
        </Select>
      </div>

      <Card className="gap-0 py-0">
        {messagesQuery.isLoading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : messagesQuery.isError ? (
          <ErrorState
            error={messagesQuery.error}
            onRetry={() => void messagesQuery.refetch()}
          />
        ) : messages.length === 0 ? (
          <EmptyState
            icon={<MessageSquareText />}
            title={
              hasActiveFilter ? t("common.noResults") : t("messages.emptyTitle")
            }
            description={hasActiveFilter ? undefined : t("messages.emptyDesc")}
            action={
              hasActiveFilter ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleClearFilters}
                >
                  {t("common.clearFilters")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 pl-4">
                  <Checkbox
                    checked={allCurrentPageSelected}
                    indeterminate={someCurrentPageSelected}
                    onCheckedChange={(v) => toggleAllCurrentPage(Boolean(v))}
                    aria-label={t("common.selectAll")}
                  />
                </TableHead>
                <TableHead>{t("messages.colMessage")}</TableHead>
                <TableHead>{t("messages.colSource")}</TableHead>
                <TableHead>{t("messages.colAuthor")}</TableHead>
                <TableHead>{t("messages.colTime")}</TableHead>
                <TableHead className="sticky right-0 bg-muted/95 pr-4 text-right">
                  {t("messages.colActions")}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {messages.map((msg) => {
                const preview = buildPreviewText(msg.title, msg.body, {
                  imagePlaceholder,
                  emptyFallback: untitled,
                  maxTitleChars: 40,
                });
                const sourceParsed = parseInstanceLabel(
                  msg.getter_instance_label,
                );
                return (
                  <TableRow key={msg.id}>
                    <TableCell className="pl-4">
                      <Checkbox
                        checked={selectedIds.includes(msg.id)}
                        onCheckedChange={() => toggleSelect(msg.id)}
                      />
                    </TableCell>
                    <TableCell>
                      <div className="flex max-w-md min-w-48 flex-col gap-0.5">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Tooltip>
                            <TooltipTrigger
                              render={
                                <button
                                  type="button"
                                  onClick={() => setViewingMsg(msg)}
                                  className="truncate text-left text-sm font-medium hover:text-primary hover:underline"
                                />
                              }
                            >
                              {preview.title}
                            </TooltipTrigger>
                            <TooltipContent>{msg.source_id}</TooltipContent>
                          </Tooltip>
                          {msg.covers.length > 1 && (
                            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                              (+{msg.covers.length - 1})
                            </span>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      <Tooltip>
                        <TooltipTrigger
                          render={<span className="cursor-default" />}
                        >
                          {sourceParsed.display}
                        </TooltipTrigger>
                        <TooltipContent>{sourceParsed.fullLabel}</TooltipContent>
                      </Tooltip>
                    </TableCell>
                    <TableCell className="text-xs">
                      {msg.author?.name ?? "—"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(msg.ts, locale)}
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
                                onClick={() => setViewingMsg(msg)}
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
                                aria-label={t("messages.manualResend")}
                                onClick={() => setResendIds([msg.id])}
                              />
                            }
                          >
                            <Send />
                          </TooltipTrigger>
                          <TooltipContent>
                            {t("messages.manualResend")}
                          </TooltipContent>
                        </Tooltip>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {!messagesQuery.isLoading && !messagesQuery.isError && (
          <PaginationBar
            page={pagination.page}
            pageSize={pagination.pageSize}
            total={total}
            disabled={messagesQuery.isFetching}
            onPageChange={pagination.setPage}
            onPageSizeChange={pagination.setPageSize}
          />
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
  const locale = getIntlLocale(i18n.language);
  const sourceParsed = message
    ? parseInstanceLabel(message.getter_instance_label)
    : null;

  return (
    <Dialog open={Boolean(message)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 p-0 sm:max-w-3xl">
        <DialogHeader className="gap-1.5 border-b px-5 py-4 pr-12">
          <DialogTitle className="leading-snug">
            {message?.title || t("messages.untitled")}
          </DialogTitle>
          {message && (
            <DialogDescription className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums">
              {message.author && (
                <>
                  <span className="font-medium text-foreground">
                    {message.author.name}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span>{formatDateTime(message.ts, locale)}</span>
              <span aria-hidden="true">·</span>
              <span title={sourceParsed?.fullLabel}>
                {sourceParsed?.display}
              </span>
            </DialogDescription>
          )}
        </DialogHeader>

        {message && (
          <div className="min-h-0 overflow-y-auto px-5 py-4">
            <Tabs defaultValue="content" className="gap-4">
              <TabsList>
                <TabsTrigger value="content">
                  {t("messages.tabRendered")}
                </TabsTrigger>
                <TabsTrigger value="source">
                  {t("messages.tabSource")}
                </TabsTrigger>
                <TabsTrigger value="fields">
                  {t("messages.tabFields")}
                </TabsTrigger>
              </TabsList>

              <TabsContent value="content" className="flex flex-col gap-4">
                <MarkdownView content={message.body} className="max-w-none" />
                {(message.details.length > 0 || message.urls.length > 0) && (
                  <div className="flex flex-col gap-2 border-t pt-3 text-xs">
                    {message.details.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {message.details.map((detail, index) => (
                          <Badge key={index} variant="muted">
                            {detail}
                          </Badge>
                        ))}
                      </div>
                    )}
                    {message.urls.map((url) => (
                      <MessageLink key={url} url={url} />
                    ))}
                  </div>
                )}
              </TabsContent>

              <TabsContent value="source">
                <pre className="rounded-lg border bg-muted/40 p-4 font-mono text-xs break-words whitespace-pre-wrap">
                  {message.body}
                </pre>
              </TabsContent>

              <TabsContent value="fields">
                <MessageFields message={message} locale={locale} />
              </TabsContent>
            </Tabs>
          </div>
        )}

        <DialogFooter className="mx-0 mb-0 px-5 py-3">
          <Button variant="outline" onClick={onClose}>
            {t("common.close")}
          </Button>
          {message && (
            <Button onClick={() => onResend(message.id)}>
              <Send data-icon="inline-start" />
              {t("messages.manualResend")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MessageLink({ url }: { url: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex w-fit max-w-full items-start gap-1.5 text-primary hover:underline"
    >
      <ExternalLink className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-all">{url}</span>
    </a>
  );
}

function MessageFields({
  message,
  locale,
}: {
  message: Message;
  locale: string;
}) {
  const { t } = useTranslation();
  const author = message.author
    ? [message.author.name, message.author.id && `(${message.author.id})`]
        .filter(Boolean)
        .join(" ")
    : null;
  const rows: [string, React.ReactNode][] = [
    ["fieldTitle", message.title],
    ["fieldAuthor", author],
    ["fieldTs", formatDateTime(message.ts, locale)],
    ["fieldCreated", formatDateTime(message.created_at, locale)],
    ["fieldGetter", message.getter_instance_label],
    ["fieldSourceId", <span className="font-mono text-xs">{message.source_id}</span>],
    [
      "fieldCovers",
      message.covers.length > 1 && (
        <span className="font-mono text-xs">{message.covers.join(", ")}</span>
      ),
    ],
    ["fieldDetails", message.details.join(" · ")],
    [
      "fieldUrls",
      message.urls.length > 0 && (
        <div className="flex flex-col gap-1">
          {message.urls.map((url) => (
            <MessageLink key={url} url={url} />
          ))}
        </div>
      ),
    ],
    [
      "fieldExtra",
      Object.keys(message.extra).length > 0 && (
        <pre className="font-mono whitespace-pre-wrap">
          {JSON.stringify(message.extra, null, 2)}
        </pre>
      ),
    ],
    [
      "fieldMessageId",
      <span className="font-mono text-xs">{message.id}</span>,
    ],
  ];

  return (
    <dl className="divide-y rounded-lg border text-xs">
      {rows.map(([key, value]) => (
        <div
          key={key}
          className="grid gap-1 px-3.5 py-2.5 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-3"
        >
          <dt className="text-muted-foreground">{t(`messages.${key}`)}</dt>
          <dd className="break-words tabular-nums">{value || "—"}</dd>
        </div>
      ))}
    </dl>
  );
}

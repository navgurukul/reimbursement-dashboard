"use client";

import { useState, useEffect, useRef, useMemo } from "react";
import { useRouter, useParams, useSearchParams } from "next/navigation";
import { useOrgStore } from "@/store/useOrgStore";
import { orgSettings, expenses } from "@/lib/db";
import supabase from "@/lib/supabase";
import { toast } from "sonner";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import {
  PlusCircle,
  Filter,
  Download,
  MoreHorizontal,
  Eye,
  Pencil,
  Copy,
  Trash2,
  Search,
  Receipt,
  UserCheck,
  BadgeCheck,
  Clock,
  XCircle,
  Ban,
  SearchX,
  FileSpreadsheet,
  FileText,
  ChevronDown,
} from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { Checkbox } from "@/components/ui/checkbox";
import { useAuthStore } from "@/store/useAuthStore";
import { ExpenseStatusBadge } from "@/components/ExpenseStatusBadge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PageHeader } from "@/components/page-header";
import { StatCard } from "@/components/stat-card";
import { EmptyState } from "@/components/empty-state";
import { formatDate, formatDateTime } from "@/lib/utils";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import { isExportEnabled } from "@/lib/features";
import { Pagination, PER_PAGE } from "@/components/pagination";
import {
  fetchExpensePage,
  fetchExpenseStatusCounts,
  fetchExpenseFilterOptions,
  fetchAllExpensesForExport,
  type ExpenseFilterOptions,
  type ExpenseListScope,
} from "@/lib/expense-list";
import * as XLSX from "xlsx-js-style";

const defaultExpenseColumns = [
  { key: "date", label: "Date", visible: true },
  { key: "category", label: "Category", visible: true },
  { key: "event_title", label: "Event", visible: true },
  { key: "amount", label: "Amount", visible: true },
  { key: "creator_name", label: "Created By", visible: true },
  { key: "receipt", label: "Receipt", visible: true },
  { key: "finance_comment", label: "Rejection Reason", visible: true },
  { key: "approver", label: "Approver", visible: true },
];

const formatCurrency = (amount: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "INR",
  }).format(amount);

type MultiSelectOption = { value: string; label: string };

function ExpenseMultiSelect({
  id,
  allLabel,
  options,
  placeholder,
  searchPlaceholder,
  searchValue,
  selected,
  onChange,
  onSearchChange,
}: {
  id: string;
  allLabel: string;
  options: MultiSelectOption[];
  placeholder: string;
  searchPlaceholder: string;
  searchValue: string;
  selected: string[];
  onChange: (selected: string[]) => void;
  onSearchChange: (value: string) => void;
}) {
  const displayOptions = [
    ...options,
    ...selected
      .filter((value) => !options.some((option) => option.value === value))
      .map((value) => ({ value, label: value })),
  ];
  const selectedLabels = displayOptions
    .filter((option) => selected.includes(option.value))
    .map((option) => option.label);
  const triggerLabel =
    selected.length === 0
      ? placeholder
      : selectedLabels.length === 1
        ? selectedLabels[0] || selected[0]
        : `${selected.length} selected`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          className="w-full justify-between font-normal"
        >
          <span className="truncate">{triggerLabel}</span>
          <ChevronDown className="ml-2 size-4 shrink-0 opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="w-[var(--radix-dropdown-menu-trigger-width)]"
      >
        <Input
          aria-label={searchPlaceholder}
          placeholder={searchPlaceholder}
          value={searchValue}
          onChange={(event) => onSearchChange(event.target.value)}
          onKeyDown={(event) => event.stopPropagation()}
          className="mb-1"
        />
        <div className="max-h-56 overflow-y-auto">
          <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent">
            <Checkbox
              checked={selected.length === 0}
              onCheckedChange={() => onChange([])}
            />
            {allLabel}
          </label>
          {displayOptions
            .filter((option) =>
              option.label.toLowerCase().includes(searchValue.toLowerCase())
            )
            .map((option) => (
              <label
                key={option.value}
                className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent"
              >
                <Checkbox
                  checked={selected.includes(option.value)}
                  onCheckedChange={(checked) =>
                    onChange(
                      checked
                        ? [...selected, option.value]
                        : selected.filter((value) => value !== option.value)
                    )
                  }
                />
                {option.label}
              </label>
            ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const normalizeFilterSelections = (value: unknown): string[] => {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === "string");
  }
  return typeof value === "string" && value ? [value] : [];
};

export default function ExpensesPage() {
  const router = useRouter();
  const { slug } = useParams();
  const searchParams = useSearchParams();
  const { organization, userRole } = useOrgStore();
  const { user } = useAuthStore();

  const orgId = organization?.id!;
  const userId = user?.id;

  const [columns, setColumns] = useState<any[]>([]);
  // Only the rows on the current page are held in memory; the database does
  // the filtering, counting and paging (see src/lib/expense-list.ts).
  const [rows, setRows] = useState<any[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [stats, setStats] = useState({
    total: 0,
    approved: 0,
    finance_approved: 0,
    pending: 0,
    rejected: 0,
    finance_rejected: 0,
  });
  const [loading, setLoading] = useState(true);
  const [statsLoading, setStatsLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [activeTab, setActiveTab] = useState<"my" | "pending" | "all">("my");
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFiltersState] = useState({
    expenseType: [] as string[],
    eventName: "",
    projectOfExpense: [] as string[],
    amountMin: "",
    amountMax: "",
    dateFrom: "" as string | string[],
    dateTo: "",
    dateMode: "ALL",
    createdBy: [] as string[],
    approver: [] as string[],
    status: [] as string[],
    uniqueId: [] as string[] | string,
  });
  const [searchQuery, setSearchQuery] = useState({
    expenseType: "",
    projectOfExpense: "",
    status: "",
    dateFrom: "",
    createdBy: "",
    uniqueId: "",
    approver: "",
  });
  const [filterOptions, setFilterOptions] = useState<ExpenseFilterOptions>({
    expenseTypes: [],
    locations: [],
    statuses: [],
    creators: [],
    approvers: [],
    uniqueIds: [],
    dates: [],
  });
  const filterOptionsCache = useRef<Record<string, ExpenseFilterOptions>>({});
  const [navigatingEditId, setNavigatingEditId] = useState<string | null>(null);
  const [navigatingViewId, setNavigatingViewId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteConfirmation, setDeleteConfirmation] = useState<{
    isOpen: boolean;
    expenseId: string | null;
  }>({
    isOpen: false,
    expenseId: null,
  });
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [hasAppliedHighlight, setHasAppliedHighlight] = useState(false);
  const highlightedRowRef = useRef<HTMLTableRowElement | null>(null);

  // Current page lives in the URL (?page=), so "back" from an expense returns
  // to the same page.
  const pageQuery = searchParams.get("page");
  const currentPage = Math.max(1, parseInt(pageQuery || "1", 10) || 1);
  const totalPages = Math.max(1, Math.ceil(totalCount / PER_PAGE));

  const goToFirstPage = () => {
    if (!searchParams.get("page")) return;
    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.delete("page");
    nextParams.delete("expID");
    router.replace(`/org/${slug}/expenses?${nextParams.toString()}`);
  };

  // Every filter change made through the UI goes back to page 1.
  const setFilters: typeof setFiltersState = (value) => {
    setFiltersState(value);
    goToFirstPage();
  };

  // so they are not lost when navigating back from an expense view
  const isMounted = useRef(false);
  // v2: "Created By" / "Approver" are stored as user ids now (they were names).
  const FILTERS_STORAGE_KEY = "expenses-filters-v2";

  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const saved = sessionStorage.getItem(FILTERS_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed.filters) {
            const savedFilters = parsed.filters;
            setFiltersState((prev) => ({
              ...prev,
              ...savedFilters,
              expenseType: normalizeFilterSelections(
                savedFilters.expenseType ?? prev.expenseType
              ),
              projectOfExpense: normalizeFilterSelections(
                savedFilters.projectOfExpense ?? prev.projectOfExpense
              ),
              status: normalizeFilterSelections(
                savedFilters.status ?? prev.status
              ),
              createdBy: normalizeFilterSelections(
                savedFilters.createdBy ?? prev.createdBy
              ),
              approver: normalizeFilterSelections(
                savedFilters.approver ?? prev.approver
              ),
            }));
          }
          if (parsed.searchQuery) setSearchQuery(parsed.searchQuery);
          if (parsed.showFilters !== undefined) setShowFilters(parsed.showFilters);
        }
      } catch (e) {
        console.error("Failed to parse saved filters", e);
      }
    }
    setTimeout(() => {
      isMounted.current = true;
    }, 0);
  }, []);

  // so they are not lost when navigating back from an expense view
  useEffect(() => {
    if (isMounted.current && typeof window !== "undefined") {
      try {
        sessionStorage.setItem(
          FILTERS_STORAGE_KEY,
          JSON.stringify({ filters, searchQuery, showFilters })
        );
      } catch {
        // storage unavailable (private mode etc.) — filters just won't persist
      }
    }
  }, [filters, searchQuery, showFilters]);

  // Typing in Amount / Unique ID shouldn't fire a request per keystroke.
  const [debouncedFilters, setDebouncedFilters] = useState(filters);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedFilters(filters), 350);
    return () => window.clearTimeout(timer);
  }, [filters]);

  // Local input states so we can show bounds while allowing typing
  const [amountMinInput, setAmountMinInput] = useState<string>(
    filters.amountMin || ""
  );
  const [amountMaxInput, setAmountMaxInput] = useState<string>(
    filters.amountMax || ""
  );

  useEffect(() => {
    // keep inputs in sync when bounds or filters change
    setAmountMinInput(filters.amountMin || "");
  }, [filters.amountMin]);

  useEffect(() => {
    setAmountMaxInput(filters.amountMax || "");
  }, [filters.amountMax]);

  const OPTION_ALL = "ALL";
  const OPTION_NO_DATES = "NO_DATES";

  const getExpenseDateKey = (dateValue: any) => {
    if (!dateValue) return "";
    const raw = String(dateValue);
    if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return "";
    const year = parsed.getFullYear();
    const month = String(parsed.getMonth() + 1).padStart(2, "0");
    const day = String(parsed.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  const expenseTypeOptions = filterOptions.expenseTypes;
  const locationOptions = filterOptions.locations;
  const statusOptions = filterOptions.statuses;
  const creatorOptions = filterOptions.creators;
  const approverOptions = filterOptions.approvers;
  const uniqueIdOptions = filterOptions.uniqueIds;
  const dateOptions = filterOptions.dates;
  const selectedDateValues = Array.isArray(filters.dateFrom)
    ? filters.dateFrom
    : filters.dateFrom
      ? [filters.dateFrom]
      : [];
  const availableDateOptions = [
    ...new Set([...dateOptions, ...selectedDateValues]),
  ];

  // Which expenses each tab shows. Same rules as before, per role:
  //   member  -> only their own
  //   manager -> "All" = expenses where they are the approver
  //   admin/owner -> "All" = the whole org
  const scopeForTab = (tab: "my" | "pending" | "all"): ExpenseListScope => {
    if (tab === "my") return "my";
    if (tab === "pending") return "pending";
    if (userRole === "member") return "my";
    if (userRole === "manager") return "approver";
    return "org";
  };
  const statsScope: ExpenseListScope =
    userRole === "member" ? "my" : userRole === "manager" ? "approver" : "org";
  const currentScope = scopeForTab(activeTab);

  // Determine tabs based on role
  const tabs =
    userRole === "member"
      ? [{ value: "my", label: "My Expenses" }]
      : [
        { value: "my", label: "My Expenses" },
        { value: "pending", label: "Pending Approval" },
        { value: "all", label: "All Expenses" },
      ];

  // Sync activeTab with URL query parameter
  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam === "my" || tabParam === "pending" || tabParam === "all") {
      setActiveTab(tabParam);
    }
  }, [searchParams]);

  const handleTabChange = (tabValue: "my" | "pending" | "all") => {
    setActiveTab(tabValue);

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.set("tab", tabValue);
    nextParams.delete("expID");
    nextParams.delete("page");

    router.replace(`/org/${slug}/expenses?${nextParams.toString()}`);
  };

  // 1) Column settings — once per org.
  useEffect(() => {
    async function loadColumns() {
      if (!orgId) return;

      const { data: s, error: se } = await orgSettings.getByOrgId(orgId);
      if (se) {
        toast.error("Failed to load settings", { description: se.message });
        setColumns(defaultExpenseColumns);
      } else {
        // Safely handle the case where settings or expense_columns might be undefined
        let expenseColumns = s?.expense_columns ?? defaultExpenseColumns;

        // ✅ Remove any existing 'description' columns
        expenseColumns = expenseColumns.filter((c) => c.key !== "description");

        // Move or ensure 'Project of Expense' column exists after 'category'
        const projectColIdx = expenseColumns.findIndex(
          (c) =>
            c.key === "location" ||
            c.label === "Project of Expense" ||
            c.key === "Project of Expense"
        );

        let projectCol: any = {
          key: "location",
          label: "Project of Expense",
          visible: true,
          type: "text",
        };

        if (projectColIdx >= 0) {
          projectCol = expenseColumns[projectColIdx];
          expenseColumns.splice(projectColIdx, 1);
        }

        const catIdx = expenseColumns.findIndex((c) => c.key === "category" || c.key === "expense_type" || c.label === "Expense Type");
        const insertPos = catIdx >= 0 ? catIdx + 1 : 2;
        expenseColumns.splice(insertPos, 0, projectCol);

        // Remove any existing 'Expense Credit Person' columns (by key or label)
        expenseColumns = expenseColumns.filter(
          (c) =>
            c.key !== "expense_credit_person" &&
            c.label !== "Expense Credit Person"
        );

        // Ensure creator_name column exists
        if (!expenseColumns.some((c) => c.key === "creator_name")) {
          expenseColumns.splice(3, 0, {
            key: "creator_name",
            label: "Created By",
            visible: true,
            type: "text",
          });
        }

        // Ensure event_title column exists
        // if (!expenseColumns.some((c) => c.key === "event_title")) {
        //   // Place Event after Project of Expense if present, else after Category
        //   const projIdx = expenseColumns.findIndex((c) => c.key === "location" || c.label === "Project of Expense" || c.key === "Project of Expense");
        //   const categoryIdx = expenseColumns.findIndex((c) => c.key === "category" || c.key === "expense_type" || c.label === "Expense Type");
        //   let insertIdx = 1;
        //   if (projIdx >= 0) insertIdx = projIdx + 1;
        //   else if (categoryIdx >= 0) insertIdx = categoryIdx + 1;

        //   expenseColumns.splice(insertIdx, 0, {
        //     key: "event_title",
        //     label: "Event Name",
        //     visible: true,
        //     type: "text",
        //   });
        // }

        setColumns(expenseColumns);
      }
    }
    loadColumns();
  }, [orgId]);

  // 2) The current page of rows + total count. Re-runs on tab, page or
  //    filter change. Stale responses are ignored.
  const requestSeq = useRef(0);
  useEffect(() => {
    if (!orgId || !userId || !userRole) return;
    const seq = ++requestSeq.current;
    setLoading(true);

    const processExpenseData = async (expensesList: any[]) => {
      if (!expensesList || expensesList.length === 0) return [];
      const processedExpenses = [...expensesList];
      try {
        const expenseIds = processedExpenses.map((exp) => exp.id);
        const eventIds = [
          ...new Set(
            processedExpenses
              .map((exp) => exp.event_id)
              .filter((id) => typeof id === "string" && id.length > 0)
          ),
        ];

        // Fetch vouchers
        const { data: allVouchers, error: voucherError } = await supabase
          .from("vouchers")
          .select("*")
          .in("expense_id", expenseIds);
        if (voucherError) console.error("Error fetching vouchers:", voucherError);

        const voucherMap: Record<string, any> = {};
        if (allVouchers && allVouchers.length > 0) {
          allVouchers.forEach((voucher: any) => {
            voucherMap[voucher.expense_id] = voucher;
          });
        }

        // Fetch event titles in bulk
        const eventTitleMap: Record<string, string> = {};
        if (eventIds.length > 0) {
          const { data: eventsData, error: eventsErr } = await supabase
            .from("expense_events")
            .select("id,title")
            .in("id", eventIds);
          if (!eventsErr && eventsData) {
            eventsData.forEach((ev: { id: string; title: string }) => {
              eventTitleMap[ev.id] = ev.title;
            });
          }
        }

        for (const expense of processedExpenses) {
          try {
            const voucher = voucherMap[expense.id];
            if (voucher) {
              expense.hasVoucher = true;
              expense.voucherId = voucher.id;
            }
            // After a transfer, the live approver profile is the source of truth
            const approverName = expense.custom_fields
              ?.transferred_to_second_approver
              ? expense.approver?.full_name ||
                expense.custom_fields?.transferred_to_approver_name ||
                expense.custom_fields?.approver_name ||
                "—"
              : expense.custom_fields?.approver_name ||
                expense.approver?.full_name ||
                "—";
            expense.approver = {
              full_name: approverName,
              user_id: expense.approver_id || voucher?.approver_id,
            };
            expense.event_title = expense.event_id
              ? eventTitleMap[expense.event_id] || "N/A"
              : "N/A";
          } catch (err) {
            console.error(`Error processing expense ${expense.id}:`, err);
          }
        }
        return processedExpenses;
      } catch (err) {
        console.error("Error in processExpenseData:", err);
        return processedExpenses;
      }
    };

    const run = async () => {
      const { data, count, error } = await fetchExpensePage({
        orgId,
        userId,
        scope: currentScope,
        filters: debouncedFilters,
        page: currentPage,
        pageSize: PER_PAGE,
      });

      if (seq !== requestSeq.current) return;

      if (error) {
        toast.error("Failed to load expenses", { description: error.message });
        setRows([]);
        setTotalCount(0);
        setLoading(false);
        return;
      }

      // Enrich with voucher + event data
      const enriched = await processExpenseData(data ?? []);
      setRows(enriched);
      setTotalCount(count ?? 0);
      setLoading(false);
    };

    run();
  }, [orgId, userId, userRole, currentScope, debouncedFilters, currentPage, reloadKey]);

  // 3) Stat cards — counted by the database, independent of tab and filters
  //    (same as before: they always describe the role's "All" view).
  useEffect(() => {
    if (!orgId || !userId || !userRole) return;
    let cancelled = false;
    // Clicking a tab re-fetches the counts; only the card numbers show a loader.
    setStatsLoading(true);
    fetchExpenseStatusCounts(orgId, userId, statsScope).then(({ data, error }) => {
      if (cancelled) return;
      setStatsLoading(false);
      if (error) {
        console.error("Failed to load expense counts:", error);
        return;
      }
      if (data) setStats(data);
    });
    return () => {
      cancelled = true;
    };
  }, [orgId, userId, userRole, statsScope, reloadKey, activeTab]);

  // 4) Dropdown values — only fetched once the Filters panel is open, cached
  //    per tab scope.
  useEffect(() => {
    if (!showFilters || !orgId || !userId || !userRole) return;
    const cached = filterOptionsCache.current[currentScope];
    if (cached) {
      setFilterOptions(cached);
      return;
    }
    let cancelled = false;
    fetchExpenseFilterOptions(orgId, userId, currentScope)
      .then((options) => {
        filterOptionsCache.current[currentScope] = options;
        if (!cancelled) setFilterOptions(options);
      })
      .catch((e) => console.error("Failed to load filter options:", e));
    return () => {
      cancelled = true;
    };
  }, [showFilters, orgId, userId, userRole, currentScope]);

  const hasActiveFilters = Boolean(
    filters.expenseType.length ||
    filters.projectOfExpense.length ||
    filters.status.length ||
    filters.amountMin ||
    filters.amountMax ||
    filters.createdBy.length ||
    filters.approver.length ||
    (Array.isArray(filters.uniqueId)
      ? filters.uniqueId.length
      : filters.uniqueId) ||
    (filters.dateMode === "SINGLE"
      ? selectedDateValues.length > 0
      : filters.dateMode === "CUSTOM" &&
        (filters.dateFrom || filters.dateTo))
  );

  const getItemNumber = (index: number) => (currentPage - 1) * PER_PAGE + index + 1;

  const highlightQuery = searchParams.get("expID");

  useEffect(() => {
    setHighlightId(highlightQuery);
    setHasAppliedHighlight(false);
  }, [highlightQuery]);

  useEffect(() => {
    if (!highlightId) return;
    const timer = window.setTimeout(() => setHighlightId(null), 10000);
    return () => window.clearTimeout(timer);
  }, [highlightId]);

  // If the URL points past the last page (e.g. rows were deleted), clamp it.
  useEffect(() => {
    if (loading || totalCount === 0) return;
    if (currentPage > totalPages) handlePageChange(totalPages);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, totalCount, totalPages, currentPage]);

  const handlePageChange = (nextPage: number) => {
    if (nextPage === currentPage) return;

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.set("tab", activeTab);
    nextParams.set("page", String(nextPage));
    nextParams.delete("expID");

    router.replace(`/org/${slug}/expenses?${nextParams.toString()}`);
  };

  useEffect(() => {
    if (!highlightId || hasAppliedHighlight) return;

    const isVisible = rows.some((item) => item.id === highlightId);
    if (!isVisible) return;

    const timer = window.setTimeout(() => {
      highlightedRowRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      setHasAppliedHighlight(true);
    }, 200);

    return () => window.clearTimeout(timer);
  }, [highlightId, hasAppliedHighlight, rows]);

  const handleNew = () => {
    router.push(`/org/${slug}/expenses/new`);
  };

  const handleDeleteConfirm = async () => {
    if (!deleteConfirmation.expenseId || isDeleting) return;

    setIsDeleting(true);
    try {
      const { error } = await expenses.delete(deleteConfirmation.expenseId);
      if (error) throw error;
      toast.success("Expense moved to Trash");
      // Re-fetch the current page and the counts.
      setReloadKey((k) => k + 1);
      setDeleteConfirmation({ isOpen: false, expenseId: null });
    } catch (error: any) {
      toast.error("Failed to delete expense", {
        description: error.message,
      });
      setDeleteConfirmation({ isOpen: false, expenseId: null });
    } finally {
      setIsDeleting(false);
    }
  };

  const handleDelete = (id: string) => {
    setDeleteConfirmation({ isOpen: true, expenseId: id });
  };

  // Export fetches everything matching the current tab + filters on demand,
  // so the full dataset is only downloaded when someone actually exports.
  const handleExport = async (format: "csv" | "excel") => {
    if (!orgId || !userId || exporting) return;
    setExporting(true);
    const toastId = toast.loading("Preparing export…");
    let allRows: any[] = [];
    try {
      const { data, error } = await fetchAllExpensesForExport({
        orgId,
        userId,
        scope: currentScope,
        filters,
      });
      if (error) throw error;
      allRows = data ?? [];
    } catch (error: any) {
      toast.error("Failed to export expenses", {
        id: toastId,
        description: error?.message,
      });
      setExporting(false);
      return;
    }
    toast.dismiss(toastId);
    setExporting(false);

    const exportData = allRows.map((exp, index) => {
      const getVal = (key: string) => {
        if (exp[key] !== undefined && exp[key] !== null) return exp[key];
        if (exp.custom_fields && exp.custom_fields[key] !== undefined) return exp.custom_fields[key];
        return "";
      };

      const row: Record<string, any> = {
        "S.No.": index + 1,
        Timestamp: formatDateTime(exp.created_at),
        "Unique ID": exp.unique_id || "N/A",
      };

      columns.filter((c) => c.visible).forEach((c) => {
        if (c.key === "amount") {
          row[c.label] = exp[c.key];
        } else if (c.key === "date") {
          row[c.label] = formatDate(exp[c.key]);
        } else if (c.key === "creator_name") {
          row[c.label] = exp.creator?.full_name || "—";
        } else if (c.key === "approver") {
          row[c.label] = exp.approver?.full_name || "—";
        } else if (c.key === "receipt") {
          row[c.label] = exp.receipt?.path ? "Yes" : "No";
        } else if (c.key === "finance_comment") {
          row[c.label] = exp.finance_comment || "—";
        } else {
          row[c.label] = getVal(c.key);
        }
      });

      row["Status"] = exp.status;

      return row;
    });

    if (exportData.length === 0) {
      toast.error("No data to export");
      return;
    }

    const timestamp = new Date().toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    }).replace(/\//g, "-").replace(/, /g, "_").replace(/:/g, "꞉").toLowerCase();

    const fileName = `Expenses_Export_${timestamp}`;

    if (format === "csv") {
      const worksheet = XLSX.utils.json_to_sheet(exportData);
      const csv = XLSX.utils.sheet_to_csv(worksheet);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);
      link.setAttribute("href", url);
      link.setAttribute("download", `${fileName}.csv`);
      link.style.visibility = "hidden";
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } else {
      const worksheet = XLSX.utils.json_to_sheet(exportData);

      // Auto-fit columns and style header
      const colWidths = Object.keys(exportData[0] || {}).map((key, index) => {
        let maxLen = key.toString().length;
        exportData.forEach((row) => {
          const val = row[key] ? row[key].toString() : "";
          if (val.length > maxLen) {
            maxLen = val.length;
          }
        });

        // Style header cell
        const colAddress = XLSX.utils.encode_col(index);
        const cellAddress = colAddress + "1";
        if (worksheet[cellAddress]) {
          worksheet[cellAddress].s = {
            font: { bold: true },
            fill: { fgColor: { rgb: "D3D3D3" } },
          };
        }

        return { wch: Math.min(Math.max(maxLen, 10), 50) + 2 };
      });
      worksheet["!cols"] = colWidths;

      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Expenses");
      XLSX.writeFile(workbook, `${fileName}.xlsx`);
    }
  };


  // Helper function to get value from custom_fields or directly from expense
  // Define interfaces for expense data
  interface ExpenseField {
    key: string;
    label: string;
    visible: boolean;
  }

  interface Expense {
    id: string;
    date: string;
    category?: string;
    amount: number;
    description?: string;
    receipt?: {
      path: string;
    };
    approver?: {
      full_name?: string;
    };
    status: string;
    custom_fields?: Record<string, any>;
    hasVoucher?: boolean;
    voucherId?: string;
    [key: string]: any; // Allow for dynamic property access
  }

  // Helper function to get value from custom_fields or directly from expense
  const getExpenseValue = (expense: Expense, key: string): string => {
    // First check if the value exists directly on the expense object
    if (expense[key] !== undefined && expense[key] !== null) {
      return expense[key];
    }

    // Then check in custom_fields if it exists
    if (expense.custom_fields && expense.custom_fields[key] !== undefined) {
      return expense.custom_fields[key];
    }

    // Return a default value if nothing is found
    return "—";
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Expenses"
        description="Submit expenses and track them through approval and payment."
        actions={
          <Button onClick={handleNew}>
            <PlusCircle />
            New Expense
          </Button>
        }
      />
      <Tabs
        value={activeTab}
        onValueChange={(v) => handleTabChange(v as "my" | "pending" | "all")}
        className="gap-4"
      >
        <TabsList>
          {tabs.map((t) => (
            <TabsTrigger key={t.value} value={t.value}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>

        {tabs.map((t) => (
          <TabsContent key={t.value} value={t.value} className="space-y-4">
            {/* stats */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
              <StatCard label="Total Expense" value={statsLoading ? <Spinner className="size-6" /> : stats.total} icon={Receipt} />
              <StatCard
                label="Manager Approved"
                value={statsLoading ? <Spinner className="size-6" /> : stats.approved}
                icon={UserCheck}
                tone="info"
              />
              <StatCard
                label="Finance Approved"
                value={statsLoading ? <Spinner className="size-6" /> : stats.finance_approved}
                icon={BadgeCheck}
                tone="success"
              />
              <StatCard
                label="Expense Pending"
                value={statsLoading ? <Spinner className="size-6" /> : stats.pending}
                icon={Clock}
                tone="warning"
              />
              <StatCard
                label="Manager Rejected"
                value={statsLoading ? <Spinner className="size-6" /> : stats.rejected}
                icon={XCircle}
                tone="danger"
              />
              <StatCard
                label="Finance Rejected"
                value={statsLoading ? <Spinner className="size-6" /> : stats.finance_rejected}
                icon={Ban}
                tone="danger"
              />
            </div>
            {/* toolbar */}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="outline"
                aria-expanded={showFilters}
                onClick={() => setShowFilters((s) => !s)}
              >
                <Filter />
                Filters
              </Button>
              {isExportEnabled && (
                <Button
                  variant="outline"
                  disabled={exporting}
                  onClick={() => setExportModalOpen(true)}
                >
                  <Download />
                  {exporting ? "Exporting…" : "Export"}
                </Button>
              )}
            </div>

            {showFilters && (
              <Card>
                <CardContent className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className={`space-y-1`}>
                      <Label htmlFor="exp-filter-type">Expense Type</Label>
                      <ExpenseMultiSelect
                        id="exp-filter-type"
                        allLabel="All Expense Types"
                        options={expenseTypeOptions.map((option) => ({
                          value: option,
                          label: option,
                        }))}
                        placeholder="Expense Type"
                        searchPlaceholder="Search expense type..."
                        searchValue={searchQuery.expenseType}
                        selected={filters.expenseType}
                        onChange={(selected) =>
                          setFilters((prev) => ({ ...prev, expenseType: selected }))
                        }
                        onSearchChange={(value) =>
                          setSearchQuery((prev) => ({ ...prev, expenseType: value }))
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="exp-filter-project">Project of Expense</Label>
                      <ExpenseMultiSelect
                        id="exp-filter-project"
                        allLabel="All Projects"
                        options={locationOptions.map((option) => ({
                          value: option,
                          label: option,
                        }))}
                        placeholder="Project of Expense"
                        searchPlaceholder="Search projects..."
                        searchValue={searchQuery.projectOfExpense}
                        selected={filters.projectOfExpense}
                        onChange={(selected) =>
                          setFilters((prev) => ({
                            ...prev,
                            projectOfExpense: selected,
                          }))
                        }
                        onSearchChange={(value) =>
                          setSearchQuery((prev) => ({
                            ...prev,
                            projectOfExpense: value,
                          }))
                        }
                      />
                    </div>
                    {/* <div className="space-y-1">
                      <Label>Event</Label>
                      <Select
                        value={filters.eventName || OPTION_ALL}
                        onValueChange={(v) =>
                          setFilters({
                            ...filters,
                            eventName: v === OPTION_ALL ? "" : v,
                          })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue placeholder="Event Name" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={OPTION_ALL}>
                            All Event Names
                          </SelectItem>
                          {eventNameOptions.map((opt: string) => (
                            <SelectItem key={opt} value={opt}>
                              {opt}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div> */}
                    <div className="space-y-1">
                      <Label htmlFor="exp-filter-status">Status</Label>
                      <ExpenseMultiSelect
                        id="exp-filter-status"
                        allLabel="All Statuses"
                        options={statusOptions.map((option) => ({
                          value: option,
                          label: option,
                        }))}
                        placeholder="Status"
                        searchPlaceholder="Search status..."
                        searchValue={searchQuery.status}
                        selected={filters.status}
                        onChange={(selected) =>
                          setFilters((prev) => ({ ...prev, status: selected }))
                        }
                        onSearchChange={(value) =>
                          setSearchQuery((prev) => ({ ...prev, status: value }))
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <Label htmlFor="exp-filter-amount-min">Amount Min</Label>
                          <Input
                            id="exp-filter-amount-min"
                            type="number"
                            placeholder="Min"
                            value={filters.amountMin}
                            onChange={(e) => {
                              const v = e.target.value;
                              setAmountMinInput(v);
                              setFilters({ ...filters, amountMin: v });
                            }}
                            onBlur={() => {
                              if (!amountMinInput || amountMinInput.trim() === "") {
                                setAmountMinInput("");
                                setFilters({ ...filters, amountMin: "" });
                              }
                            }}
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor="exp-filter-amount-max">Amount Max</Label>
                          <Input
                            id="exp-filter-amount-max"
                            type="number"
                            placeholder="Max"
                            value={filters.amountMax}
                            onChange={(e) => {
                              const v = e.target.value;
                              setAmountMaxInput(v);
                              setFilters({ ...filters, amountMax: v });
                            }}
                            onBlur={() => {
                              if (!amountMaxInput || amountMaxInput.trim() === "") {
                                setAmountMaxInput("");
                                setFilters({ ...filters, amountMax: "" });
                              }
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-1">
                      <Label htmlFor="exp-filter-date-mode">Date</Label>
                      <Select
                        value={filters.dateMode || OPTION_ALL}
                        onValueChange={(value) =>
                          setFilters((prev) => {
                            if (value === OPTION_ALL) {
                              return {
                                ...prev,
                                dateMode: value,
                                dateFrom: [],
                                dateTo: "",
                              };
                            }
                            if (value === "SINGLE") {
                              return {
                                ...prev,
                                dateMode: value,
                                dateFrom: Array.isArray(prev.dateFrom)
                                  ? prev.dateFrom
                                  : prev.dateFrom
                                    ? [prev.dateFrom]
                                    : [],
                                dateTo: "",
                              };
                            }
                            return {
                              ...prev,
                              dateMode: value,
                              dateFrom: Array.isArray(prev.dateFrom)
                                ? prev.dateFrom[0] || ""
                                : prev.dateFrom,
                            };
                          })
                        }
                      >
                        <SelectTrigger id="exp-filter-date-mode" className="w-full">
                          <SelectValue placeholder="Date Range" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={OPTION_ALL}>All Dates</SelectItem>
                          <SelectItem value="SINGLE">Single Date</SelectItem>
                          <SelectItem value="CUSTOM">Custom Date</SelectItem>
                        </SelectContent>
                      </Select>
                      {filters.dateMode !== OPTION_ALL && (
                        <>
                          <Label htmlFor="exp-filter-date-from">
                            {filters.dateMode === "SINGLE"
                              ? "On Date"
                              : "From Date"}
                          </Label>
                          {filters.dateMode === "SINGLE" ? (
                            <ExpenseMultiSelect
                              id="exp-filter-date-from"
                              allLabel="All Dates"
                              options={availableDateOptions.map((date) => ({
                                value: date,
                                label: formatDate(date),
                              }))}
                              placeholder="Select Date"
                              searchPlaceholder="Search date..."
                              searchValue={searchQuery.dateFrom}
                              selected={selectedDateValues}
                              onChange={(selected) => {
                                setFilters((prev) => ({
                                  ...prev,
                                  dateFrom: selected,
                                }));
                                setSearchQuery((prev) => ({
                                  ...prev,
                                  dateFrom: "",
                                }));
                              }}
                              onSearchChange={(value) =>
                                setSearchQuery((prev) => ({
                                  ...prev,
                                  dateFrom: value,
                                }))
                              }
                            />
                          ) : (
                            <Input
                              id="exp-filter-date-from"
                              type="date"
                              placeholder="From"
                              value={
                                Array.isArray(filters.dateFrom)
                                  ? ""
                                  : filters.dateFrom
                              }
                              onChange={(e) =>
                                setFilters((prev) => ({
                                  ...prev,
                                  dateFrom: e.target.value,
                                }))
                              }
                            />
                          )}
                          {filters.dateMode === "CUSTOM" && (
                            <>
                              <Label htmlFor="exp-filter-date-to">To Date</Label>
                              <Input
                                id="exp-filter-date-to"
                                type="date"
                                placeholder="To"
                                value={filters.dateTo}
                                onChange={(e) =>
                                  setFilters((prev) => ({
                                    ...prev,
                                    dateTo: e.target.value,
                                  }))
                                }
                              />
                            </>
                          )}
                        </>
                      )}
                    </div>

                    <div className="space-y-1">
                      <Label htmlFor="exp-filter-created-by">Created By</Label>
                      <ExpenseMultiSelect
                        id="exp-filter-created-by"
                        allLabel="All Created By"
                        options={creatorOptions.map((option) => ({
                          value: option.id,
                          label: option.name,
                        }))}
                        placeholder="Created By"
                        searchPlaceholder="Search creator..."
                        searchValue={searchQuery.createdBy}
                        selected={filters.createdBy}
                        onChange={(selected) =>
                          setFilters((prev) => ({ ...prev, createdBy: selected }))
                        }
                        onSearchChange={(value) =>
                          setSearchQuery((prev) => ({ ...prev, createdBy: value }))
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="exp-filter-unique-id">Unique ID</Label>
                      <ExpenseMultiSelect
                        id="exp-filter-unique-id"
                        allLabel="All Unique IDs"
                        options={uniqueIdOptions.map((option) => ({
                          value: option,
                          label: option,
                        }))}
                        placeholder="Unique ID"
                        searchPlaceholder="Search unique ID..."
                        searchValue={searchQuery.uniqueId}
                        selected={
                          Array.isArray(filters.uniqueId)
                            ? filters.uniqueId
                            : filters.uniqueId
                              ? [filters.uniqueId]
                              : []
                        }
                        onChange={(selected) =>
                          setFilters((prev) => ({ ...prev, uniqueId: selected }))
                        }
                        onSearchChange={(value) =>
                          setSearchQuery((prev) => ({ ...prev, uniqueId: value }))
                        }
                      />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="exp-filter-approver">Approver</Label>
                      <ExpenseMultiSelect
                        id="exp-filter-approver"
                        allLabel="All Approvers"
                        options={approverOptions.map((option) => ({
                          value: option.id,
                          label: option.name,
                        }))}
                        placeholder="Approver"
                        searchPlaceholder="Search approver..."
                        searchValue={searchQuery.approver}
                        selected={filters.approver}
                        onChange={(selected) =>
                          setFilters((prev) => ({ ...prev, approver: selected }))
                        }
                        onSearchChange={(value) =>
                          setSearchQuery((prev) => ({ ...prev, approver: value }))
                        }
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button
                      variant="outline"
                      onClick={() => {
                        setFilters({
                          expenseType: [],
                          eventName: "",
                          projectOfExpense: [],
                          amountMin: "",
                          amountMax: "",
                          dateFrom: [],
                          dateTo: "",
                          dateMode: OPTION_ALL,
                          createdBy: [],
                          approver: [],
                          status: [],
                          uniqueId: [],
                        });
                        setSearchQuery({
                          expenseType: "",
                          projectOfExpense: "",
                          status: "",
                          dateFrom: "",
                          createdBy: "",
                          uniqueId: "",
                          approver: "",
                        });
                      }}
                    >
                      Clear Filters
                    </Button>
                    <Button
                      variant="outline"
                      onClick={() => setShowFilters(false)}>Close</Button>
                  </div>
                </CardContent>
              </Card>
            )}

            {/* table */}
            <div>
              <div className="data-table-wrap @container max-h-[70vh]">
                <Table>
                  <TableHeader className="sticky top-0 z-10">
                    <TableRow>
                      <TableHead>S.No.</TableHead>
                      <TableHead>Timestamp</TableHead>
                      <TableHead>Unique ID</TableHead>
                      {columns
                        .filter((c) => c.visible)
                        .map((c) => (
                          <TableHead key={c.key}>{c.label}</TableHead>
                        ))}
                      <TableHead>Status</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {loading ? (
                      <TableSkeleton
                        colSpan={columns.filter((c) => c.visible).length + 5}
                        rows={5}
                      />
                    ) : totalCount === 0 && !hasActiveFilters ? (
                      <TableRow className="hover:bg-transparent">
                        <TableCell
                          colSpan={columns.filter((c) => c.visible).length + 5}
                          className="p-0"
                        >
                          {/* sticky + container width keeps the message in view when the empty table is wider than its box */}
                          <EmptyState
                            className="sticky left-0 w-[100cqw]"
                            icon={Receipt}
                            title={
                              activeTab === "pending"
                                ? "Nothing waiting for your approval"
                                : "No expenses yet"
                            }
                            description={
                              activeTab === "pending"
                                ? "Submitted expenses assigned to you will show up here."
                                : "Expenses will show up here once they are submitted."
                            }
                          />
                        </TableCell>
                      </TableRow>
                    ) : totalCount === 0 ? (
                      <TableRow className="hover:bg-transparent">
                        <TableCell
                          colSpan={columns.filter((c) => c.visible).length + 5}
                          className="p-0"
                        >
                          <EmptyState
                            className="sticky left-0 w-[100cqw]"
                            icon={SearchX}
                            title={
                              filters.amountMin || filters.amountMax
                                ? "No expenses found in the selected amount range."
                                : "No expenses match the selected filters."
                            }
                            description="Try changing or clearing the filters."
                          />
                        </TableCell>
                      </TableRow>
                    ) : (
                      rows.map((exp, index) => {
                        const isHighlighted = highlightId === exp.id;
                        return (
                          <TableRow
                            key={exp.id}
                            ref={isHighlighted ? highlightedRowRef : null}
                            data-expense-row={exp.id}
                            className={isHighlighted ? "border-2 border-yellow-400 bg-yellow-50" : ""}
                          >
                            <TableCell className="w-12 text-center">
                              {getItemNumber(index)}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              {formatDateTime(exp.created_at)}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">
                              <div className="flex items-center space-x-2">
                                <span className="font-mono">
                                  {exp.unique_id || "N/A"}
                                </span>
                              </div>
                            </TableCell>
                            {columns
                              .filter((c) => c.visible)
                              .map((c) => (
                                <TableCell key={c.key}>
                                  {c.key === "amount" ? (
                                    formatCurrency(exp[c.key])
                                  ) : c.key === "date" ? (
                                    formatDate(exp[c.key])
                                  ) : c.key === "creator_name" ? (
                                    exp.creator?.full_name || "—"
                                  ) : c.key === "receipt" ? (
                                    exp.receipt ? (
                                      <Button
                                        variant="link"
                                        size="sm"
                                        className="p-0 h-auto font-normal"
                                        onClick={() => {
                                          if (exp.receipt?.path) {
                                            expenses
                                              .getReceiptUrl(exp.receipt.path)
                                              .then(({ url, error }) => {
                                                if (error) {
                                                  console.error(
                                                    "Error getting receipt URL:",
                                                    error
                                                  );
                                                  toast.error(
                                                    "Failed to load receipt"
                                                  );
                                                } else if (url) {
                                                  window.open(url, "_blank");
                                                }
                                              });
                                          }
                                        }}
                                      >
                                        View Receipt
                                      </Button>
                                    ) : exp.hasVoucher ? (
                                      <Button
                                        variant="link"
                                        size="sm"
                                        className="p-0 h-auto font-normal text-blue-600"
                                        onClick={() =>
                                          router.push(
                                            `/org/${slug}/expenses/${exp.id}/voucher`
                                          )
                                        }
                                      >
                                        View Voucher
                                      </Button>
                                    ) : (
                                      "No receipt or voucher"
                                    )
                                  ) : c.key === "approver" ? (
                                    (exp.custom_fields?.transferred_to_second_approver
                                      ? exp.approver?.full_name || exp.custom_fields?.transferred_to_approver_name
                                      : exp.custom_fields?.approver_name) || exp.approver?.full_name || "—"
                                  ) : c.key === "category" ? (
                                    getExpenseValue(exp, "category")
                                  ) : c.key === "event_title" ? (
                                    exp.event_title || "N/A"
                                  ) : typeof exp[c.key] === "object" &&
                                    exp[c.key] !== null ? (
                                    JSON.stringify(exp[c.key])
                                  ) : (
                                    exp[c.key] || "—"
                                  )}
                                </TableCell>
                              ))}
                            <TableCell>
                              <ExpenseStatusBadge status={exp.status} />
                            </TableCell>
                            <TableCell>
                              <div className="flex items-center gap-1">
                                <TooltipProvider>
                                  <Tooltip>
                                    <TooltipTrigger asChild>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        className="size-8 text-muted-foreground hover:text-foreground"
                                        aria-label="View expense"
                                        onClick={() => {
                                          setNavigatingViewId(exp.id);
                                          // For pending tab, add nextId to enable sequential approval flow
                                          // The detail page works out the next pending
                                          // expense itself, so no nextId is needed.
                                          router.push(
                                            `/org/${slug}/expenses/${exp.id}?fromTab=${activeTab}&page=${currentPage}`
                                          );
                                        }}
                                      >
                                        {navigatingViewId === exp.id ? (
                                          <Spinner className="w-4 h-4" />
                                        ) : (
                                          <Eye className="w-4 h-4" />
                                        )}
                                      </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                      <p>View Expense</p>
                                    </TooltipContent>
                                  </Tooltip>
                                </TooltipProvider>
                                {exp.status === "submitted" &&
                                  exp.approver?.user_id !== user?.id && (
                                    <TooltipProvider>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="size-8 text-muted-foreground hover:text-foreground"
                                            aria-label="Edit expense"
                                            onClick={() => {
                                              setNavigatingEditId(exp.id);
                                              router.push(
                                                `/org/${slug}/expenses/${exp.id}/edit`
                                              );
                                            }}
                                          >
                                            {navigatingEditId === exp.id ? (
                                              <Spinner className="w-4 h-4" />
                                            ) : (
                                              <Pencil className="w-4 h-4" />
                                            )}
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>
                                          <p>Edit Expense</p>
                                        </TooltipContent>
                                      </Tooltip>
                                    </TooltipProvider>
                                  )}
                                {(userRole === "admin" ||
                                  userRole === "owner") && (
                                    <TooltipProvider>
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="size-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                                            aria-label="Delete expense"
                                            onClick={() => handleDelete(exp.id)}
                                          >
                                            <Trash2 className="w-4 h-4" />
                                          </Button>
                                        </TooltipTrigger>
                                        <TooltipContent>
                                          <p>Delete Expense</p>
                                        </TooltipContent>
                                      </Tooltip>
                                    </TooltipProvider>
                                  )}
                              </div>
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
              {totalCount > 0 && (
                <Pagination
                  currentPage={currentPage}
                  totalPages={totalPages}
                  totalItems={totalCount}
                  onPageChange={handlePageChange}
                  isLoading={loading}
                  itemLabel="Expenses"
                />
              )}
            </div>
          </TabsContent>
        ))}
      </Tabs>

      <Dialog
        open={deleteConfirmation.isOpen}
        onOpenChange={(open) =>
          !isDeleting &&
          setDeleteConfirmation((prev) => ({ ...prev, isOpen: open }))
        }
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete Expense</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete this expense? <br></br> It moves to Trash,
              where an owner can restore or permanently delete it.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={isDeleting}
              onClick={() =>
                setDeleteConfirmation({ isOpen: false, expenseId: null })
              }
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteConfirm}
              disabled={isDeleting}
            >
              {isDeleting && <Spinner className="h-4 w-4" />}
              {isDeleting ? "Deleting..." : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={exportModalOpen}
        onOpenChange={setExportModalOpen}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Export Expenses</DialogTitle>
            <DialogDescription>
              Choose the format in which you want to export your expenses.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Button
              variant="outline"
              onClick={() => {
                handleExport("excel");
                setExportModalOpen(false);
              }}
              className="w-full"
            >
              <FileSpreadsheet />
              Microsoft Excel (.xlsx)
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                handleExport("csv");
                setExportModalOpen(false);
              }}
              className="w-full"
            >
              <FileText />
              CSV (.csv)
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

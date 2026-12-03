"use client";

import { useOrgStore } from "@/store/useOrgStore";
import { expenses } from "@/lib/db";
import supabase from "@/lib/supabase";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, Eye, Filter, Loader2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { formatDateTime } from "@/lib/utils";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import { ExpenseStatusBadge } from "@/components/ExpenseStatusBadge";
import { Button } from "@/components/ui/button";
import { Pagination, PER_PAGE, usePagination } from "@/components/pagination";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { sendExpenseNotification } from "@/lib/notify";
const formatCurrency = (amount: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
  }).format(amount);

const calculateTdsAmount = (
  baseAmount: number | null | undefined,
  percentage: number | null | undefined
) => {
  if (!percentage || baseAmount === null || baseAmount === undefined) return null;
  const amount = (baseAmount * percentage) / 100;
  return amount;
};

const toDateOnly = (value?: string | Date | null) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const formatDateForLabel = (dateValue: string) => {
  if (!dateValue) return "";
  const parsedDate = new Date(dateValue);
  if (Number.isNaN(parsedDate.getTime())) return dateValue;
  return parsedDate.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

const isDateWithinRange = (
  value: string | Date | null | undefined,
  mode: string,
  startDate: string | string[],
  endDate: string
) => {
  if (mode === "All Dates") return true;

  const dateValue = toDateOnly(value);
  if (!dateValue) return false;

  if (mode === "Single Date") {
    const selectedDates = Array.isArray(startDate)
      ? startDate
      : startDate
        ? [startDate]
        : [];
    if (!selectedDates.length) return true;
    return selectedDates.includes(dateValue);
  }

  if (mode === "Custom Date") {
    const rangeStart = Array.isArray(startDate) ? startDate[0] : startDate;
    if (!rangeStart || !endDate) return false;
    return dateValue >= rangeStart && dateValue <= endDate;
  }

  return true;
};

type MultiSelectOption = { value: string; label: string };

function ApprovalMultiSelect({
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
      : selected.length === 1
        ? selectedLabels[0] || selected[0]
        : `${selected.length} selected`;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          className="mt-2 w-full justify-between font-normal"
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

const normalizeSelections = (value: unknown, allLabel: string): string[] => {
  if (Array.isArray(value)) {
    return value.filter(
      (item): item is string =>
        typeof item === "string" && item !== allLabel
    );
  }
  return typeof value === "string" && value && value !== allLabel
    ? [value]
    : [];
};

export default function FinanceReview() {
  const { organization } = useOrgStore();
  const orgId = organization?.id;
  const router = useRouter();
  const searchParams = useSearchParams();

  const [expenseList, setExpenseList] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [confirmApproveAllOpen, setConfirmApproveAllOpen] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [hasAppliedHighlight, setHasAppliedHighlight] = useState(false);
  const highlightedRowRef = useRef<HTMLTableRowElement | null>(null);

  const [filterOpen, setFilterOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState({
    expenseType: "",
    eventName: "",
    submittedBy: "",
    approvedBy: "",
    location: "",
    uniqueId: "",
    startDate: "",
  });
  const [filters, setFilters] = useState({
    expenseType: [] as string[],
    eventName: [] as string[],
    submittedBy: [] as string[],
    approvedBy: [] as string[],
    location: [] as string[],
    uniqueId: [] as string[],
    minAmount: "",
    maxAmount: "",
    minActualAmount: "",
    maxActualAmount: "",
    dateMode: "All Dates",
    startDate: [] as string[] | string,
    endDate: "",
  });

  // so they are not lost when navigating back from an expense view
  const isMounted = useRef(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const saved = sessionStorage.getItem("finance-approvals-filters");
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          if (parsed.filters) {
            const savedFilters = parsed.filters;
            setFilters((prev) => ({
              ...prev,
              ...savedFilters,
              expenseType: normalizeSelections(
                savedFilters.expenseType,
                "All Expense Type"
              ),
              eventName: normalizeSelections(savedFilters.eventName, "All Events"),
              submittedBy: normalizeSelections(
                savedFilters.submittedBy,
                "All Submitters"
              ),
              approvedBy: normalizeSelections(
                savedFilters.approvedBy,
                "All Approvers"
              ),
              location: normalizeSelections(
                savedFilters.location,
                "All Locations"
              ),
              uniqueId: normalizeSelections(
                savedFilters.uniqueId,
                "All Unique IDs"
              ),
              startDate:
                savedFilters.dateMode === "Single Date"
                  ? normalizeSelections(savedFilters.startDate, "none")
                  : typeof savedFilters.startDate === "string"
                    ? savedFilters.startDate
                    : "",
            }));
          }
          if (parsed.searchQuery) setSearchQuery(parsed.searchQuery);
          if (parsed.filterOpen !== undefined) setFilterOpen(parsed.filterOpen);
        } catch (e) {
          console.error("Failed to parse saved filters", e);
        }
      }
    }
    setTimeout(() => {
      isMounted.current = true;
    }, 0);
  }, []);

  // so they are not lost when navigating back from an expense view
  useEffect(() => {
    if (isMounted.current && typeof window !== "undefined") {
      sessionStorage.setItem(
        "finance-approvals-filters",
        JSON.stringify({ filters, searchQuery, filterOpen })
      );
    }
  }, [filters, searchQuery, filterOpen]);

  const expenseTypeOptions = useMemo(
    () => Array.from(new Set(expenseList.map((e) => e.expense_type).filter(Boolean))),
    [expenseList]
  );
  const eventNameOptions = useMemo(
    () => Array.from(new Set(expenseList.map((e) => e.event_title).filter(Boolean))),
    [expenseList]
  );
  const submittedByOptions = useMemo(
    () => Array.from(new Set(expenseList.map((e) => e.creator_name).filter(Boolean))),
    [expenseList]
  );
  const approvedByOptions = useMemo(
    () => Array.from(new Set(expenseList.map((e) => e.approver_name).filter(Boolean))),
    [expenseList]
  );
  const locationOptions = useMemo(
    () => Array.from(new Set(expenseList.map((e) => e.location).filter(Boolean))),
    [expenseList]
  );
  const uniqueIdOptions = useMemo(
    () => Array.from(new Set(expenseList.map((e) => e.unique_id).filter(Boolean))),
    [expenseList]
  );
  const singleDateOptions = useMemo(() => {
    const dates = Array.from(
      new Set(expenseList.map((e) => toDateOnly(e.date)).filter(Boolean))
    );

    return dates.sort((a, b) => a.localeCompare(b));
  }, [expenseList]);
  const selectedDateValues = Array.isArray(filters.startDate)
    ? filters.startDate
    : filters.startDate
      ? [filters.startDate]
      : [];
  const availableDateOptions = [
    ...new Set([...singleDateOptions, ...selectedDateValues]),
  ];
  const singleDateModeLabel =
    selectedDateValues.length === 1
      ? `Single Date (${formatDateForLabel(selectedDateValues[0])})`
      : selectedDateValues.length > 1
        ? `Single Date (${selectedDateValues.length} selected)`
        : "Single Date";

  const filteredExpenseList = useMemo(() => {
    const getActualAmount = (expense: any) => {
      const tdsBaseAmount = expense.approved_amount ?? expense.amount ?? 0;
      const tdsAmount =
        expense.tds_deduction_amount ??
        (expense.tds_deduction_percentage
          ? calculateTdsAmount(tdsBaseAmount, expense.tds_deduction_percentage) ?? 0
          : 0);
      const securityDepositAmount = expense.security_deposit_amount ?? 0;
      let actualAmountBase = expense.amount ?? 0;
      if (!expense.tds_deduction_percentage && !expense.tds_deduction_amount && expense.approved_amount) {
        actualAmountBase = expense.approved_amount;
      }
      const roundedTdsAmount = tdsAmount ? Math.round(tdsAmount) : 0;
      const amount = actualAmountBase - roundedTdsAmount - securityDepositAmount;
      if (!tdsAmount) return amount;
      return Math.round(amount);
    };

    return expenseList.filter((expense) => {
      if (
        filters.expenseType.length > 0 &&
        !filters.expenseType.includes(expense.expense_type)
      ) {
        return false;
      }

      if (
        filters.eventName.length > 0 &&
        !filters.eventName.includes(expense.event_title || "N/A")
      ) {
        return false;
      }

      if (
        filters.submittedBy.length > 0 &&
        !filters.submittedBy.includes(expense.creator_name || "")
      ) {
        return false;
      }

      if (
        filters.approvedBy.length > 0 &&
        !filters.approvedBy.includes(expense.approver_name || "")
      ) {
        return false;
      }

      if (
        filters.location.length > 0 &&
        !filters.location.includes(expense.location || "")
      ) {
        return false;
      }

      if (
        filters.uniqueId.length > 0 &&
        !filters.uniqueId.includes(expense.unique_id || "")
      ) {
        return false;
      }

      const amount = Number(expense.amount ?? 0);
      if (filters.minAmount !== "" && amount < Number(filters.minAmount)) {
        return false;
      }
      if (filters.maxAmount !== "" && amount > Number(filters.maxAmount)) {
        return false;
      }

      const actualAmount = getActualAmount(expense);
      if (
        filters.minActualAmount !== "" &&
        actualAmount < Number(filters.minActualAmount)
      ) {
        return false;
      }
      if (
        filters.maxActualAmount !== "" &&
        actualAmount > Number(filters.maxActualAmount)
      ) {
        return false;
      }

      if (
        !isDateWithinRange(
          expense.date,
          filters.dateMode,
          filters.startDate,
          filters.endDate
        )
      ) {
        return false;
      }

      return true;
    });
  }, [expenseList, filters]);

  // Use pagination hook
  const pagination = usePagination(filteredExpenseList);

  const highlightQuery = searchParams.get("expID");
  const pageQuery = searchParams.get("page");

  useEffect(() => {
    setHighlightId(highlightQuery);
    setHasAppliedHighlight(false);
  }, [highlightQuery]);

  useEffect(() => {
    if (!highlightId) return;
    const timer = window.setTimeout(() => setHighlightId(null), 10000);
    return () => window.clearTimeout(timer);
  }, [highlightId]);

  useEffect(() => {
    async function fetchExpenses() {
      if (!orgId) return;

      try {
        setLoading(true);
        // Only manager-approved expenses are shown here, so ask the database
        // for just those instead of downloading the whole org (~20k rows).
        const { data, error } = await expenses.getByOrg(orgId, (q) =>
          q.eq("status", "approved")
        );
        if (error) throw error;

        let managerApprovedExpenses = (data || [])
          .filter((exp: any) => exp.status === "approved")
          .map((exp: any) => ({
            ...exp,
            expense_type: exp.category || exp.type || exp.expense_type || "—",
            approver_name: exp.approver?.full_name || "—",
            creator_name: exp.creator?.full_name || "—",
            tds_deduction_percentage: exp.tds_deduction_percentage ?? null,
            tds_deduction_amount: exp.tds_deduction_amount ?? null,
            actual_amount: exp.actual_amount ?? null,
          }));

        // Sort by manager_approve_time in ascending order (earliest first)
        if (managerApprovedExpenses.length > 0) {
          managerApprovedExpenses.sort((a: any, b: any) => {
            const timeA = a.manager_approve_time ? new Date(a.manager_approve_time).getTime() : 0;
            const timeB = b.manager_approve_time ? new Date(b.manager_approve_time).getTime() : 0;
            // Put null/undefined timestamps at the end
            if (!timeA && !timeB) return 0;
            if (!timeA) return 1;
            if (!timeB) return -1;
            return timeA - timeB;
          });
        }

        // Bulk fetch event titles
        const eventIds = [
          ...new Set(
            managerApprovedExpenses
              .map((e: any) => e.event_id)
              .filter((id: any) => typeof id === "string" && id.length > 0)
          ),
        ];

        if (eventIds.length > 0) {
          const { data: eventsData, error: evErr } = await supabase
            .from("expense_events")
            .select("id,title")
            .in("id", eventIds);
          if (!evErr && eventsData) {
            const titleMap: Record<string, string> = {};
            eventsData.forEach((ev: { id: string; title: string }) => {
              titleMap[ev.id] = ev.title;
            });
            managerApprovedExpenses = managerApprovedExpenses.map((e: any) => ({
              ...e,
              event_title: e.event_id ? titleMap[e.event_id] || "N/A" : "N/A",
            }));
          } else {
            managerApprovedExpenses = managerApprovedExpenses.map((e: any) => ({
              ...e,
              event_title: "N/A",
            }));
          }
        } else {
          managerApprovedExpenses = managerApprovedExpenses.map((e: any) => ({
            ...e,
            event_title: "N/A",
          }));
        }

        setExpenseList(managerApprovedExpenses);
      } catch (error: any) {
        toast.error("Failed to load expenses", {
          description: error.message,
        });
      } finally {
        setLoading(false);
      }
    }

    fetchExpenses();
  }, [orgId]);

  useEffect(() => {
    if (!filteredExpenseList.length) return;

    if (pageQuery) {
      const parsed = parseInt(pageQuery, 10);
      if (!Number.isNaN(parsed)) {
        const clamped = Math.min(Math.max(parsed, 1), pagination.totalPages);
        if (clamped !== pagination.currentPage) {
          pagination.setCurrentPage(clamped);
        }
      }
      return;
    }

    if (highlightQuery) {
      const targetIndex = filteredExpenseList.findIndex((item) => item.id === highlightQuery);
      if (targetIndex !== -1) {
        const targetPage = Math.floor(targetIndex / PER_PAGE) + 1;
        if (targetPage !== pagination.currentPage) {
          pagination.setCurrentPage(targetPage);
        }
      }
    }
  }, [
    filteredExpenseList,
    highlightQuery,
    pageQuery,
    pagination.setCurrentPage,
    pagination.totalPages,
  ]);

  const handlePageChange = (nextPage: number) => {
    if (nextPage === pagination.currentPage) return;

    pagination.setCurrentPage(nextPage);

    const nextParams = new URLSearchParams(searchParams.toString());
    nextParams.set("tab", "approvals");
    nextParams.set("page", String(nextPage));
    nextParams.delete("expID");

    router.replace(`?${nextParams.toString()}`, { scroll: false });
  };

  useEffect(() => {
    if (!highlightId || hasAppliedHighlight) return;

    const isVisible = pagination.paginatedData.some((item) => item.id === highlightId);
    if (!isVisible) return;

    const timer = window.setTimeout(() => {
      highlightedRowRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      setHasAppliedHighlight(true);
    }, 200);

    return () => window.clearTimeout(timer);
  }, [highlightId, hasAppliedHighlight, pagination.paginatedData]);

  const handleViewClick = (expense: any) => {
    if (!organization?.slug || !expense?.id) return;
    setViewingId(expense.id);
    const params = new URLSearchParams();
    params.set("tab", "approvals");
    params.set("expID", expense.id);
    params.set("page", String(pagination.currentPage));
    router.push(`/org/${organization.slug}/finance/${expense.id}?${params.toString()}`);
  };

  const handleApproveAll = async () => {
    if (!orgId || filteredExpenseList.length === 0) {
      toast.warning("No expenses to approve.");
      return;
    }

    try {
      setLoading(true);

      const results = await Promise.all(
        filteredExpenseList.map((expense) =>
          expenses
            .updateByFinance(expense.id, true, "")
            .catch((err) => ({ error: err }))
        )
      );

      const failed = results.filter((res: any) => res?.error);
      if (failed.length > 0) {
        toast.error(`${failed.length} approvals failed`);
      } else {
        toast.success("All expenses have been approved by Finance. Email notification has been sent to the expense creator.");

        // Send email notifications to all expense creators
        await Promise.all(
          filteredExpenseList.map((expense) =>
            // Only send email if creator email exists
            (expense.creator?.email || expense.creator_email) ?
              sendExpenseNotification("creator", {
                  expenseId: expense.id,
                  creatorEmail: expense.creator?.email || expense.creator_email,
                  creatorName: expense.creator_name,
                  approverName: "Finance Team",
                  orgName: organization?.name,
                  slug: organization?.slug,
                  amount: expense.amount,
                  expenseType: expense.expense_type,
                  status: "finance_approved",
                  decisionStage: "finance",
                }).catch((err) => {
                console.error("Failed to send notification for expense:", expense.id, err);
              })
              : Promise.resolve()
          )
        );
      }

      setExpenseList([]);
    } catch (err: any) {
      toast.error("Approval failed", { description: err.message });
    } finally {
      setLoading(false);
    }
  };

  const clearFilters = () => {
    setFilters({
      expenseType: [],
      eventName: [],
      submittedBy: [],
      approvedBy: [],
      location: [],
      uniqueId: [],
      minAmount: "",
      maxAmount: "",
      minActualAmount: "",
      maxActualAmount: "",
      dateMode: "All Dates",
      startDate: [],
      endDate: "",
    });
    setSearchQuery({
      expenseType: "",
      eventName: "",
      submittedBy: "",
      approvedBy: "",
      location: "",
      uniqueId: "",
      startDate: "",
    });
  };

  const handleTdsChange = async (expenseId: string, value: string) => {
    const percentage = value ? Number.parseInt(value, 10) : null;
    const updatedExpenses = expenseList.map((exp) => {
      if (exp.id !== expenseId) return exp;
      const tdsBaseAmount = exp.approved_amount ?? exp.amount ?? 0;
      const tdsAmount = calculateTdsAmount(tdsBaseAmount, percentage);
      const securityDepositAmount = exp.security_deposit_amount ?? 0;
      const actualAmountBase = exp.amount ?? 0;
      const actualAmount = Math.round(actualAmountBase - (tdsAmount ?? 0) - securityDepositAmount);
      return {
        ...exp,
        tds_deduction_percentage: percentage,
        tds_deduction_amount: tdsAmount,
        tds_round_off_amount: tdsAmount !== null ? Math.round(tdsAmount) : null,
        actual_amount: actualAmount,
      };
    });

    setExpenseList(updatedExpenses);

    const expense = updatedExpenses.find((exp) => exp.id === expenseId);
    const tdsAmount = expense?.tds_deduction_amount ?? null;
    const actualAmount = expense?.actual_amount ?? null;

    const { error } = await supabase
      .from("expense_new")
      .update({
        tds_deduction_percentage: percentage,
        tds_deduction_amount: tdsAmount,
        tds_round_off_amount: tdsAmount !== null ? Math.round(tdsAmount) : null,
        actual_amount: actualAmount,
      })
      .eq("id", expenseId);

    if (error) {
      toast.error(`Failed to ${percentage === null ? 'remove' : 'update'} TDS deduction`);
    } else {
      if (percentage === null) {
        toast.success("TDS deduction removed successfully", {
          style: { border: "1px solid #f59e0b", background: "#fffbeb" },
          classNames: { icon: "text-[#f59e0b]" }
        });
      } else {
        toast.success("TDS deduction updated successfully", {
          style: { border: "1px solid #22c55e", background: "#f2faf5ff" },
          classNames: { icon: "text-[#22c55e]" }
        });
      }
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {/* <h2 className="subsection-heading">Finance Review</h2> */}
        <Button
          variant="outline"
          className="flex-1 sm:flex-none"
          onClick={() => setFilterOpen((s) => !s)}
        >
          <Filter className="h-4 w-4" />
          Filters
        </Button>
        <Button
          className="flex-1 sm:flex-none"
          onClick={() => setConfirmApproveAllOpen(true)}
          disabled={filteredExpenseList.length === 0 || loading}
        >
          Approve All
        </Button>
      </div>

      {filterOpen && (
        <div className="rounded-xl border bg-card p-4 shadow-xs">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <Label htmlFor="approvals-filter-unique-id">Unique ID</Label>
              <ApprovalMultiSelect
                id="approvals-filter-unique-id"
                allLabel="All Unique IDs"
                options={uniqueIdOptions.map((option) => ({
                  value: option,
                  label: option,
                }))}
                placeholder="All Unique IDs"
                searchPlaceholder="Search unique ID..."
                searchValue={searchQuery.uniqueId}
                selected={filters.uniqueId}
                onChange={(selected) =>
                  setFilters((prev) => ({ ...prev, uniqueId: selected }))
                }
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, uniqueId: value }))
                }
              />
            </div>

            <div>
              <Label htmlFor="approvals-filter-expense-type">Expense Type</Label>
              <ApprovalMultiSelect
                id="approvals-filter-expense-type"
                allLabel="All Expense Type"
                options={expenseTypeOptions.map((option) => ({
                  value: option,
                  label: option,
                }))}
                placeholder="All Expense Type"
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

            <div>
              <Label htmlFor="approvals-filter-event-name">Event Name</Label>
              <ApprovalMultiSelect
                id="approvals-filter-event-name"
                allLabel="All Events"
                options={eventNameOptions.map((option) => ({
                  value: option,
                  label: option,
                }))}
                placeholder="All Events"
                searchPlaceholder="Search events..."
                searchValue={searchQuery.eventName}
                selected={filters.eventName}
                onChange={(selected) =>
                  setFilters((prev) => ({ ...prev, eventName: selected }))
                }
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, eventName: value }))
                }
              />
            </div>

            <div>
              <Label htmlFor="approvals-filter-location">Project of Expense</Label>
              <ApprovalMultiSelect
                id="approvals-filter-location"
                allLabel="All Projects"
                options={locationOptions.map((option) => ({
                  value: option,
                  label: option,
                }))}
                placeholder="All Projects"
                searchPlaceholder="Search projects..."
                searchValue={searchQuery.location}
                selected={filters.location}
                onChange={(selected) =>
                  setFilters((prev) => ({ ...prev, location: selected }))
                }
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, location: value }))
                }
              />
            </div>

            <div>
              <Label htmlFor="approvals-filter-min-amount">Amount Range</Label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Input
                  id="approvals-filter-min-amount"
                  type="number"
                  min={0}
                  placeholder="Min"
                  aria-label="Min amount"
                  value={filters.minAmount}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, minAmount: e.target.value }))
                  }
                />
                <Input
                  type="number"
                  min={0}
                  placeholder="Max"
                  aria-label="Max amount"
                  value={filters.maxAmount}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, maxAmount: e.target.value }))
                  }
                />
              </div>
            </div>

            <div>
              <Label htmlFor="approvals-filter-min-actual-amount">Actual Amount Range</Label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Input
                  id="approvals-filter-min-actual-amount"
                  type="number"
                  min={0}
                  placeholder="Min"
                  aria-label="Min actual amount"
                  value={filters.minActualAmount}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, minActualAmount: e.target.value }))
                  }
                />
                <Input
                  type="number"
                  min={0}
                  placeholder="Max"
                  aria-label="Max actual amount"
                  value={filters.maxActualAmount}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, maxActualAmount: e.target.value }))
                  }
                />
              </div>
            </div>

            <div>
              <Label htmlFor="approvals-filter-date">Date</Label>
              <Select
                value={filters.dateMode || "All Dates"}
                onValueChange={(v) =>
                  setFilters((prev) => {
                    const nextMode = v;
                    return {
                      ...prev,
                      dateMode: nextMode,
                      startDate:
                        nextMode === "All Dates"
                          ? []
                          : nextMode === "Single Date"
                            ? Array.isArray(prev.startDate)
                              ? prev.startDate
                              : prev.startDate
                                ? [prev.startDate]
                                : []
                            : Array.isArray(prev.startDate)
                              ? prev.startDate[0] || ""
                              : prev.startDate,
                      endDate: nextMode === "Custom Date" ? prev.endDate : "",
                    };
                  })
                }
              >
                <SelectTrigger id="approvals-filter-date" className="mt-2 w-full">
                  <SelectValue placeholder="All Dates" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All Dates">All Dates</SelectItem>
                  <SelectItem value="Single Date">
                    {singleDateModeLabel}
                  </SelectItem>
                  <SelectItem value="Custom Date">Custom Date</SelectItem>
                </SelectContent>
              </Select>

              {filters.dateMode === "Single Date" && (
                <ApprovalMultiSelect
                  id="approvals-filter-single-date"
                  allLabel="All Dates"
                  options={availableDateOptions.map((date) => ({
                    value: date,
                    label: formatDateForLabel(date),
                  }))}
                  placeholder="Select Date"
                  searchPlaceholder="Search date..."
                  searchValue={searchQuery.startDate}
                  selected={selectedDateValues}
                  onChange={(selected) => {
                    setFilters((prev) => ({ ...prev, startDate: selected }));
                    setSearchQuery((prev) => ({ ...prev, startDate: "" }));
                  }}
                  onSearchChange={(value) =>
                    setSearchQuery((prev) => ({ ...prev, startDate: value }))
                  }
                />
              )}

              {filters.dateMode === "Custom Date" && (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <Input
                    type="date"
                    aria-label="Start date"
                    value={
                      Array.isArray(filters.startDate)
                        ? filters.startDate[0] || ""
                        : filters.startDate
                    }
                    onChange={(e) =>
                      setFilters((prev) => ({ ...prev, startDate: e.target.value }))
                    }
                  />
                  <Input
                    type="date"
                    aria-label="End date"
                    value={filters.endDate}
                    onChange={(e) =>
                      setFilters((prev) => ({ ...prev, endDate: e.target.value }))
                    }
                  />
                </div>
              )}
            </div>

            <div>
              <Label htmlFor="approvals-filter-submitted-by">Submitted By</Label>
              <ApprovalMultiSelect
                id="approvals-filter-submitted-by"
                allLabel="All Submitters"
                options={submittedByOptions.map((option) => ({
                  value: option,
                  label: option,
                }))}
                placeholder="All Submitters"
                searchPlaceholder="Search submitter..."
                searchValue={searchQuery.submittedBy}
                selected={filters.submittedBy}
                onChange={(selected) =>
                  setFilters((prev) => ({ ...prev, submittedBy: selected }))
                }
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, submittedBy: value }))
                }
              />
            </div>

            <div>
              <Label htmlFor="approvals-filter-approved-by">Approved By</Label>
              <ApprovalMultiSelect
                id="approvals-filter-approved-by"
                allLabel="All Approvers"
                options={approvedByOptions.map((option) => ({
                  value: option,
                  label: option,
                }))}
                placeholder="All Approvers"
                searchPlaceholder="Search approver..."
                searchValue={searchQuery.approvedBy}
                selected={filters.approvedBy}
                onChange={(selected) =>
                  setFilters((prev) => ({ ...prev, approvedBy: selected }))
                }
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, approvedBy: value }))
                }
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={clearFilters}>
              Clear Filters
            </Button>
            <Button variant="outline" onClick={() => setFilterOpen(false)}>
              Close
            </Button>
          </div>
        </div>
      )}

      <div className="data-table-wrap max-h-[70vh]">
        <Table className="w-full text-sm">
          <TableHeader className="sticky top-0 z-10">
            <TableRow>
              <TableHead>S.No.</TableHead>
              <TableHead>Timestamp</TableHead>
              <TableHead>Unique ID</TableHead>
              <TableHead>
                Expense Type
              </TableHead>
              <TableHead>
                Event Name
              </TableHead>
              <TableHead>Project of Expense</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>
                TDS Deduction
              </TableHead>
              <TableHead className="text-right">
                Actual Amount
              </TableHead>
              <TableHead>Date</TableHead>
              <TableHead>
                Submitted By
              </TableHead>
              <TableHead>
                Approved By
              </TableHead>
              <TableHead className="text-center">Status</TableHead>
              <TableHead className="text-center">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableSkeleton colSpan={14} rows={5} />
            ) : filteredExpenseList.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={14}
                  className="text-start py-6 px-4 text-muted-foreground"
                >
                  {expenseList.length === 0
                    ? "Expenses are currently not available for finance review."
                    : "No expenses match selected filters."}
                </TableCell>
              </TableRow>
            ) : (
              pagination.paginatedData.map((expense, index) => {
                const isHighlighted = highlightId === expense.id;

                return (
                  <TableRow
                    key={expense.id}
                    ref={isHighlighted ? highlightedRowRef : null}
                    data-expense-row={expense.id}
                    className={isHighlighted ? "border-2 border-yellow-400 bg-yellow-50" : ""}
                  >
                  <TableCell className="tabular-nums">
                    {pagination.getItemNumber(index)}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {formatDateTime(expense.created_at)}
                  </TableCell>
                  <TableCell>
                    <span className="font-mono">
                      {expense.unique_id || "N/A"}
                    </span>
                  </TableCell>
                  <TableCell>
                    {expense.expense_type}
                  </TableCell>
                  <TableCell>
                    {expense.event_title || "N/A"}
                  </TableCell>
                  <TableCell>
                    {expense.location || "N/A"}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular-nums text-green-700">
                    {formatCurrency(expense.amount)}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Select
                        value={
                          expense.tds_deduction_percentage
                            ? String(expense.tds_deduction_percentage)
                            : "none"
                        }
                        onValueChange={(value) =>
                          handleTdsChange(expense.id, value === "none" ? "" : value)
                        }
                      >
                        <SelectTrigger
                          className="w-[110px] h-8 text-sm bg-background"
                          aria-label="TDS deduction percentage"
                        >
                          <SelectValue placeholder="Select %" />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">Select %</SelectItem>
                          {Array.from({ length: 50 }, (_, idx) => idx + 1).map(
                            (percent) => (
                              <SelectItem key={percent} value={String(percent)}>
                                {percent}%
                              </SelectItem>
                            )
                          )}
                        </SelectContent>
                      </Select>
                      <span className="text-xs text-amber-700 font-medium whitespace-nowrap">
                        {expense.tds_deduction_percentage
                          ? (() => {
                            const exactAmount = expense.tds_deduction_amount ??
                              calculateTdsAmount(
                                expense.approved_amount ?? expense.amount ?? 0,
                                expense.tds_deduction_percentage
                              ) ?? 0;
                            const roundAmount = expense.tds_round_off_amount;
                            return roundAmount != null 
                              ? `TDS amount: ${formatCurrency(exactAmount)} | Round off: ₹${roundAmount}`
                              : `TDS amount: ${formatCurrency(exactAmount)}`;
                          })()
                          : "—"}
                      </span>
                    </div>
                  </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatCurrency(
                        Math.round((expense.amount ?? 0) -
                          (expense.tds_deduction_amount ??
                            (expense.tds_deduction_percentage
                              ? calculateTdsAmount(
                                expense.approved_amount ?? expense.amount ?? 0,
                                expense.tds_deduction_percentage
                              ) ?? 0
                              : 0)) -
                          (expense.security_deposit_amount ?? 0))
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {new Date(expense.date).toLocaleDateString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        year: "numeric",
                      })}
                    </TableCell>
                    <TableCell>
                      {expense.creator_name}
                    </TableCell>
                    <TableCell>
                      {expense.approver_name}
                    </TableCell>
                    <TableCell className="px-4 py-3 text-center">
                      <ExpenseStatusBadge status="approved" />
                    </TableCell>
                    <TableCell className="px-4 py-3 text-center">
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label="View expense"
                              onClick={() => handleViewClick(expense)}
                              disabled={viewingId === expense.id}
                              className="size-8"
                            >
                              {viewingId === expense.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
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
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
      {filteredExpenseList.length > 0 && (
        <Pagination
          currentPage={pagination.currentPage}
          totalPages={pagination.totalPages}
          totalItems={pagination.totalItems}
          onPageChange={handlePageChange}
          isLoading={loading}
          itemLabel="Expenses"
        />
      )}
      <Dialog
        open={confirmApproveAllOpen}
        onOpenChange={setConfirmApproveAllOpen}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Bulk Approval</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Are you sure you want to approve all listed expenses?
          </p>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setConfirmApproveAllOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="neutral"
              onClick={async () => {
                setConfirmApproveAllOpen(false);
                await handleApproveAll(); // Call the actual approval logic
              }}
            >
              Yes, Approve All
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

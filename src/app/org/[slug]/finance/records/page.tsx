"use client";

import React from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import supabase from "@/lib/supabase";
import { expenses, organizations } from "@/lib/db";
import { fetchAllPagedRowsParallel } from "@/lib/paged-fetch";
import { fetchOrgVoucherMap } from "@/lib/expense-list";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import * as XLSX from "xlsx";
import {
  IndianRupee,
  Pencil,
  Save,
  Trash2,
  Funnel,
  Undo2,
  Filter,
  Eye,
  Download,
  Tag,
  CheckCircle,
  Loader2,
  ChevronDown,
} from "lucide-react";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { formatCurrency, formatDateTime } from "@/lib/utils";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import { toast } from "sonner";
import { ExpenseStatusBadge } from "@/components/ExpenseStatusBadge";
import { Button } from "@/components/ui/button";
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
import { Pagination } from "@/components/pagination";
import {
  comparePaymentRecords,
  enrichPaymentRecordsPage,
  fetchBankDetailsIndex,
  fetchPaymentRecordsPage,
  type BankDetailsIndex,
} from "@/lib/payment-records";
import { isExportEnabled, recordsPerPage } from "@/lib/features";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/empty-state";

// Native <select>s in the export dialogs, styled to match the Input primitive.
const nativeSelectClass =
  "mt-2 block h-9 w-full min-w-0 rounded-md border border-input bg-transparent px-3 text-base shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30";

const normalizeCustomFieldKey = (key: string) =>
  key.toLowerCase().replace(/[\s_-]+/g, "");

const getCustomFieldValue = (
  customFields: unknown,
  targetKey: string
): string | null => {
  if (!customFields) return null;

  let parsedCustomFields: unknown = customFields;
  if (typeof parsedCustomFields === "string") {
    try {
      parsedCustomFields = JSON.parse(parsedCustomFields);
    } catch {
      return null;
    }
  }

  if (!parsedCustomFields || typeof parsedCustomFields !== "object") return null;

  const fields = parsedCustomFields as Record<string, unknown>;
  const normalizedTargetKey = normalizeCustomFieldKey(targetKey);

  for (const [key, value] of Object.entries(fields)) {
    if (normalizeCustomFieldKey(key) === normalizedTargetKey) {
      if (typeof value === "string") return value;
      if (value === null || value === undefined) return null;
      return String(value);
    }
  }

  return null;
};

/**
 * S.No. in All Records is the record's "PD Row No."; in a bank tab it is that
 * bank's "REF No.". Both are persisted (`pd_row_no`, `bank_ref_no`, migration
 * 20260908000000) so they stop shifting whenever an earlier row is imported,
 * re-paid or removed. Until that migration has run the columns are absent from
 * the row, so fall back to the old positional numbering instead of showing
 * every S.No. as "—".
 */
const hasPersistedSequenceNumbers = (row: any) => Boolean(row) && "pd_row_no" in row;

const withSerialNumbers = (sorted: any[]) =>
  sorted.map((r: any, index: number) => {
    if (hasPersistedSequenceNumbers(r)) {
      return { ...r, serialNumber: r.pd_row_no ?? null };
    }
    // Positional numbering; "Mark as Advance" froze the number it saw so the
    // Advance Payment Records page could show the same S.No.
    const originalSerialNumber = r.custom_fields?.original_serial_number;
    const useFrozen =
      r.custom_fields?.marked_as_advance === true &&
      originalSerialNumber !== null &&
      originalSerialNumber !== undefined;
    return { ...r, serialNumber: useFrozen ? originalSerialNumber : index + 1 };
  });

/** An "Advance"-type expense that was marked as advance: moves to Advance Payment. */
const isAdvanceTypeMarked = (r: any) =>
  String(r?.expense_type || "").trim().toLowerCase() === "advance" &&
  r?.custom_fields?.marked_as_advance === true;

/** REF No. by record id for one bank: persisted, or positional before the migration. */
const bankRefNumbers = (rows: any[], bank: string) => {
  const map = new Map<string, number | null>();
  rows
    .filter((r: any) => (r.paid_by_bank || "") === bank)
    .forEach((r: any, idx: number) => {
      map.set(r.id, hasPersistedSequenceNumbers(r) ? (r.bank_ref_no ?? null) : idx + 1);
    });
  return map;
};

type MultiSelectOption = { value: string; label: string };

function RecordsMultiSelect({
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
  allLabel?: string;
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
          {allLabel && (
            <label className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm hover:bg-accent">
              <Checkbox
                checked={selected.length === 0}
                onCheckedChange={() => onChange([])}
              />
              {allLabel}
            </label>
          )}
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

const hasSelections = (value: string | string[]) =>
  Array.isArray(value) ? value.length > 0 : Boolean(value);

export default function PaymentRecords() {
  const RECORDS_PER_PAGE = recordsPerPage;
  // Full mode: every paid record (~19k). Loaded only when filters, exports or
  // edit need it — see ensureFullDataset().
  const [records, setRecordsState] = useState<any[]>([]);
  const [filteredRecords, setFilteredRecords] = useState<any[]>([]);
  const [fullStatus, setFullStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const fullMode = fullStatus === "ready";
  // Fast mode (default): only the rows on screen, straight from the database.
  const [pageRows, setPageRows] = useState<any[]>([]);
  const [pageTotal, setPageTotal] = useState(0);
  const [pageLoading, setPageLoading] = useState(true);
  const [pageReloadKey, setPageReloadKey] = useState(0);
  // Row updates (edit, UTR, bank, advance, removal) are written as updater
  // functions; apply them to the fast-mode rows too so the screen stays in
  // sync whichever mode is showing.
  const setRecords: React.Dispatch<React.SetStateAction<any[]>> = (value) => {
    setRecordsState(value);
    if (typeof value === "function") setPageRows(value);
  };
  const { slug } = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [highlightedExpenseId, setHighlightedExpenseId] = useState<string | null>(null);
  const highlightedRowRef = useRef<HTMLTableRowElement>(null);
  const hasReturnNavigationParams =
    Number(searchParams.get("page")) > 0 || Boolean(searchParams.get("expID"));
  const isRestoringViewedExpenseRef = useRef(hasReturnNavigationParams);

  // Filter state
  const [searchQuery, setSearchQuery] = useState({
    expenseType: "",
    eventName: "",
    createdBy: "",
    email: "",
    uniqueId: "",
    location: "",
    bills: "",
    utr: "",
    startDate: "",
    paidStartDate: "",
    tdsDeduction: "",
    securityDeposit: "",
    paidByBank: "",
  });
  const [filters, setFilters] = useState({
    expenseType: [] as string[],
    eventName: [] as string[],
    createdBy: [] as string[],
    email: [] as string[],
    uniqueId: [] as string[],
    location: [] as string[],
    bills: [] as string[],
    utr: [] as string[],
    startDate: "" as string | string[],
    endDate: "",
    dateMode: "All Dates",
    paidStartDate: "" as string | string[],
    paidEndDate: "",
    paidDateMode: "All Dates",
    minAmount: "",
    maxAmount: "",
    minActualAmount: "",
    maxActualAmount: "",
    tdsDeduction: [] as string[],
    securityDeposit: [] as string[],
    paidByBank: [] as string[],
  });

  // Is any filter actually narrowing the list? (Fast mode can't apply
  // filters, so an active filter switches the table to full mode.)
  const filtersActive =
    filters.expenseType.length > 0 ||
    filters.eventName.length > 0 ||
    filters.createdBy.length > 0 ||
    filters.email.length > 0 ||
    filters.uniqueId.length > 0 ||
    filters.location.length > 0 ||
    filters.bills.length > 0 ||
    filters.paidByBank.length > 0 ||
    filters.utr.length > 0 ||
    (filters.dateMode !== "All Dates" &&
      !(filters.dateMode === "Single Date" && !hasSelections(filters.startDate))) ||
    (filters.paidDateMode !== "All Dates" &&
      !(filters.paidDateMode === "Single Date" &&
        !hasSelections(filters.paidStartDate))) ||
    filters.minAmount !== "" ||
    filters.maxAmount !== "" ||
    filters.minActualAmount !== "" ||
    filters.maxActualAmount !== "" ||
    filters.tdsDeduction.length > 0 ||
    filters.securityDeposit.length > 0;

  // Table loading state for whichever mode is on screen.
  const loading = fullMode ? false : filtersActive ? fullStatus !== "error" : pageLoading;

  const isMounted = useRef(false);

  const [filterOpen, setFilterOpen] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const saved = sessionStorage.getItem("finance-records-filters");
      if (saved) {
        try {
          const parsed = JSON.parse(saved);
          const savedFilters = parsed.filters || parsed;
          setFilters((prev) => ({
            ...prev,
            ...savedFilters,
            expenseType: normalizeSelections(
              savedFilters.expenseType,
              "All Expense Type"
            ),
            eventName: normalizeSelections(savedFilters.eventName, "All Events"),
            createdBy: normalizeSelections(
              savedFilters.createdBy,
              "All Creators"
            ),
            email: normalizeSelections(savedFilters.email, "All Emails"),
            uniqueId: normalizeSelections(
              savedFilters.uniqueId,
              "All Unique IDs"
            ),
            location: normalizeSelections(
              savedFilters.location,
              "All Locations"
            ),
            bills: normalizeSelections(
              savedFilters.bills,
              "All Receipt/Voucher"
            ),
            utr: normalizeSelections(savedFilters.utr, "All UTRs"),
            startDate:
              savedFilters.dateMode === "Single Date"
                ? normalizeSelections(savedFilters.startDate, "none")
                : typeof savedFilters.startDate === "string"
                  ? savedFilters.startDate
                  : "",
            paidStartDate:
              savedFilters.paidDateMode === "Single Date"
                ? normalizeSelections(savedFilters.paidStartDate, "none")
                : typeof savedFilters.paidStartDate === "string"
                  ? savedFilters.paidStartDate
                  : "",
            paidByBank: normalizeSelections(
              savedFilters.paidByBank,
              "All Banks"
            ),
            tdsDeduction: normalizeSelections(
              savedFilters.tdsDeduction,
              "All TDS Deductions"
            ),
            securityDeposit: normalizeSelections(
              savedFilters.securityDeposit,
              "All Security Deposits"
            ),
          }));
          if (parsed.filterOpen !== undefined) {
            setFilterOpen(parsed.filterOpen);
          }
        } catch (e) {
          console.error("Failed to parse saved filters", e);
        }
      }
    }
    // Set mounted to true after reading so the second effect can start saving
    setTimeout(() => {
      isMounted.current = true;
    }, 0);
  }, []);

  useEffect(() => {
    if (isMounted.current && typeof window !== "undefined") {
      sessionStorage.setItem("finance-records-filters", JSON.stringify({ filters, filterOpen }));
    }
  }, [filters, filterOpen]);
  const [eventTitleLookup, setEventTitleLookup] = useState<
    Record<string, string>
  >({});
  const [eventOptions, setEventOptions] = useState<
    { id: string; title: string }[]
  >([]);

  // State for UTR editing functionality
  const [editingFields, setEditingFields] = useState<
    Record<string, { utr?: boolean }>
  >({});
  const [isPasswordVerified, setIsPasswordVerified] = useState(false);
  const [passwordModal, setPasswordModal] = useState({
    open: false,
    expenseId: null as null | string,
  });
  const [enteredPassword, setEnteredPassword] = useState("");

  // Bank filter tabs: All, NGIDFC Current, FCIDFC Current
  const [activeTab, setActiveTab] = useState<"all" | "ngidfc" | "fcidfc" | "kotak">("all");
  const BANK_STRING_MAP: Record<"ngidfc" | "fcidfc" | "kotak", "NGIDFC Current" | "FCIDFC Current" | "KOTAK"> =
  {
    ngidfc: "NGIDFC Current",
    fcidfc: "FCIDFC Current",
    kotak: "KOTAK",
  };

  useEffect(() => {
    const tabParam = searchParams.get("activeTab");
    if (tabParam === "ngidfc" || tabParam === "fcidfc" || tabParam === "kotak" || tabParam === "all") {
      setActiveTab(tabParam);
    }
  }, [searchParams]);

  useEffect(() => {
    isRestoringViewedExpenseRef.current = hasReturnNavigationParams;
  }, [hasReturnNavigationParams]);

  const handleBankTabChange = (value: "all" | "ngidfc" | "fcidfc" | "kotak") => {
    setActiveTab(value);
    const params = new URLSearchParams(searchParams.toString());
    params.set("tab", params.get("tab") || "records");
    params.set("activeTab", value);
    params.delete("expID");
    router.replace(`?${params.toString()}`, { scroll: false });
  };

  // Pagination over whichever mode is on screen. Same shape as the old
  // usePagination() result so the rest of the page is unchanged.
  const [currentPage, setCurrentPage] = useState(1);
  const totalItems = fullMode ? filteredRecords.length : filtersActive ? 0 : pageTotal;
  const paginatedData = useMemo(
    () =>
      fullMode
        ? filteredRecords.slice(
          (currentPage - 1) * RECORDS_PER_PAGE,
          currentPage * RECORDS_PER_PAGE
        )
        : filtersActive
          ? []
          : pageRows,
    [fullMode, filtersActive, filteredRecords, pageRows, currentPage, RECORDS_PER_PAGE]
  );
  const pagination = {
    currentPage,
    setCurrentPage,
    totalPages: Math.max(1, Math.ceil(totalItems / RECORDS_PER_PAGE)),
    totalItems,
    paginatedData,
    getItemNumber: (index: number) => (currentPage - 1) * RECORDS_PER_PAGE + index + 1,
    resetPage: () => setCurrentPage(1),
  };

  // Reset page when filters or the bank tab change
  useEffect(() => {
    if (!isRestoringViewedExpenseRef.current) {
      pagination.resetPage();
    }
  }, [filters, activeTab]);

  // Handle expID from URL parameter
  useEffect(() => {
    const expID = searchParams.get("expID");
    if (expID) {
      setHighlightedExpenseId(expID);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!highlightedExpenseId) return;

    const timer = window.setTimeout(() => {
      setHighlightedExpenseId(null);
    }, 10000);

    return () => window.clearTimeout(timer);
  }, [highlightedExpenseId]);

  useEffect(() => {
    const pageParam = Number(searchParams.get("page"));
    if (Number.isInteger(pageParam) && pageParam > 0) {
      pagination.setCurrentPage(Math.min(pageParam, pagination.totalPages));
    }
  }, [searchParams, pagination.totalPages, pagination.setCurrentPage]);

  // Move to the page containing the highlighted row
  useEffect(() => {
    const hasRequestedPage = Number(searchParams.get("page")) > 0;

    // Only possible with the full list; fast mode returns via ?page=.
    if (fullMode && highlightedExpenseId && filteredRecords.length > 0 && !hasRequestedPage) {
      const recordIndex = filteredRecords.findIndex(r => r.id === highlightedExpenseId);
      if (recordIndex !== -1) {
        const pageNumber = Math.floor(recordIndex / RECORDS_PER_PAGE) + 1;
        pagination.setCurrentPage(pageNumber);
      }
    }
  }, [fullMode, highlightedExpenseId, filteredRecords, searchParams, RECORDS_PER_PAGE, pagination.setCurrentPage]);

  // Scroll to highlighted row after the target page renders
  useEffect(() => {
    if (!highlightedExpenseId || !highlightedRowRef.current) return;

    const timer = window.setTimeout(() => {
      highlightedRowRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });

      if (hasReturnNavigationParams) {
        isRestoringViewedExpenseRef.current = false;
        const params = new URLSearchParams(searchParams.toString());
        params.delete("page");
        params.delete("expID");
        router.replace(`?${params.toString()}`, { scroll: false });
      }
    }, 200);

    return () => window.clearTimeout(timer);
  }, [highlightedExpenseId, pagination.currentPage, pagination.paginatedData, hasReturnNavigationParams, searchParams, router]);
  const [deleteModal, setDeleteModal] = useState<{
    open: boolean;
    id: string | null;
  }>({
    open: false,
    id: null,
  });
  const [sendBackModal, setSendBackModal] = useState<{
    open: boolean;
    id: string | null;
  }>({ open: false, id: null });
  const [sendBackLoading, setSendBackLoading] = useState(false);
  // Row whose "View details" page is still opening (spinner until navigation completes)
  const [viewingId, setViewingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [markAdvanceModal, setMarkAdvanceModal] = useState<{
    open: boolean;
    id: string | null;
  }>({ open: false, id: null });
  const [markAdvanceLoading, setMarkAdvanceLoading] = useState(false);
  const [confirmBankModal, setConfirmBankModal] = useState<{
    open: boolean;
    recordId: string | null;
    newVal: string;
    oldVal: string;
    sNo: number | string;
  }>({
    open: false,
    recordId: null,
    newVal: "",
    oldVal: "",
    sNo: "",
  });
  const [confirmBankLoading, setConfirmBankLoading] = useState(false);

  // Export state
  const [showExportModal, setShowExportModal] = useState(false);
  const [showExportDateModal, setShowExportDateModal] = useState(false);
  const [showFormatModal, setShowFormatModal] = useState(false);
  const [formatExportType, setFormatExportType] = useState<"records" | "tds">("records");
  const [showTdsExportModal, setShowTdsExportModal] = useState(false);
  const [tdsExportDateMode, setTdsExportDateMode] = useState<
    "Date-wise" | "Custom Date Range" | "Monthly"
  >("Date-wise");
  const [tdsExportDate, setTdsExportDate] = useState<string[]>([]);
  const [tdsExportDateSearch, setTdsExportDateSearch] = useState("");
  const [tdsExportStartDate, setTdsExportStartDate] = useState("");
  const [tdsExportEndDate, setTdsExportEndDate] = useState("");
  const [tdsExportMonth, setTdsExportMonth] = useState("");
  const [exportBankType, setExportBankType] = useState<
    "ALL_RECORDS" | "NGIDFC Current" | "FCIDFC Current" | "KOTAK" | "NO_BANK" | ""
  >("");
  const [exportDateFilters, setExportDateFilters] = useState({
    expenseDateMode: "All Dates",
    expenseStartDate: "",
    expenseEndDate: "",
    paidDateMode: "All Dates",
    paidStartDate: "",
    paidEndDate: "",
  });
  const [exportRangeLabel, setExportRangeLabel] = useState<"" | "Weekly" | "Monthly">("");
  const [showQuickExportModal, setShowQuickExportModal] = useState(false);
  const [quickExportMode, setQuickExportMode] = useState<"weekly" | "monthly">("weekly");
  const [quickExportDate, setQuickExportDate] = useState("");
  const [exportLocationFilter, setExportLocationFilter] = useState("All Locations");
  const [quickExportLocation, setQuickExportLocation] = useState("All Locations");

  const ADMIN_PASSWORD = "admin"; // your password

  const getBaseAmount = (record: any) =>
    Number(record.approved_amount ?? record.amount ?? 0);

  const getTdsAmount = (record: any) => {
    const stored = record.tds_deduction_amount;
    if (stored !== null && stored !== undefined && stored !== "") {
      return Number(stored);
    }
    const percentage = Number(record.tds_deduction_percentage ?? 0);
    if (!percentage) return null;
    const base = getBaseAmount(record);
    return Number(((base * percentage) / 100).toFixed(2));
  };

  const getSecurityDepositAmount = (record: any) => {
    const amount = record.security_deposit_amount;
    if (amount === null || amount === undefined || amount === "") {
      return null;
    }
    return Number(amount);
  };

  const hasTdsDeduction = (record: any) => {
    const stored = record.tds_deduction_amount;
    if (stored !== null && stored !== undefined && stored !== "") {
      return true;
    }
    return Number(record.tds_deduction_percentage ?? 0) > 0;
  };

  const getTdsDeductionPercentage = (record: any) =>
    Number(record.tds_deduction_percentage ?? 0);

  const getTdsDeductionOptionValue = (record: any) => {
    if (!hasTdsDeduction(record)) return "N/A";

    const percentage = getTdsDeductionPercentage(record);
    const amount = getTdsAmount(record) ?? 0;
    return `${percentage}|${amount.toFixed(2)}`;
  };

  const formatTdsDeductionOptionLabel = (optionValue: string) => {
    if (optionValue === "N/A") return "N/A";

    const [percentageText, amountText] = optionValue.split("|");
    const percentage = Number(percentageText);
    const amount = Number(amountText);
    const percentageLabel =
      Number.isFinite(percentage) && percentage > 0 ? `${percentage}%` : "—";

    return `${percentageLabel} (${formatCurrency(amount)})`;
  };

  const hasSecurityDeposit = (record: any) => {
    const amount = record.security_deposit_amount;
    return !(amount === null || amount === undefined || amount === "");
  };

  const getActualAmount = (record: any) => {
    const stored = record.actual_amount;
    if (stored !== null && stored !== undefined && stored !== "") {
      return Number(stored);
    }
    let base = Number(record.amount ?? 0);
    const tdsAmount = getTdsAmount(record);
    const securityDepositAmount = getSecurityDepositAmount(record);
    if (!tdsAmount && !record.tds_deduction_percentage && record.approved_amount) {
      base = Number(record.approved_amount);
    }
    if (
      !base &&
      !tdsAmount &&
      !record.tds_deduction_percentage &&
      !securityDepositAmount
    ) {
      return null;
    }
    const roundedTdsAmount = tdsAmount ? Math.round(tdsAmount) : 0;
    const amount = base - roundedTdsAmount - (securityDepositAmount ?? 0);
    if (!tdsAmount) return Number(amount.toFixed(2));
    return Math.round(amount);
  };

  const formatKotakVoucherDate = (dateValue?: string | Date | null) => {
    if (!dateValue) return "—";
    try {
      const d = new Date(dateValue);
      const day = d.toLocaleString("en-GB", {
        day: "2-digit",
        timeZone: "Asia/Kolkata",
      });
      const month = d.toLocaleString("en-GB", {
        month: "2-digit",
        timeZone: "Asia/Kolkata",
      });
      const year = d.toLocaleString("en-GB", {
        year: "numeric",
        timeZone: "Asia/Kolkata",
      });
      return `${day}-${month}-${year}`;
    } catch (err) {
      return "—";
    }
  };

  const toDateOnly = (value?: string | Date | null) => {
    if (!value) return "";
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return "";
    const year = d.getFullYear();
    const month = `${d.getMonth() + 1}`.padStart(2, "0");
    const day = `${d.getDate()}`.padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  const formatDateForDisplay = (dateValue?: string) => {
    if (!dateValue) return "";
    const [year, month, day] = dateValue.split("-");
    if (!year || !month || !day) return dateValue;
    return `${day}-${month}-${year}`;
  };

  const formatDateForInput = (date: Date) => {
    const year = date.getFullYear();
    const month = `${date.getMonth() + 1}`.padStart(2, "0");
    const day = `${date.getDate()}`.padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  const getMonthYearLabelForDateRange = (start?: string, end?: string) => {
    if (!start || !end) return null;

    const [startYear, startMonth, startDay] = start.split("-").map(Number);
    const [endYear, endMonth, endDay] = end.split("-").map(Number);
    if (
      !startYear ||
      !startMonth ||
      !startDay ||
      !endYear ||
      !endMonth ||
      !endDay
    ) {
      return null;
    }

    const isSameMonth = startYear === endYear && startMonth === endMonth;
    const isFirstDay = startDay === 1;
    const lastDayOfMonth = new Date(startYear, startMonth, 0).getDate();
    const isLastDay = endDay === lastDayOfMonth;

    if (!isSameMonth || !isFirstDay || !isLastDay) return null;

    const monthName = new Date(startYear, startMonth - 1, 1).toLocaleString("en-US", {
      month: "long",
    });
    return `${monthName}_${startYear}`;
  };

  const isDateWithinRange = (
    value: string | Date | null | undefined,
    mode: string,
    start: string | string[],
    end: string
  ) => {
    if (mode === "All Dates") return true;
    const dateValue = toDateOnly(value);
    if (!dateValue) return false;
    if (mode === "Single Date") {
      const selectedDates = Array.isArray(start)
        ? start
        : start
          ? [start]
          : [];
      if (!selectedDates.length) return true;
      return selectedDates.includes(dateValue);
    }
    if (mode === "Custom Date") {
      const rangeStart = Array.isArray(start) ? start[0] : start;
      if (!rangeStart || !end) return false;
      return dateValue >= rangeStart && dateValue <= end;
    }
    return true;
  };

  const validateExportDateFilters = () => {
    const {
      expenseDateMode,
      expenseStartDate,
      expenseEndDate,
      paidDateMode,
      paidStartDate,
      paidEndDate,
    } = exportDateFilters;

    if (expenseDateMode === "Single Date" && !expenseStartDate) {
      toast.error("Please select a single expense date");
      return false;
    }
    if (expenseDateMode === "Custom Date") {
      if (!expenseStartDate || !expenseEndDate) {
        toast.error("Please select both expense date range values");
        return false;
      }
      if (expenseStartDate > expenseEndDate) {
        toast.error("Expense date range is invalid");
        return false;
      }
    }

    if (paidDateMode === "Single Date" && !paidStartDate) {
      toast.error("Please select a single paid date");
      return false;
    }
    if (paidDateMode === "Custom Date") {
      if (!paidStartDate || !paidEndDate) {
        toast.error("Please select both paid date range values");
        return false;
      }
      if (paidStartDate > paidEndDate) {
        toast.error("Paid date range is invalid");
        return false;
      }
    }

    return true;
  };

  const getAllTabFilteredRecords = () => {
    return records.filter((r: any) => {
      if (
        filters.expenseType.length > 0 &&
        !filters.expenseType.includes(r.expense_type)
      )
        return false;
      if (
        filters.eventName.length > 0 &&
        !filters.eventName.includes(r.event_title || "N/A")
      )
        return false;
      if (
        filters.createdBy.length > 0 &&
        !filters.createdBy.includes(r.creator_email)
      )
        return false;
      if (filters.email.length > 0 && !filters.email.includes(r.creator_email))
        return false;
      if (
        filters.uniqueId.length > 0 &&
        !filters.uniqueId.includes(r.unique_id || "")
      )
        return false;
      if (
        filters.location.length > 0 &&
        !filters.location.includes(r.location || "")
      )
        return false;
      if (
        filters.bills.length > 0 &&
        !filters.bills.some(
          (bill) =>
            (bill === "Receipt" && Boolean(r.receipt)) ||
            (bill === "Voucher" && Boolean(r.hasVoucher))
        )
      ) {
        return false;
      }
      if (
        filters.paidByBank.length > 0 &&
        !filters.paidByBank.some((bank) =>
          bank === "No Bank Records (Not paid by bank)"
            ? !(r.paid_by_bank || "").trim()
            : (r.paid_by_bank || "").trim() === bank
        )
      ) {
        return false;
      }
      if (
        filters.utr.length > 0 &&
        !filters.utr.some((utr) =>
          utr === "Has"
            ? Boolean(r.utr)
            : utr === "None"
              ? !r.utr
              : (r.utr || "") === utr
        )
      ) {
        return false;
      }
      if (!isDateWithinRange(r.date, filters.dateMode, filters.startDate, filters.endDate))
        return false;
      if (
        !isDateWithinRange(
          r.paid_approval_time,
          filters.paidDateMode,
          filters.paidStartDate,
          filters.paidEndDate
        )
      )
        return false;
      const amt = Number(r.approved_amount) || 0;
      if (filters.minAmount !== "" && amt < Number(filters.minAmount))
        return false;
      if (filters.maxAmount !== "" && amt > Number(filters.maxAmount))
        return false;
      const actualAmount = getActualAmount(r);
      if (
        filters.minActualAmount !== "" &&
        (actualAmount === null || actualAmount < Number(filters.minActualAmount))
      ) {
        return false;
      }
      if (
        filters.maxActualAmount !== "" &&
        (actualAmount === null || actualAmount > Number(filters.maxActualAmount))
      ) {
        return false;
      }
      if (
        filters.tdsDeduction.length > 0 &&
        !filters.tdsDeduction.some((option) =>
          option === "N/A"
            ? !hasTdsDeduction(r)
            : option === getTdsDeductionOptionValue(r)
        )
      ) {
        return false;
      }
      const securityDepositAmount = getSecurityDepositAmount(r);
      if (
        filters.securityDeposit.length > 0 &&
        !filters.securityDeposit.some((option) =>
          option === "N/A"
            ? !hasSecurityDeposit(r)
            : securityDepositAmount === Number(option)
        )
      ) {
        return false;
      }

      return true;
    });
  };

  const getAllRecordsTableExportData = () => {
    const headers = [
      "S.No.",
      "Timestamp",
      "Email",
      "Unique ID",
      "Expense Type",
      "Event Name",
      "Location",
      "Amount",
      "TDS Deduction",
      "Security Deposit",
      "Actual Amount",
      "Bills",
      "Date of expense",
      "Status",
      "UTR",
      "Paid date",
      "Payment Status",
      "Paid by bank",
      "Advance Payment",
    ];

    // Bank exports show the bank's REF No. as S.No.; everything else the PD Row No.
    const exportRefNumbers =
      exportBankType && exportBankType !== "ALL_RECORDS" && exportBankType !== "NO_BANK"
        ? bankRefNumbers(records, exportBankType)
        : null;

    const rows = getExportRecords().map((record: any, index: number) => {
      const tdsPercent = record.tds_deduction_percentage;
      const tdsAmount = getTdsAmount(record);
      const displayTdsAmount = record.tds_round_off_amount != null ? record.tds_round_off_amount : tdsAmount;
      const tdsDisplay = tdsPercent
        ? `${tdsPercent}% (${displayTdsAmount !== null ? formatCurrency(displayTdsAmount) : "—"})`
        : displayTdsAmount !== null
          ? formatCurrency(displayTdsAmount)
          : "N/A";
      const securityDepositAmount = getSecurityDepositAmount(record);
      const securityDepositDisplay =
        securityDepositAmount !== null
          ? formatCurrency(securityDepositAmount)
          : "N/A";

      const actualAmount = getActualAmount(record);
      const billsDisplay = record.receipt
        ? "View Receipt"
        : record.hasVoucher
          ? "View Voucher"
          : "No receipt or voucher";

      const hasAdvancePrefix =
        record.unique_id?.toLowerCase().startsWith("advance_") ||
        record.unique_id?.startsWith("Advance_");
      const isMarkedAsAdvance = record.custom_fields?.marked_as_advance === true;
      const isAdvance = isMarkedAsAdvance || hasAdvancePrefix;
      const advanceDisplay = isAdvance ? "Mark as Advance" : "Regular Payment";

      const sNo = exportRefNumbers
        ? (exportRefNumbers.get(record.id) ?? "N/A")
        : (record.serialNumber ?? "N/A");

      return [
        sNo,
        formatDateTime(record.updated_at || record.created_at),
        record.creator_email || "",
        record.unique_id || "N/A",
        record.expense_type || "",
        record.event_title || "N/A",
        record.location || "N/A",
        `₹${record.approved_amount ?? 0}`,
        tdsDisplay,
        securityDepositDisplay,
        actualAmount !== null ? formatCurrency(actualAmount) : "—",
        billsDisplay,
        record.date ? new Date(record.date).toLocaleDateString("en-IN") : "—",
        record.status || "",
        record.utr || "—",
        record.paid_approval_time
          ? new Date(record.paid_approval_time).toLocaleDateString("en-GB", {
            day: "2-digit",
            month: "short",
            year: "numeric",
          })
          : "—",
        record.payment_status || "",
        record.paid_by_bank || "N/A",
        advanceDisplay,
      ];
    });

    return { headers, rows };
  };

  const getExportRecords = () => {
    const baseRecords = exportBankType === "ALL_RECORDS"
      ? getAllTabFilteredRecords()
      : exportBankType
        ? filteredRecords.filter((r) =>
          exportBankType === "NO_BANK"
            ? !(r.paid_by_bank || "").trim()
            : (r.paid_by_bank || "") === exportBankType
        )
        : filteredRecords;

    return baseRecords.filter((record) => {
      const matchesExpenseDate = isDateWithinRange(
        record.date,
        exportDateFilters.expenseDateMode,
        exportDateFilters.expenseStartDate,
        exportDateFilters.expenseEndDate
      );
      const matchesPaidDate = isDateWithinRange(
        record.paid_approval_time,
        exportDateFilters.paidDateMode,
        exportDateFilters.paidStartDate,
        exportDateFilters.paidEndDate
      );
      const matchesLocation =
        exportLocationFilter === "All Locations" ||
        (record.location || "") === exportLocationFilter;

      return matchesExpenseDate && matchesPaidDate && matchesLocation;
    });
  };

  const expenseDateOptions = useMemo(() => {
    const baseRecords = exportBankType === "ALL_RECORDS"
      ? getAllTabFilteredRecords()
      : exportBankType
        ? filteredRecords.filter((record) =>
          exportBankType === "NO_BANK"
            ? !(record.paid_by_bank || "").trim()
            : (record.paid_by_bank || "") === exportBankType
        )
        : filteredRecords;
    const uniqueDates = new Set<string>();
    baseRecords.forEach((record) => {
      const dateOnly = toDateOnly(record.date);
      if (dateOnly) uniqueDates.add(dateOnly);
    });
    return Array.from(uniqueDates).sort((a, b) => a.localeCompare(b));
  }, [filteredRecords, exportBankType, records, filters]);

  const quickExportLocationOptions = useMemo(() => {
    const locations = new Set<string>();

    filteredRecords.forEach((record) => {
      const location = (record.location || "").trim();
      if (location) locations.add(location);
    });

    return Array.from(locations).sort((a, b) => a.localeCompare(b));
  }, [filteredRecords]);

  const quickExpenseDateOptions = useMemo(() => {
    const uniqueDates = new Set<string>();

    filteredRecords.forEach((record) => {
      if (
        quickExportLocation !== "All Locations" &&
        (record.location || "") !== quickExportLocation
      ) {
        return;
      }

      const dateOnly = toDateOnly(record.date);
      if (dateOnly) uniqueDates.add(dateOnly);
    });

    return Array.from(uniqueDates).sort((a, b) => a.localeCompare(b));
  }, [filteredRecords, quickExportLocation]);

  const weeklyExpenseOptions = useMemo(() => {
    const weeks = new Map<
      string,
      {
        start: Date;
        end: Date;
      }
    >();

    quickExpenseDateOptions.forEach((dateStr) => {
      const d = new Date(dateStr);
      if (Number.isNaN(d.getTime())) return;

      const day = d.getDay(); // 0 (Sun) - 6 (Sat)
      const diffToMonday = (day + 6) % 7;

      const start = new Date(d);
      start.setDate(d.getDate() - diffToMonday);

      const end = new Date(start);
      end.setDate(start.getDate() + 6);

      const key = `${start.toISOString().slice(0, 10)}|${end.toISOString().slice(0, 10)}`;
      if (!weeks.has(key)) {
        weeks.set(key, { start, end });
      }
    });

    const formatter = new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

    return Array.from(weeks.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([value, { start, end }]) => ({
        value,
        label: `${formatter.format(start)} - ${formatter.format(end)}`,
      }));
  }, [quickExpenseDateOptions]);

  const monthlyExpenseOptions = useMemo(() => {
    const months = new Set<string>();

    quickExpenseDateOptions.forEach((dateStr) => {
      if (!dateStr) return;
      const [year, month] = dateStr.split("-");
      if (!year || !month) return;
      months.add(`${year}-${month}`);
    });

    const formatter = new Intl.DateTimeFormat("en-GB", {
      month: "long",
      year: "numeric",
    });

    return Array.from(months)
      .sort((a, b) => a.localeCompare(b))
      .map((value) => {
        const [yearStr, monthStr] = value.split("-");
        const year = Number(yearStr);
        const monthIndex = Number(monthStr) - 1;
        const date = new Date(year, monthIndex, 1);
        return {
          value,
          label: formatter.format(date),
        };
      });
  }, [quickExpenseDateOptions]);

  useEffect(() => {
    setQuickExportDate("");
  }, [quickExportMode, quickExportLocation]);

  const paidDateOptions = useMemo(() => {
    const baseRecords = exportBankType === "ALL_RECORDS"
      ? getAllTabFilteredRecords()
      : exportBankType
        ? filteredRecords.filter((record) =>
          exportBankType === "NO_BANK"
            ? !(record.paid_by_bank || "").trim()
            : (record.paid_by_bank || "") === exportBankType
        )
        : filteredRecords;
    const uniqueDates = new Set<string>();
    baseRecords.forEach((record) => {
      const dateOnly = toDateOnly(record.paid_approval_time);
      if (dateOnly) uniqueDates.add(dateOnly);
    });
    return Array.from(uniqueDates).sort((a, b) => a.localeCompare(b));
  }, [filteredRecords, exportBankType, records, filters]);

  const tdsPaidDateOptions = useMemo(() => {
    const uniqueDates = new Set<string>();
    filteredRecords.forEach((record) => {
      if (!hasTdsDeduction(record)) return;
      const dateOnly = toDateOnly(record.paid_approval_time);
      if (dateOnly) uniqueDates.add(dateOnly);
    });
    return Array.from(uniqueDates).sort((a, b) => a.localeCompare(b));
  }, [filteredRecords]);

  const tdsPaidMonthOptions = useMemo(() => {
    const uniqueMonths = new Set(
      tdsPaidDateOptions.map((date) => date.slice(0, 7))
    );
    return Array.from(uniqueMonths).sort((a, b) => a.localeCompare(b)).map((value) => {
      const [year, month] = value.split("-").map(Number);
      return {
        value,
        label: new Date(year, month - 1, 1).toLocaleString("en-GB", {
          month: "long",
          year: "numeric",
        }),
      };
    });
  }, [tdsPaidDateOptions]);

  // Full mode loader: every paid record, enriched and sorted, exactly as the
  // page used to load on open. Now only runs when filters, exports or edit
  // need it, and only once per visit.
  const fullLoadPromiseRef = useRef<Promise<boolean> | null>(null);
  const ensureFullDataset = (): Promise<boolean> => {
    if (!fullLoadPromiseRef.current) {
      fullLoadPromiseRef.current = loadFullDataset().then((ok) => {
        if (!ok) fullLoadPromiseRef.current = null; // allow a retry
        return ok;
      });
    }
    return fullLoadPromiseRef.current;
  };

  /** Same as ensureFullDataset, with a toast while the user waits. */
  const ensureFullDatasetWithToast = async (): Promise<boolean> => {
    if (fullMode) return true;
    const toastId = toast.loading("Loading all records…");
    const ok = await ensureFullDataset();
    toast.dismiss(toastId);
    return ok;
  };

  const loadFullDataset = async (): Promise<boolean> => {
      try {
        setFullStatus("loading");

        // Get organization ID from slug
        const { data: orgData, error: orgError } = await organizations.getBySlug(
          slug as string
        );

        if (orgError || !orgData) {
          throw new Error("Organization not found");
        }

        const orgId = orgData.id;

        // Paged: a single PostgREST response is capped at 10,000 rows, which
        // silently dropped every record paid after April 2024 once the legacy
        // import landed — including all bank-tagged rows, leaving the
        // NG/FC/KOTAK tabs empty. `id` keeps page boundaries stable, and
        // fetchAllPagedRows retries a page whose request drops, so one bad
        // connection out of ~19 no longer fails the whole load.
        // Pages are requested several at a time rather than one after another.
        const { data, error } = await fetchAllPagedRowsParallel<any>((from, to) =>
          supabase
            .from("expense_new")
            .select("*")
            .eq("payment_status", "paid")
            .eq("org_id", orgId)
            // Show records with missing paid_approval_time first, then the rest ascending
            .order("paid_approval_time", { ascending: true, nullsFirst: true })
            // Stable tie-breakers to prevent random ordering when timestamps match
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .range(from, to)
        );

        if (error) throw error;

        const rows = data;

        // Fetch vouchers for these records (if any)
        try {
          const expenseIds = rows.map((r: any) => r.id).filter(Boolean);
          if (expenseIds.length > 0) {
            // All of the org's vouchers (~2k rows, 2-3 requests). Looking them
            // up by ~19k expense ids would mean 100+ requests, and a single
            // `.in()` that long exceeds the gateway's URL limit and fails.
            const voucherMap = await fetchOrgVoucherMap(orgId);

            // attach voucher info to rows
            rows.forEach((r: any) => {
              const voucher = voucherMap[r.id];
              if (voucher) {
                r.hasVoucher = true;
                r.voucherId = voucher.id;
              }
            });
          }
        } catch (vErr) {
          // non-critical: continue without voucher data
          console.error("Error fetching vouchers for records:", vErr);
        }

        // Bulk fetch event titles
        const eventIds = [
          ...new Set(
            rows
              .map((r: any) => r.event_id)
              .filter((id: any) => typeof id === "string" && id.length > 0)
          ),
        ];

        let eventTitleMap: Record<string, string> = {};
        let eventsDataList: { id: string; title: string }[] = [];
        if (eventIds.length > 0) {
          const { data: eventsData, error: evErr } = await supabase
            .from("expense_events")
            .select("id,title")
            .in("id", eventIds);
          if (!evErr && eventsData) {
            eventsDataList = eventsData;
            eventsData.forEach((ev: { id: string; title: string }) => {
              eventTitleMap[ev.id] = ev.title;
            });
          }
        }

        // Shared with fast mode so both show the same row at the same position.
        const sortByPaidApprovalTime = (list: any[]) =>
          [...list].sort(comparePaymentRecords);

        const withTitles = rows.map((r: any) => ({
          ...r,
          event_title: r.event_id ? eventTitleMap[r.event_id] || "N/A" : "N/A",
        }));

        // Fetch bank details to enrich records with user's unique_id (if available)
        try {
          const { data: bankData, error: bankError } = await supabase
            .from("bank_details")
            .select("*");
          if (bankError) throw bankError;

          const bankDetailsByUniqueId = new Map<string, any>();
          const bankDetailsByEmail = new Map<string, any>();

          bankData?.forEach((bankDetail: any) => {
            const uniqueId = String(bankDetail.unique_id || "").trim();
            const advanceUniqueId = String(bankDetail.advance_unique_id || "").trim();
            const directPaymentUniqueId = String(bankDetail.direct_payment_unique_id || "").trim();
            // const email = String(bankDetail.email || "").trim().toLowerCase();

            if (uniqueId) {
              bankDetailsByUniqueId.set(uniqueId, bankDetail);
            }
            if (advanceUniqueId) {
              bankDetailsByUniqueId.set(advanceUniqueId, bankDetail);
            }
            if (directPaymentUniqueId) {
              bankDetailsByUniqueId.set(directPaymentUniqueId, bankDetail);
            }

            // if (email) {
            //   bankDetailsByEmail.set(email, bankDetail);
            // }
          });

          const enriched = withTitles.map((r: any) => {
            const uniqueId = String(r.unique_id || "").trim();
            // const email = String(r.creator_email || "").trim().toLowerCase();
            // Match bank details strictly by unique_id only (preferred by user)
            const matched = bankDetailsByUniqueId.get(uniqueId) || null;

            const matchedAccountHolder = matched?.account_holder || null;
            return {
              ...r,
              bank_details: matched
                ? {
                    vendor_id: matched.vendor_id,
                    account_holder: matchedAccountHolder,
                    pan: matched.pan,
                    email: matched.email,
                    nonfc_fcra: matched.nonfc_fcra,
                  }
                : null,
              unique_id: r.unique_id || matched?.unique_id || "N/A",
              account_holder:
                matchedAccountHolder ||
                null,
              beneficiary_name:
                matchedAccountHolder ||
                "N/A",
            };
          });

          const sorted = sortByPaidApprovalTime(enriched);
          const sortedWithSerial = withSerialNumbers(sorted).filter(
            (r: any) => !isAdvanceTypeMarked(r)
          );

          setRecords(sortedWithSerial);
          setFilteredRecords(sortedWithSerial);
          setEventTitleLookup(eventTitleMap);
          setEventOptions(eventsDataList);
          setFullStatus("ready");
          return true;
        } catch (bankErr) {
          // If bank details fetch fails, fall back to existing titles and default Unique ID
          const fallback = sortByPaidApprovalTime(
            withTitles.map((r: any) => ({
              ...r,
              unique_id: r.unique_id || "N/A",
            }))
          );
          const fallbackWithSerial = withSerialNumbers(fallback).filter(
            (r: any) => !isAdvanceTypeMarked(r)
          );
          setRecords(fallbackWithSerial);
          setFilteredRecords(fallbackWithSerial);
          setEventTitleLookup(eventTitleMap);
          setEventOptions(eventsDataList);
          setFullStatus("ready");
          return true;
        }
      } catch (err: any) {
        toast.error("Failed to load records", { description: err.message });
        setFullStatus("error");
        return false;
      }
  };

  // Filters need the full list: load it as soon as the panel opens or a
  // (restored) filter is active.
  useEffect(() => {
    if (filterOpen || filtersActive) ensureFullDataset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filterOpen, filtersActive]);

  // ---- Fast mode: fetch just the current page from the database ----
  const [orgId, setOrgId] = useState<string | null>(null);
  useEffect(() => {
    organizations.getBySlug(slug as string).then(({ data, error }) => {
      if (error || !data) {
        toast.error("Failed to load records", { description: "Organization not found" });
        setPageLoading(false);
        return;
      }
      setOrgId(data.id);
    });
  }, [slug]);

  const bankIndexPromiseRef = useRef<Promise<BankDetailsIndex | null> | null>(null);
  const pageRequestSeq = useRef(0);
  useEffect(() => {
    if (fullMode || filtersActive || !orgId) return;
    const seq = ++pageRequestSeq.current;
    setPageLoading(true);

    (async () => {
      if (!bankIndexPromiseRef.current) {
        bankIndexPromiseRef.current = fetchBankDetailsIndex();
      }
      const bank = activeTab === "all" ? null : BANK_STRING_MAP[activeTab];
      const { rows, total, error } = await fetchPaymentRecordsPage({
        orgId,
        bank,
        page: currentPage,
        pageSize: RECORDS_PER_PAGE,
      });
      if (seq !== pageRequestSeq.current) return;
      if (error) {
        toast.error("Failed to load records", { description: error.message });
        setPageRows([]);
        setPageTotal(0);
        setPageLoading(false);
        return;
      }

      const bankIndex = await bankIndexPromiseRef.current;
      const enriched = await enrichPaymentRecordsPage(rows, bankIndex);
      if (seq !== pageRequestSeq.current) return;

      // S.No. is the persisted PD Row No. (same as full mode).
      setPageRows(
        enriched.map((r: any) => ({
          ...r,
          serialNumber: hasPersistedSequenceNumbers(r) ? r.pd_row_no ?? null : null,
        }))
      );
      setPageTotal(total);
      setPageLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, activeTab, currentPage, pageReloadKey, fullMode, filtersActive, RECORDS_PER_PAGE]);

  /** After a row leaves the list in fast mode, re-read the page and total. */
  const reloadPageIfFastMode = () => {
    if (!fullMode) setPageReloadKey((k) => k + 1);
  };

  // Derive options from fetched records
  const expenseTypes = Array.from(
    new Set(records.map((r: any) => r.expense_type).filter(Boolean))
  );
  const eventNames = Array.from(
    new Set(records.map((r: any) => r.event_title).filter(Boolean))
  );
  const creators = Array.from(
    new Set(records.map((r: any) => r.creator_email).filter(Boolean))
  );
  const locations = Array.from(
    new Set(records.map((r: any) => r.location).filter(Boolean))
  );
  const uniqueIds = Array.from(
    new Set(records.map((r: any) => r.unique_id).filter(Boolean))
  );
  const activeTabRecords = useMemo(() => {
    return records.filter((r: any) => {
      if (activeTab === "all") return true;
      const expected = BANK_STRING_MAP[activeTab as "ngidfc" | "fcidfc" | "kotak"];
      return (r.paid_by_bank || "") === expected;
    });
  }, [records, activeTab]);

  const activeTabRecordIndices = useMemo(() => {
    if (activeTab === "all") return new Map<string, number | null>();
    return bankRefNumbers(records, BANK_STRING_MAP[activeTab]);
  }, [records, activeTab]);
  // "—" rather than a positional fallback: a missing number is legacy data or a
  // failed assignment, and an invented one would end up in a bank narration.
  const displaySerialNumber = (record: any): number | string =>
    activeTab === "all"
      ? (record.serialNumber ?? "—")
      : fullMode
        ? (activeTabRecordIndices.get(record.id) ?? "—")
        // Fast mode has no full list to count positions in; the persisted
        // REF No. is what bankRefNumbers() returns for these rows anyway.
        : ((hasPersistedSequenceNumbers(record) ? record.bank_ref_no : null) ?? "—");
  const dateOfExpenseOptions = useMemo(() => {
    const uniqueDates = new Set<string>();
    activeTabRecords.forEach((r: any) => {
      const dateOnly = toDateOnly(r.date);
      if (dateOnly) uniqueDates.add(dateOnly);
    });
    return Array.from(uniqueDates).sort((a, b) => a.localeCompare(b));
  }, [activeTabRecords]);
  const paidDateFilterOptions = useMemo(() => {
    const uniqueDates = new Set<string>();
    activeTabRecords.forEach((r: any) => {
      const dateOnly = toDateOnly(r.paid_approval_time);
      if (dateOnly) uniqueDates.add(dateOnly);
    });
    return Array.from(uniqueDates).sort((a, b) => a.localeCompare(b));
  }, [activeTabRecords]);
  const selectedExpenseDates = Array.isArray(filters.startDate)
    ? filters.startDate
    : filters.startDate
      ? [filters.startDate]
      : [];
  const availableExpenseDateOptions = [
    ...new Set([...dateOfExpenseOptions, ...selectedExpenseDates]),
  ];
  const selectedPaidDates = Array.isArray(filters.paidStartDate)
    ? filters.paidStartDate
    : filters.paidStartDate
      ? [filters.paidStartDate]
      : [];
  const availablePaidDateOptions = [
    ...new Set([...paidDateFilterOptions, ...selectedPaidDates]),
  ];
  const tdsDeductionOptions = useMemo(
    () =>
      Array.from(
        new Set(
          activeTabRecords.map((record: any) =>
            getTdsDeductionOptionValue(record)
          )
        )
      ).sort((a, b) => {
        if (a === "N/A") return 1;
        if (b === "N/A") return -1;
        const [aPercentage, aAmount] = a.split("|");
        const [bPercentage, bAmount] = b.split("|");
        const percentageDiff = Number(aPercentage) - Number(bPercentage);
        if (percentageDiff !== 0) return percentageDiff;
        return Number(aAmount) - Number(bAmount);
      }),
    [activeTabRecords]
  );
  const securityDepositOptions = useMemo(
    () =>
      Array.from(
        new Set(
          activeTabRecords.map((record: any) =>
            hasSecurityDeposit(record)
              ? String(getSecurityDepositAmount(record))
              : "N/A"
          )
        )
      ).sort((a, b) => {
        if (a === "N/A") return 1;
        if (b === "N/A") return -1;
        return Number(a) - Number(b);
      }),
    [activeTabRecords]
  );
  const paidByBankOptions = Array.from(
    new Set(records.map((r: any) => r.paid_by_bank).filter(Boolean))
  );
  const utrValues = Array.from(
    new Set(
      (filters.uniqueId.length > 0
        ? records.filter((r: any) =>
            filters.uniqueId.includes(r.unique_id || "")
          )
        : records
      )
        .map((r: any) => (r.utr || "").toString().trim())
        .filter((v: string) => v !== "")
    )
  );

  const applyFilters = () => {
    const fr = records.filter((r: any) => {
      // Bank tab filtering via expense_new.paid_by_bank
      if (activeTab !== "all") {
        const expected = BANK_STRING_MAP[activeTab];
        if ((r.paid_by_bank || "") !== expected) return false;
      }
      if (
        filters.expenseType.length > 0 &&
        !filters.expenseType.includes(r.expense_type)
      )
        return false;
      if (
        filters.eventName.length > 0 &&
        !filters.eventName.includes(r.event_title || "N/A")
      )
        return false;
      if (
        filters.createdBy.length > 0 &&
        !filters.createdBy.includes(r.creator_email)
      )
        return false;
      if (filters.email.length > 0 && !filters.email.includes(r.creator_email))
        return false;
      if (
        filters.uniqueId.length > 0 &&
        !filters.uniqueId.includes(r.unique_id || "")
      )
        return false;
      if (
        filters.location.length > 0 &&
        !filters.location.includes(r.location || "")
      )
        return false;
      if (
        filters.bills.length > 0 &&
        !filters.bills.some(
          (bill) =>
            (bill === "Receipt" && Boolean(r.receipt)) ||
            (bill === "Voucher" && Boolean(r.hasVoucher))
        )
      ) {
        return false;
      }
      if (
        filters.paidByBank.length > 0 &&
        !filters.paidByBank.some((bank) =>
          bank === "No Bank Records (Not paid by bank)"
            ? !(r.paid_by_bank || "").trim()
            : (r.paid_by_bank || "").trim() === bank
        )
      ) {
        return false;
      }
      if (
        filters.utr.length > 0 &&
        !filters.utr.some((utr) =>
          utr === "Has"
            ? Boolean(r.utr)
            : utr === "None"
              ? !r.utr
              : (r.utr || "") === utr
        )
      ) {
        return false;
      }
      if (!isDateWithinRange(r.date, filters.dateMode, filters.startDate, filters.endDate))
        return false;
      if (
        !isDateWithinRange(
          r.paid_approval_time,
          filters.paidDateMode,
          filters.paidStartDate,
          filters.paidEndDate
        )
      )
        return false;
      const amt = getBaseAmount(r);
      if (filters.minAmount !== "" && amt < Number(filters.minAmount))
        return false;
      if (filters.maxAmount !== "" && amt > Number(filters.maxAmount))
        return false;
      const actualAmount = getActualAmount(r);
      if (
        filters.minActualAmount !== "" &&
        (actualAmount === null || actualAmount < Number(filters.minActualAmount))
      ) {
        return false;
      }
      if (
        filters.maxActualAmount !== "" &&
        (actualAmount === null || actualAmount > Number(filters.maxActualAmount))
      ) {
        return false;
      }
      if (
        filters.tdsDeduction.length > 0 &&
        !filters.tdsDeduction.some((option) =>
          option === "N/A"
            ? !hasTdsDeduction(r)
            : option === getTdsDeductionOptionValue(r)
        )
      ) {
        return false;
      }
      const securityDepositAmount = getSecurityDepositAmount(r);
      if (
        filters.securityDeposit.length > 0 &&
        !filters.securityDeposit.some((option) =>
          option === "N/A"
            ? !hasSecurityDeposit(r)
            : securityDepositAmount === Number(option)
        )
      ) {
        return false;
      }

      return true;
    });

    setFilteredRecords(fr);
  };

  // Auto-apply filters when filter values change or when records update
  useEffect(() => {
    // only apply when records are loaded
    if (fullMode) applyFilters();
  }, [filters, records, activeTab, fullMode]);

  // (Page reset happens on filter / tab change above — not on every data
  // update, which used to jump back to page 1 after e.g. a UTR edit.)

  const clearFilters = () => {
    setFilters((prev) => ({
      ...prev,
      expenseType: [],
      eventName: [],
      createdBy: [],
      email: [],
      uniqueId: [],
      location: [],
      bills: [],
      utr: [],
      dateMode: "All Dates",
      startDate: [],
      endDate: "",
      paidDateMode: "All Dates",
      paidStartDate: [],
      paidEndDate: "",
      minAmount: "",
      maxAmount: "",
      minActualAmount: "",
      maxActualAmount: "",
      tdsDeduction: [],
      securityDeposit: [],
      paidByBank: [],
    }));
    setSearchQuery({
      expenseType: "",
      eventName: "",
      createdBy: "",
      email: "",
      uniqueId: "",
      location: "",
      bills: "",
      utr: "",
      startDate: "",
      paidStartDate: "",
      tdsDeduction: "",
      securityDeposit: "",
      paidByBank: "",
    });
    setFilteredRecords(records);
  };

  const sendBackToPaymentProcessing = async () => {
    const id = sendBackModal.id;
    if (!id) return;
    try {
      setSendBackLoading(true);

      const { error } = await supabase
        .from("expense_new")
        .update({ payment_status: "pending" })
        .eq("id", id);

      if (error) throw error;

      setRecords((prev) => prev.filter((r) => r.id !== id));
      setFilteredRecords((prev) => prev.filter((r: any) => r.id !== id));
      reloadPageIfFastMode();
      toast.success("Sent back to Payment Processing");
      setSendBackModal({ open: false, id: null });
    } catch (err: any) {
      toast.error("Failed to send back", { description: err.message });
    } finally {
      setSendBackLoading(false);
    }
  };

  const markAsAdvancePayment = async () => {
    const id = markAdvanceModal.id;
    if (!id) return;
    try {
      setMarkAdvanceLoading(true);

      // Get the current record
      const record = [...pageRows, ...records].find((r) => r.id === id);
      if (!record) {
        toast.error("Record not found");
        return;
      }

      // Keep the original unique_id - DO NOT change it
      // Only add a flag in custom_fields to mark this as advance payment
      // Store the original serial number so it can be displayed on the Advance Payment Records page
      const currentCustomFields = record.custom_fields || {};
      const originalSerialNumber = record.serialNumber || null;
      const updatedCustomFields = {
        ...currentCustomFields,
        marked_as_advance: true,
        marked_as_advance_at: new Date().toISOString(),
        original_serial_number: originalSerialNumber, // Store the original S.No. from records tab
      };

      const { error } = await supabase
        .from("expense_new")
        .update({
          custom_fields: updatedCustomFields,
        })
        .eq("id", id);

      if (error) throw error;

      const updated = { ...record, custom_fields: updatedCustomFields };
      if (isAdvanceTypeMarked(updated)) {
        // Expense type is "Advance": it moves to Advance Payment, so drop it here.
        setRecords((prev) => prev.filter((r: any) => r.id !== id));
        setFilteredRecords((prev) => prev.filter((r: any) => r.id !== id));
        reloadPageIfFastMode();
      } else {
        // Other types stay in Records, just flagged as advance.
        const updateList = (list: any[]) =>
          list.map((r: any) =>
            r.id === id ? { ...r, custom_fields: updatedCustomFields } : r
          );
        setRecords((prev) => updateList(prev));
        setFilteredRecords((prev) => updateList(prev));
      }
      toast.success("Marked as Advance Payment");
      setMarkAdvanceModal({ open: false, id: null });

      // If this expense was created against an existing advance, adjust it
      // there and email the creator. Failures don't undo the marking.
      try {
        const res = await fetch("/api/expenses/advance-adjustment", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expenseId: id }),
        });
        const result = await res.json().catch(() => ({}));
        if (!res.ok) {
          toast.error("Advance adjustment failed", { description: result?.error });
        } else if (result?.adjusted) {
          if (result.sent) toast.success("Advance updated and creator notified by email");
          else toast.warning("Advance updated, but email was not sent", { description: result?.emailError });
        } else if (result?.reason && result.reason !== "already_adjusted") {
          const reasons: Record<string, string> = {
            expense_is_advance: 'Expense type is "Advance", so it is a new advance (no adjustment email).',
            no_advance_id: "This expense has no Advance Unique ID.",
            not_against_advance: "This expense is not created against an Advance ID.",
            no_existing_advance:
              'No existing "Advance"-type expense marked as advance was found with this Advance Unique ID.',
          };
          // toast.info("No advance adjustment / email", {
          //   description: reasons[result.reason] || result.reason,
          // });
        }
      } catch (adjErr: any) {
        toast.error("Advance adjustment failed", { description: adjErr?.message });
      }
    } catch (err: any) {
      toast.error("Failed to mark as advance payment", {
        description: err.message,
      });
    } finally {
      setMarkAdvanceLoading(false);
    }
  };

  const confirmBankChange = async () => {
    const { recordId, newVal, oldVal, sNo } = confirmBankModal;
    if (!recordId) return;

    setConfirmBankLoading(true);
    try {
      // Update locally immediately
      const updateList = (list: any[]) =>
        list.map((r: any) =>
          r.id === recordId ? { ...r, paid_by_bank: newVal } : r
        );
      setRecords((prev) => updateList(prev));
      setFilteredRecords((prev) => updateList(prev));

      // Save to DB and read the row back: the database issues a new REF No.
      // when a paid row's bank changes (migration 20260908000000).
      const { data: savedRows, error } = await supabase
        .from("expense_new")
        .update({ paid_by_bank: newVal || null })
        .eq("id", recordId)
        .select("*");

      if (error) {
        toast.error(`S.No. ${sNo}: Failed to update Paid by bank`);
        // Revert on error
        const revertList = (list: any[]) =>
          list.map((r: any) =>
            r.id === recordId ? { ...r, paid_by_bank: oldVal } : r
          );
        setRecords((prev) => revertList(prev));
        setFilteredRecords((prev) => revertList(prev));
      } else {
        const saved = savedRows?.[0];
        if (saved && hasPersistedSequenceNumbers(saved)) {
          const refFields = { bank_ref_no: saved.bank_ref_no, bank_ref_bank: saved.bank_ref_bank };
          const applyRef = (list: any[]) =>
            list.map((r: any) => (r.id === recordId ? { ...r, ...refFields } : r));
          setRecords((prev) => applyRef(prev));
          setFilteredRecords((prev) => applyRef(prev));
        }
        // The row may have left the current bank tab.
        reloadPageIfFastMode();
        const newRefNo = saved && newVal ? saved.bank_ref_no : null;
        toast.success(
          `S.No. ${sNo}: Bank updated from ${oldVal || "N/A"} to ${newVal || "N/A"}${newRefNo ? ` (REF No. ${newRefNo})` : ""}`,
          {
            style: {
              border: "1px solid #22c55e",
              background: "#f1fcf4",
            },
            icon: <CheckCircle className="w-5 h-5 text-green-500" />,
          }
        );
      }
    } catch (err: any) {
      toast.error(`Error updating bank: ${err.message}`);
    } finally {
      setConfirmBankLoading(false);
      setConfirmBankModal({ open: false, recordId: null, newVal: "", oldVal: "", sNo: "" });
    }
  };

  const exportToCSV = () => {
    const formatExportDateForName = (dateValue?: string) => {
      if (!dateValue) return "";
      const [year, month, day] = dateValue.split("-");
      if (!year || !month || !day) return dateValue;
      return `${day}-${month}-${year}`;
    };

    const getExportFileBaseName = () => {
      const bankLabel = exportBankType
        ? exportBankType === "NGIDFC Current"
          ? "NG Records"
          : exportBankType === "FCIDFC Current"
            ? "FC Records"
            : exportBankType === "ALL_RECORDS"
              ? "All Records"
              : exportBankType === "NO_BANK"
                ? "No Bank Records"
                : "KOTAK Records"
        : "All Records";

      const segments: string[] = [bankLabel];

      if (exportRangeLabel) {
        segments.push(exportRangeLabel);
      }

      if (exportLocationFilter !== "All Locations") {
        segments.push(`Project_of_expense_${exportLocationFilter}`);
      }

      if (exportDateFilters.expenseDateMode !== "All Dates") {
        const dateLabel = "Date-of-Expense";
        const monthlyLabel =
          exportRangeLabel === "Monthly" &&
            exportDateFilters.expenseDateMode === "Custom Date"
            ? getMonthYearLabelForDateRange(
              exportDateFilters.expenseStartDate,
              exportDateFilters.expenseEndDate
            )
            : null;
        const formattedRange = `${formatExportDateForName(
          exportDateFilters.expenseStartDate
        )}_to_${formatExportDateForName(exportDateFilters.expenseEndDate)}`;
        const dateValue =
          monthlyLabel
            ? monthlyLabel
            :
            (exportDateFilters.expenseDateMode === "Single Date"
              ? formatExportDateForName(exportDateFilters.expenseStartDate)
              : formattedRange);
        segments.push(`${dateLabel}_${dateValue}`);
      }

      if (exportDateFilters.paidDateMode !== "All Dates") {
        const dateLabel = "Paid-Date";
        const dateValue =
          exportDateFilters.paidDateMode === "Single Date"
            ? formatExportDateForName(exportDateFilters.paidStartDate)
            : `${formatExportDateForName(
              exportDateFilters.paidStartDate
            )}_to_${formatExportDateForName(exportDateFilters.paidEndDate)}`;
        segments.push(`${dateLabel}_${dateValue}`);
      }

      if (segments.length === 1) {
        segments.push("All-Dates");
      }

      return segments.join("_");
    };

    if (exportBankType === "ALL_RECORDS") {
      const { headers, rows } = getAllRecordsTableExportData();
      const csvRows: string[] = [];
      csvRows.push(headers.map((h) => `"${h}"`).join(","));
      csvRows.push(
        ...rows.map((row: Array<string | number>) =>
          row
            .map((cell: string | number) =>
              `"${String(cell).replace(/"/g, '""')}"`
            )
            .join(",")
        )
      );
      const csvContent = csvRows.join("\n");

      const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.setAttribute("href", url);
      link.setAttribute("download", `${getExportFileBaseName()}.csv`);
      link.click();
      URL.revokeObjectURL(url);
      return;
    }

    const isKotakExport = exportBankType === "KOTAK";
    const bankRefNoMap = exportBankType && exportBankType !== "NO_BANK"
      ? bankRefNumbers(records, exportBankType)
      : null;
    const headers = isKotakExport
      ? [
        "Voucher Date",
        "Voucher Type Name",
        "Voucher Number",
        "Ledger Name",
        "Ledger Amount",
        "Ledger Amount Dr/Cr",
        "Voucher Narration",
        "Category Name",
        "Cost Allocation for - Cost Center",
        "Cost Allocation for - Amount",
      ]
      : [
        "Voucher Date",
        "Voucher Type Name",
        "Voucher Number",
        "Ledger Name",
        "Ledger Amount",
        "Ledger Amount Dr/Cr",
        "Voucher Narration",
        "Category Name",
        "Cost Allocation for - Cost Center",
        "Cost Allocation for - Amount",
      ];

    const exportRecords = getExportRecords();

    const formatAmountValue = (value: number | null | undefined) => {
      if (value === null || value === undefined || isNaN(Number(value))) return "";
      return Number(value).toFixed(2);
    };

    const rows = exportRecords.flatMap((record, index) => {
      const baseAmount = getBaseAmount(record);
      const tdsAmount = getTdsAmount(record);
      const securityDepositAmount = getSecurityDepositAmount(record);
      const actualAmount = getActualAmount(record);
      const beneficiaryName =
        record.beneficiary_name ||
        record.creator_name ||
        record.creator?.full_name ||
        record.creator_email ||
        "N/A";
      const expenseCreditPerson =
        record.expense_credit_person ||
        getCustomFieldValue(record.custom_fields, "expense_credit_person") ||
        "N/A";
      const tdsPercent = record.tds_deduction_percentage;
      const tdsLine =
        tdsAmount !== null || tdsPercent
          ? `TDS${tdsPercent ? ` ${tdsPercent}%` : ""}`
          : "";

      if (isKotakExport) {
        const voucherDate = formatKotakVoucherDate(record.paid_approval_time);
        const serialNumber = record.serialNumber ?? "N/A";
        const refNo = bankRefNoMap?.get(record.id) ?? "N/A";
        const purposeOfExpense =
          getCustomFieldValue(record.custom_fields, "purpose_of_expense") ||
          "N/A";
        const narration = `Being paid to ${expenseCreditPerson} for ${purposeOfExpense} PD Row no. - ${serialNumber} & REF NO. - ${refNo}`;
        const ledgerAmount = formatAmountValue(record.amount);

        return [
          [
            voucherDate,
            "Expense Kotak",
            "",
            record.expense_type || "—",
            ledgerAmount,
            "Dr",
            narration,
            "Project",
            record.location || "N/A",
            ledgerAmount,
          ],
          [
            "",
            "",
            "",
            expenseCreditPerson,
            ledgerAmount,
            "Cr",
            "",
            "",
            "",
            "",
          ],
        ];
      }

      const voucherDate = record.paid_approval_time
        ? formatKotakVoucherDate(record.paid_approval_time)
        : "—";
      const serialNumber = record.serialNumber ?? "N/A";
      const refNo =
        exportBankType === "NO_BANK"
          ? "N/A"
          : bankRefNoMap?.get(record.id) ?? "N/A";
      const purposeOfExpense =
          getCustomFieldValue(record.custom_fields, "purpose_of_expense") ||
          "N/A";
      const narration = `Being paid to ${beneficiaryName} for ${purposeOfExpense} PD Row no. - ${serialNumber} & REF NO. - ${refNo}`;

      const voucherTypeName = exportBankType === "NGIDFC Current"
        ? "Expense IDFC"
        : exportBankType === "FCIDFC Current"
          ? "Expense IDFC FC"
          : "Expense";

      const expenseAmount = formatAmountValue(record.amount);

      const rowsForRecord: any[] = [
        [
          voucherDate,
          voucherTypeName,
          "",
          record.expense_type || "—",
          expenseAmount,
          "Dr",
          narration,
          "Project",
          record.location || "N/A",
          expenseAmount,
        ],
        [
          "",
          "",
          "",
          beneficiaryName,
          formatAmountValue(actualAmount ?? baseAmount),
          "Cr",
          "",
          "",
          "",
          "",
        ],
      ];

      if (tdsLine && tdsAmount !== null) {
        rowsForRecord.push([
          "",
          "",
          "",
          tdsLine,
          formatAmountValue(record.tds_round_off_amount ?? tdsAmount),
          "Cr",
          "",
          "",
          "",
          "",
        ]);
      }

      if (securityDepositAmount !== null) {
        rowsForRecord.push([
          "",
          "",
          "",
          "Security Deposit",
          formatAmountValue(securityDepositAmount),
          "Cr",
          "",
          "",
          "",
          "",
        ]);
      }

      return rowsForRecord;
    });

    const csvRows: string[] = [];
    csvRows.push(headers.map((h) => `"${h}"`).join(","));
    csvRows.push(
      ...rows.map((row: Array<string | number>) =>
        row
          .map((cell: string | number) =>
            `"${String(cell).replace(/"/g, '""')}"`
          )
          .join(",")
      )
    );
    const csvContent = csvRows.join("\n");

    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", `${getExportFileBaseName()}.csv`);
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportToXLSX = () => {
    const formatExportDateForName = (dateValue?: string) => {
      if (!dateValue) return "";
      const [year, month, day] = dateValue.split("-");
      if (!year || !month || !day) return dateValue;
      return `${day}-${month}-${year}`;
    };

    const getExportFileBaseName = () => {
      const bankLabel = exportBankType
        ? exportBankType === "NGIDFC Current"
          ? "NG Records"
          : exportBankType === "FCIDFC Current"
            ? "FC Records"
            : exportBankType === "ALL_RECORDS"
              ? "All Records"
              : exportBankType === "NO_BANK"
                ? "No Bank Records"
                : "KOTAK Records"
        : "All Records";

      const segments: string[] = [bankLabel];

      if (exportRangeLabel) {
        segments.push(exportRangeLabel);
      }

      if (exportLocationFilter !== "All Locations") {
        segments.push(`Project_of_expense_${exportLocationFilter}`);
      }

      if (exportDateFilters.expenseDateMode !== "All Dates") {
        const dateLabel = "Date-of-Expense";
        const monthlyLabel =
          exportRangeLabel === "Monthly" &&
            exportDateFilters.expenseDateMode === "Custom Date"
            ? getMonthYearLabelForDateRange(
              exportDateFilters.expenseStartDate,
              exportDateFilters.expenseEndDate
            )
            : null;
        const formattedRange = `${formatExportDateForName(
          exportDateFilters.expenseStartDate
        )}_to_${formatExportDateForName(exportDateFilters.expenseEndDate)}`;
        const dateValue =
          monthlyLabel
            ? monthlyLabel
            :
            (exportDateFilters.expenseDateMode === "Single Date"
              ? formatExportDateForName(exportDateFilters.expenseStartDate)
              : formattedRange);
        segments.push(`${dateLabel}_${dateValue}`);
      }

      if (exportDateFilters.paidDateMode !== "All Dates") {
        const dateLabel = "Paid-Date";
        const dateValue =
          exportDateFilters.paidDateMode === "Single Date"
            ? formatExportDateForName(exportDateFilters.paidStartDate)
            : `${formatExportDateForName(
              exportDateFilters.paidStartDate
            )}_to_${formatExportDateForName(exportDateFilters.paidEndDate)}`;
        segments.push(`${dateLabel}_${dateValue}`);
      }

      if (segments.length === 1) {
        segments.push("All-Dates");
      }

      return segments.join("_");
    };

    if (exportBankType === "ALL_RECORDS") {
      const { headers, rows } = getAllRecordsTableExportData();
      const data = [headers, ...rows];
      const ws = XLSX.utils.aoa_to_sheet(data);

      const minWidth = 12;
      const maxWidth = 80;
      const padding = 2;

      ws["!cols"] = headers.map((_, colIndex) => {
        const maxLen = data.reduce((acc, row) => {
          const cellValue = row?.[colIndex];
          const cellText = cellValue === null || cellValue === undefined ? "" : String(cellValue);
          return Math.max(acc, cellText.length);
        }, 0);

        const width = Math.min(Math.max(maxLen + padding, minWidth), maxWidth);
        return { wch: width };
      });

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, "All Records");

      const wbout = XLSX.write(wb, { bookType: "xlsx", type: "array" });
      const blob = new Blob([wbout], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${getExportFileBaseName()}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
      return;
    }

    const isKotakExport = exportBankType === "KOTAK";
    const bankRefNoMap = exportBankType && exportBankType !== "NO_BANK"
      ? bankRefNumbers(records, exportBankType)
      : null;
    const headers = isKotakExport
      ? [
        "Voucher Date",
        "Voucher Type Name",
        "Voucher Number",
        "Ledger Name",
        "Ledger Amount",
        "Ledger Amount Dr/Cr",
        "Voucher Narration",
        "Category Name",
        "Cost Allocation for - Cost Center",
        "Cost Allocation for - Amount",
      ]
      : [
        "Voucher Date",
        "Voucher Type Name",
        "Voucher Number",
        "Ledger Name",
        "Ledger Amount",
        "Ledger Amount Dr/Cr",
        "Voucher Narration",
        "Category Name",
        "Cost Allocation for - Cost Center",
        "Cost Allocation for - Amount",
      ];

    const exportRecords = getExportRecords();

    const formatAmountValue = (value: number | null | undefined) => {
      if (value === null || value === undefined || isNaN(Number(value))) return "";
      return Number(value).toFixed(2);
    };

    const rows = exportRecords.flatMap((record, index) => {
      const baseAmount = getBaseAmount(record);
      const tdsAmount = getTdsAmount(record);
      const securityDepositAmount = getSecurityDepositAmount(record);
      const actualAmount = getActualAmount(record);
      const beneficiaryName =
        record.beneficiary_name ||
        record.creator_name ||
        record.creator?.full_name ||
        record.creator_email ||
        "N/A";
      const expenseCreditPerson =
        record.expense_credit_person ||
        getCustomFieldValue(record.custom_fields, "expense_credit_person") ||
        "N/A";
      const tdsPercent = record.tds_deduction_percentage;
      const tdsLine =
        tdsAmount !== null || tdsPercent
          ? `TDS${tdsPercent ? ` ${tdsPercent}%` : ""}`
          : "";

      if (isKotakExport) {
        const voucherDate = formatKotakVoucherDate(record.paid_approval_time);
        const serialNumber = record.serialNumber ?? "N/A";
        const refNo = bankRefNoMap?.get(record.id) ?? "N/A";
           const purposeOfExpense =
          getCustomFieldValue(record.custom_fields, "purpose_of_expense") ||
          "N/A";
        const narration = `Being paid to ${expenseCreditPerson} for ${purposeOfExpense} PD Row no. - ${serialNumber} & REF NO. - ${refNo}`;
        const ledgerAmount = formatAmountValue(record.amount);

        return [
          [
            voucherDate,
            "Expense Kotak",
            "",
            record.expense_type || "—",
            ledgerAmount,
            "Dr",
            narration,
            "Project",
            record.location || "N/A",
            ledgerAmount,
          ],
          [
            "",
            "",
            "",
            expenseCreditPerson,
            ledgerAmount,
            "Cr",
            "",
            "",
            "",
            "",
          ],
        ];
      }

      const voucherDate = record.paid_approval_time
        ? formatKotakVoucherDate(record.paid_approval_time)
        : "—";
      const serialNumber = record.serialNumber ?? "N/A";
      const refNo =
        exportBankType === "NO_BANK"
          ? "N/A"
          : bankRefNoMap?.get(record.id) ?? "N/A";
      const purposeOfExpense =
        getCustomFieldValue(record.custom_fields, "purpose_of_expense") ||
        "N/A";
      const narration = `Being paid to ${beneficiaryName} for ${purposeOfExpense} PD Row no. - ${serialNumber} & REF NO. - ${refNo}`;

      const voucherTypeName = exportBankType === "NGIDFC Current"
        ? "Expense IDFC"
        : exportBankType === "FCIDFC Current"
          ? "Expense IDFC FC"
          : "Expense";

      const expenseAmount = formatAmountValue(record.amount);
      const rowsForRecord: any[] = [
        [
          voucherDate,
          voucherTypeName,
          "",
          record.expense_type || "—",
          // formatAmountValue(baseAmount),
          expenseAmount,
          "Dr",
          narration,
          "Project",
          record.location || "N/A",
          expenseAmount,
          // formatAmountValue(baseAmount),
        ],
        [
          "",
          "",
          "",
          beneficiaryName,
          formatAmountValue(actualAmount ?? baseAmount),
          "Cr",
          "",
          "",
          "",
          "",
        ],
      ];

      if (tdsLine && tdsAmount !== null) {
        rowsForRecord.push([
          "",
          "",
          "",
          tdsLine,
          formatAmountValue(record.tds_round_off_amount ?? tdsAmount),
          "Cr",
          "",
          "",
          "",
          "",
        ]);
      }

      if (securityDepositAmount !== null) {
        rowsForRecord.push([
          "",
          "",
          "",
          "Security Deposit",
          formatAmountValue(securityDepositAmount),
          "Cr",
          "",
          "",
          "",
          "",
        ]);
      }

      return rowsForRecord;
    });

    const data = [headers, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(data);

    const minWidth = 12;
    const maxWidth = 80;
    const padding = 2;

    ws["!cols"] = headers.map((_, colIndex) => {
      const maxLen = data.reduce((acc, row) => {
        const cellValue = row?.[colIndex];
        const cellText = cellValue === null || cellValue === undefined ? "" : String(cellValue);
        return Math.max(acc, cellText.length);
      }, 0);

      const width = Math.min(Math.max(maxLen + padding, minWidth), maxWidth);
      return { wch: width };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Payment Records");

    const wbout = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    const blob = new Blob([wbout], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${getExportFileBaseName()}.xlsx`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const getTdsCalculationRecords = () => {
    let tdsRecords = filteredRecords.filter(hasTdsDeduction);

    if (tdsExportDateMode === "Date-wise") {
      tdsRecords = tdsRecords.filter(
        (record) =>
          tdsExportDate.includes(toDateOnly(record.paid_approval_time))
      );
    } else if (tdsExportDateMode === "Custom Date Range") {
      tdsRecords = tdsRecords.filter((record) => {
        const date = toDateOnly(record.paid_approval_time);
        return date >= tdsExportStartDate && date <= tdsExportEndDate;
      });
    } else {
      tdsRecords = tdsRecords.filter(
        (record) =>
          toDateOnly(record.paid_approval_time).slice(0, 7) === tdsExportMonth
      );
    }

    return tdsRecords.sort((a, b) => {
      const dateComparison = toDateOnly(a.paid_approval_time).localeCompare(
        toDateOnly(b.paid_approval_time)
      );
      if (dateComparison !== 0) return dateComparison;
      return String(a.unique_id || "").localeCompare(String(b.unique_id || ""));
    });
  };

  const getTdsExportDateLabel = () =>
    tdsExportDateMode === "Date-wise"
      ? tdsExportDate.length === 1
        ? tdsExportDate[0]
        : `${tdsExportDate.length}_Dates`
      : tdsExportDateMode === "Monthly"
        ? tdsExportMonth
        : `${tdsExportStartDate}_to_${tdsExportEndDate}`;

  const getTdsCalculationExportData = () => {
    let tdsRecords = getTdsCalculationRecords();

    tdsRecords = tdsRecords.filter((record) =>
      [
        record.bank_details?.vendor_id,
        record.bank_details?.account_holder,
        record.bank_details?.pan,
        record.bank_details?.email,
        record.bank_details?.nonfc_fcra,
      ].some((value) => {
        const normalized = String(value ?? "").trim().toLowerCase();
        return normalized !== "" && normalized !== "n/a";
      })
    );

    tdsRecords.sort((a, b) => {
      const dateComparison = toDateOnly(a.paid_approval_time).localeCompare(
        toDateOnly(b.paid_approval_time)
      );
      if (dateComparison !== 0) return dateComparison;
      return String(a.unique_id || "").localeCompare(String(b.unique_id || ""));
    });

    const headers = [
      "Vendor ID",
      "Name of Vendor",
      "PAN",
      "New Code",
      "Email ID",
      "NONFC/FCRA",
    ];
    const vendorRows = new Map<
      string,
      { row: Array<string | number>; newCodes: Set<string> }
    >();

    tdsRecords.forEach((record) => {
      const bankDetails = record.bank_details || "N/A";
      const vendorId = bankDetails?.vendor_id || "N/A";
      const nameOfVendor = bankDetails?.account_holder || "N/A";
      const pan = bankDetails?.pan || "N/A";
      const newCode = String(record.tds_new_code ?? "").trim();
      const email = bankDetails?.email || "N/A";
      const nonfcFcra = bankDetails?.nonfc_fcra || "N/A";
      const row: Array<string | number> = [
        vendorId,
        nameOfVendor,
        pan,
        "",
        email,
        nonfcFcra,
      ];
      const identity =
        String(vendorId).trim().toLowerCase() !== "n/a"
          ? `vendor:${String(vendorId).trim().toLowerCase()}`
          : `details:${JSON.stringify(
              [nameOfVendor, pan, email, nonfcFcra].map((value) =>
                String(value).trim().toLowerCase()
              )
            )}`;
      const vendor = vendorRows.get(identity) || {
        row,
        newCodes: new Set<string>(),
      };
      if (newCode && newCode.toLowerCase() !== "n/a") {
        vendor.newCodes.add(newCode);
      }
      vendorRows.set(identity, vendor);
    });

    const rows: Array<Array<string | number>> = Array.from(
      vendorRows.values(),
      ({ row, newCodes }) => [
        ...row.slice(0, 3),
        Array.from(newCodes).sort((a, b) => a.localeCompare(b)).join(", ") || "N/A",
        ...row.slice(4),
      ]
    ).sort((a, b) => {
      const vendorIdComparison = String(a[0]).localeCompare(String(b[0]));
      return vendorIdComparison || String(a[3]).localeCompare(String(b[3]));
    });

    const dateLabel = getTdsExportDateLabel();
    const fileName = `TDS_Calculation_Vendor_Sheet_${tdsExportDateMode.replace(/\s+/g, "_")}_${dateLabel}`;

    return { headers, rows, fileName };
  };

  const downloadTdsCsv = (
    headers: Array<string>,
    rows: Array<Array<string | number>>,
    fileName: string
  ) => {
    const csvRows = [
      headers,
      ...rows,
    ].map((row) =>
      row
        .map((cell) => `"${String(cell).replace(/"/g, '""')}"`)
        .join(",")
    );
    const blob = new Blob([csvRows.join("\n")], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${fileName}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportTdsCalculationCSV = () => {
    const { headers, rows, fileName } = getTdsCalculationExportData();
    if (rows.length === 0) {
      toast.error("No vendor details match the selected TDS date filter");
      return false;
    }

    downloadTdsCsv(headers, rows, fileName);
    return true;
  };

  const exportTdsCalculationXLSX = () => {
    const { headers, rows, fileName } = getTdsCalculationExportData();
    if (rows.length === 0) {
      toast.error("No vendor details match the selected TDS date filter");
      return false;
    }

    const data = [headers, ...rows];
    const worksheet = XLSX.utils.aoa_to_sheet(data);
    worksheet["!cols"] = headers.map((_, columnIndex) => {
      const maxLength = data.reduce((length, row) => {
        const value = row[columnIndex];
        return Math.max(length, value === null || value === undefined ? 0 : String(value).length);
      }, 0);
      return { wch: Math.min(Math.max(maxLength + 2, 12), 60) };
    });

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "TDS_Calculation_Vendor_Sheet");
    XLSX.writeFile(workbook, `${fileName}.xlsx`);
    return true;
  };

  const getTdsPaymentDetailsExportData = () => {
    const tdsRecords = getTdsCalculationRecords();
    const headers = [
      "Vendor ID",
      "NONFC/FCRA",
      "Payment Date",
      "Invoice Date",
      "Expense Name",
      "Name of Vendor",
      "PAN",
      "Section",
      "New Code",
      "Basic Amount",
      "Invoice Amount",
      "TDS %",
      "TDS Deducted",
      "Paid Amount",
    ];
    const rows = tdsRecords.map((record) => {
      const bankDetails = record.bank_details;
      const paymentDate = toDateOnly(record.paid_approval_time);
      const invoiceDate = toDateOnly(record.date);
      const tdsPercentageValue = record.tds_deduction_percentage;
      const tdsPercentage = Number(tdsPercentageValue);

      return [
        bankDetails?.vendor_id || "---",
        bankDetails?.nonfc_fcra || "---",
        paymentDate ? formatDateForDisplay(paymentDate) : "---",
        invoiceDate ? formatDateForDisplay(invoiceDate) : "---",
        record.expense_type || "---",
        bankDetails?.account_holder || "---",
        bankDetails?.pan || "---",
        record.tds_section || "---",
        record.tds_new_code || "---",
        getBaseAmount(record),
        Number(record.amount ?? 0),
        tdsPercentageValue !== null &&
        tdsPercentageValue !== undefined &&
        tdsPercentageValue !== "---" &&
        Number.isFinite(tdsPercentage)
          ? `${tdsPercentage}%`
          : "---",
        getTdsAmount(record) ?? "---",
        getActualAmount(record) ?? "---",
      ];
    });

    const dateLabel = getTdsExportDateLabel();
    const fileName = `TDS_Calculation_Payment_Details_${tdsExportDateMode.replace(/\s+/g, "_")}_${dateLabel}`;
    return { headers, rows, fileName };
  };

  const exportTdsPaymentDetailsCSV = () => {
    const { headers, rows, fileName } = getTdsPaymentDetailsExportData();
    if (rows.length === 0) {
      toast.error("No TDS payment details match the selected date filter");
      return false;
    }

    downloadTdsCsv(headers, rows, fileName);
    return true;
  };

  const exportTdsPaymentDetailsXLSX = () => {
    const { headers, rows, fileName } = getTdsPaymentDetailsExportData();
    if (rows.length === 0) {
      toast.error("No TDS payment details match the selected date filter");
      return false;
    }

    const data = [headers, ...rows];
    const worksheet = XLSX.utils.aoa_to_sheet(data);
    worksheet["!cols"] = headers.map((_, columnIndex) => {
      const maxLength = data.reduce((length, row) => {
        const value = row[columnIndex];
        return Math.max(length, value === null || value === undefined ? 0 : String(value).length);
      }, 0);
      return { wch: Math.min(Math.max(maxLength + 2, 12), 60) };
    });

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "TDS_Calculation_Payment_Details");
    XLSX.writeFile(workbook, `${fileName}.xlsx`);
    return true;
  };

  const handleExportXLSX = () => {
    if (formatExportType === "tds") {
      const vendorExported = exportTdsCalculationXLSX();
      const paymentDetailsExported = exportTdsPaymentDetailsXLSX();
      if (!vendorExported || !paymentDetailsExported) return;
    } else {
      exportToXLSX();
    }
    setShowFormatModal(false);
  };

  const handleExportCSV = () => {
    if (formatExportType === "tds") {
      const vendorExported = exportTdsCalculationCSV();
      const paymentDetailsExported = exportTdsPaymentDetailsCSV();
      if (!vendorExported || !paymentDetailsExported) return;
    } else {
      exportToCSV();
    }
    setShowFormatModal(false);
  };

  const handleQuickExportConfirm = () => {
    if (!quickExportDate) return;

    let startDate: Date;
    let endDate: Date;

    if (quickExportMode === "weekly") {
      const [startStr, endStr] = quickExportDate.split("|");
      if (!startStr || !endStr) return;
      startDate = new Date(startStr);
      endDate = new Date(endStr);
      if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return;
    } else {
      const [yearStr, monthStr] = quickExportDate.split("-");
      if (!yearStr || !monthStr) return;
      const year = Number(yearStr);
      const monthIndex = Number(monthStr) - 1;
      if (Number.isNaN(year) || Number.isNaN(monthIndex)) return;
      startDate = new Date(year, monthIndex, 1);
      endDate = new Date(year, monthIndex + 1, 0);
    }

    // Set export bank type based on the currently active tab
    if (activeTab === "all") {
      setExportBankType("ALL_RECORDS");
    } else {
      setExportBankType(BANK_STRING_MAP[activeTab as "ngidfc" | "fcidfc" | "kotak"]);
    }

    // Label for file name based on quick export type
    setExportRangeLabel(quickExportMode === "weekly" ? "Weekly" : "Monthly");
    setExportLocationFilter(quickExportLocation);

    // Pre-fill export date filters based on Date of Expense
    setExportDateFilters((prev) => ({
      ...prev,
      expenseDateMode: "Custom Date",
      expenseStartDate: formatDateForInput(startDate),
      expenseEndDate: formatDateForInput(endDate),
      paidDateMode: "All Dates",
      paidStartDate: "",
      paidEndDate: "",
    }));

    setShowQuickExportModal(false);
    setShowExportModal(false);
    setShowExportDateModal(false);
    setShowFormatModal(true);
  };

  const handleExportDateNext = () => {
    if (!validateExportDateFilters()) return;
    setShowExportDateModal(false);
    setShowFormatModal(true);
  };

  const handleTdsExportNext = () => {
    if (tdsExportDateMode === "Date-wise" && tdsExportDate.length === 0) {
      toast.error("Please select at least one paid date for the TDS export");
      return;
    }
    if (tdsExportDateMode === "Custom Date Range") {
      if (!tdsExportStartDate || !tdsExportEndDate) {
        toast.error("Please select both paid dates for the TDS export");
        return;
      }
      if (tdsExportStartDate > tdsExportEndDate) {
        toast.error("The TDS export paid date range is invalid");
        return;
      }
    }
    if (tdsExportDateMode === "Monthly" && !tdsExportMonth) {
      toast.error("Please select a month for the TDS export");
      return;
    }

    setFormatExportType("tds");
    setShowTdsExportModal(false);
    setShowFormatModal(true);
  };

  return (
    <div className="space-y-4">

      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Bank Tabs */}
        <div className="min-w-0 max-w-full">
          <Tabs value={activeTab} onValueChange={(v) => handleBankTabChange(v as any)}>
            <TabsList>
              <TabsTrigger value="all" className="cursor-pointer">All Records</TabsTrigger>
              <TabsTrigger value="ngidfc" className="cursor-pointer">NG Records</TabsTrigger>
              <TabsTrigger value="fcidfc" className="cursor-pointer">FC Records</TabsTrigger>
              <TabsTrigger value="kotak" className="cursor-pointer">KOTAK Records</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {isExportEnabled && (
            <>
              <Button
                onClick={async () => {
                  // Exports work on the full list; load it first if needed.
                  if (!(await ensureFullDatasetWithToast())) return;
                  setFormatExportType("records");
                  setExportRangeLabel("");
                  setExportLocationFilter("All Locations");

                  if (activeTab === "all") setExportBankType("ALL_RECORDS");
                  else if (activeTab === "ngidfc") setExportBankType("NGIDFC Current");
                  else if (activeTab === "fcidfc") setExportBankType("FCIDFC Current");
                  else if (activeTab === "kotak") setExportBankType("KOTAK");

                  setShowExportModal(true);
                }}
                className="flex-1 sm:flex-none"
                variant="outline"
              >
                <Download className="w-4 h-4" />
                Export Data
              </Button>
              <Button
                onClick={async () => {
                  if (!(await ensureFullDatasetWithToast())) return;
                  setFormatExportType("tds");
                  setTdsExportDateMode("Date-wise");
                  setTdsExportDate([]);
                  setTdsExportDateSearch("");
                  setTdsExportStartDate("");
                  setTdsExportEndDate("");
                  setTdsExportMonth("");
                  setShowTdsExportModal(true);
                }}
                className="flex-1 sm:flex-none"
                variant="outline"
              >
                <Download className="w-4 h-4" />
                TDS Calculation
              </Button>
              <Button
                onClick={async () => {
                  if (!(await ensureFullDatasetWithToast())) return;
                  setFormatExportType("records");
                  setQuickExportMode("weekly");
                  setQuickExportLocation("All Locations");
                  setQuickExportDate("");
                  setShowQuickExportModal(true);
                }}
                className="flex-1 sm:flex-none"
                variant="outline"
              >
                <Download className="w-4 h-4" />
                Weekly / Monthly
              </Button>
            </>
          )}
          <Button className="flex-1 sm:flex-none" variant="outline" aria-expanded={filterOpen} onClick={() => setFilterOpen((s) => !s)}>
            <Filter className="h-4 w-4" />
            Filters
          </Button>
        </div>
      </div>
      {fullStatus === "error" && (filterOpen || filtersActive) && (
        <p className="text-xs text-red-600">
          Could not load all records for filtering.{" "}
          <button className="underline cursor-pointer" onClick={() => ensureFullDataset()}>
            Try again
          </button>
        </p>
      )}

      {/* Filter panel */}
      {filterOpen && (
        <div className="rounded-xl border bg-card p-4 shadow-xs">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            <div>
              <Label htmlFor="records-filter-expense-type">Expense Type</Label>
              <RecordsMultiSelect
                id="records-filter-expense-type"
                allLabel="All Expense Type"
                placeholder="All Expense Type"
                searchPlaceholder="Search expense type..."
                searchValue={searchQuery.expenseType}
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, expenseType: value }))
                }
                options={expenseTypes.map((value) => ({ value, label: value }))}
                selected={filters.expenseType}
                onChange={(selected) =>
                  setFilters((current) => ({ ...current, expenseType: selected }))
                }
              />
            </div>

            <div>
              <Label htmlFor="records-filter-event">Event</Label>
              <RecordsMultiSelect
                id="records-filter-event"
                allLabel="All Events"
                placeholder="All Events"
                searchPlaceholder="Search event..."
                searchValue={searchQuery.eventName}
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, eventName: value }))
                }
                options={eventNames.map((value) => ({ value, label: value }))}
                selected={filters.eventName}
                onChange={(selected) =>
                  setFilters((current) => ({ ...current, eventName: selected }))
                }
              />
            </div>

            <div>
              <Label htmlFor="records-filter-email">Email</Label>
              <RecordsMultiSelect
                id="records-filter-email"
                allLabel="All Emails"
                placeholder="All Emails"
                searchPlaceholder="Search email..."
                searchValue={searchQuery.email}
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, email: value }))
                }
                options={creators.map((value) => ({ value, label: value }))}
                selected={filters.email}
                onChange={(selected) =>
                  setFilters((current) => ({ ...current, email: selected }))
                }
              />
            </div>

            <div>
              <Label htmlFor="records-filter-unique-id">Unique ID</Label>
              <RecordsMultiSelect
                id="records-filter-unique-id"
                allLabel="All Unique IDs"
                placeholder="All Unique IDs"
                searchPlaceholder="Search unique ID..."
                searchValue={searchQuery.uniqueId}
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, uniqueId: value }))
                }
                options={uniqueIds.map((value) => ({ value, label: value }))}
                selected={filters.uniqueId}
                onChange={(selected) =>
                  setFilters((current) => ({ ...current, uniqueId: selected }))
                }
              />
            </div>

            <div>
              <Label htmlFor="records-filter-location">Project of Expense</Label>
              <RecordsMultiSelect
                id="records-filter-location"
                allLabel="All Projects"
                placeholder="All Projects"
                searchPlaceholder="Search project..."
                searchValue={searchQuery.location}
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, location: value }))
                }
                options={locations.map((value) => ({ value, label: value }))}
                selected={filters.location}
                onChange={(selected) =>
                  setFilters((current) => ({ ...current, location: selected }))
                }
              />
            </div>

            <div>
              <Label htmlFor="records-filter-bills">Bills</Label>
              <RecordsMultiSelect
                id="records-filter-bills"
                allLabel="All Receipt/Voucher"
                placeholder="All Receipt/Voucher"
                searchPlaceholder="Search bills..."
                searchValue={searchQuery.bills}
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, bills: value }))
                }
                options={["Receipt", "Voucher"].map((value) => ({
                  value,
                  label: value,
                }))}
                selected={filters.bills}
                onChange={(selected) =>
                  setFilters((current) => ({ ...current, bills: selected }))
                }
              />
            </div>

            {paidByBankOptions.length > 0 && (
              <div>
                <Label htmlFor="records-filter-paid-by-bank">Paid by bank</Label>
                <RecordsMultiSelect
                  id="records-filter-paid-by-bank"
                  allLabel="All Banks"
                  placeholder="All Banks"
                  searchPlaceholder="Search bank..."
                  searchValue={searchQuery.paidByBank}
                  onSearchChange={(value) =>
                    setSearchQuery((prev) => ({ ...prev, paidByBank: value }))
                  }
                  options={[
                    {
                      value: "No Bank Records (Not paid by bank)",
                      label: "No Bank Records (Not paid by bank)",
                    },
                    ...paidByBankOptions.map((value) => ({
                      value,
                      label: value,
                    })),
                  ]}
                  selected={filters.paidByBank}
                  onChange={(selected) =>
                    setFilters((current) => ({ ...current, paidByBank: selected }))
                  }
                />
              </div>
            )}

            {utrValues.length > 0 && (
              <div>
                <Label htmlFor="records-filter-utr">UTR</Label>
                <RecordsMultiSelect
                  id="records-filter-utr"
                  allLabel="All UTRs"
                  placeholder="All UTRs"
                  searchPlaceholder="Search UTR..."
                  searchValue={searchQuery.utr}
                  onSearchChange={(value) =>
                    setSearchQuery((prev) => ({ ...prev, utr: value }))
                  }
                  options={[
                    { value: "Has", label: "Has UTR" },
                    { value: "None", label: "No UTR" },
                    ...utrValues.map((value) => ({ value, label: value })),
                  ]}
                  selected={filters.utr}
                  onChange={(selected) =>
                    setFilters((current) => ({ ...current, utr: selected }))
                  }
                />
              </div>
            )}

            <div>
              <Label htmlFor="records-filter-date-mode">Date of expense</Label>
              <Select
                value={filters.dateMode || "All Dates"}
                onValueChange={(v) => {
                  const mode = v;
                  setFilters((f) => {
                    if (mode === "All Dates")
                      return {
                        ...f,
                        dateMode: mode,
                        startDate: "",
                        endDate: "",
                      };
                    if (mode === "Single Date")
                      return {
                        ...f,
                        dateMode: mode,
                        startDate: Array.isArray(f.startDate)
                          ? f.startDate
                          : f.startDate
                            ? [f.startDate]
                            : [],
                        endDate: "",
                      };
                    return {
                      ...f,
                      dateMode: mode,
                      startDate: Array.isArray(f.startDate)
                        ? f.startDate[0] || ""
                        : f.startDate,
                      endDate: "",
                    };
                  });
                }}
              >
                <SelectTrigger id="records-filter-date-mode" className="mt-2 w-full">
                  <SelectValue placeholder="All Dates" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All Dates">All Dates</SelectItem>
                  <SelectItem value="Single Date">Single Date</SelectItem>
                  <SelectItem value="Custom Date">Custom Date</SelectItem>
                </SelectContent>
              </Select>

              {/* Conditional inputs shown below the Date of expense selector */}
              <div className="mt-3">
                {filters.dateMode === "Single Date" ? (
                  <>
                    <Label htmlFor="records-filter-date">Select Date of expense</Label>
                    <RecordsMultiSelect
                      id="records-filter-date"
                      allLabel="Select Date of expense"
                      placeholder="Select Date of expense"
                      searchPlaceholder="Search date..."
                      searchValue={searchQuery.startDate}
                      onSearchChange={(value) =>
                        setSearchQuery((prev) => ({ ...prev, startDate: value }))
                      }
                      options={availableExpenseDateOptions.map((value) => ({
                        value,
                        label: formatDateForDisplay(value),
                      }))}
                      selected={selectedExpenseDates}
                      onChange={(selected) =>
                        setFilters((current) => ({
                          ...current,
                          startDate: selected,
                          endDate: "",
                        }))
                      }
                    />
                  </>
                ) : filters.dateMode === "Custom Date" ? (
                  <>
                    <Label htmlFor="records-filter-start-date">Start Date</Label>
                    <Input
                      id="records-filter-start-date"
                      type="date"
                      className="mt-2"
                      value={
                        Array.isArray(filters.startDate)
                          ? filters.startDate[0] || ""
                          : filters.startDate
                      }
                      onChange={(e) =>
                        setFilters((f) => ({ ...f, startDate: e.target.value }))
                      }
                    />
                    <Label htmlFor="records-filter-end-date" className="mt-3">
                      End Date
                    </Label>
                    <Input
                      id="records-filter-end-date"
                      type="date"
                      className="mt-2"
                      value={filters.endDate}
                      onChange={(e) =>
                        setFilters((f) => ({ ...f, endDate: e.target.value }))
                      }
                    />
                  </>
                ) : null}
              </div>
            </div>

            <div>
              <Label htmlFor="records-filter-paid-date-mode">Paid date</Label>
              <Select
                value={filters.paidDateMode || "All Dates"}
                onValueChange={(v) => {
                  const mode = v;
                  setFilters((f) => {
                    if (mode === "All Dates")
                      return {
                        ...f,
                        paidDateMode: mode,
                        paidStartDate: "",
                        paidEndDate: "",
                      };
                    if (mode === "Single Date")
                      return {
                        ...f,
                        paidDateMode: mode,
                        paidStartDate: Array.isArray(f.paidStartDate)
                          ? f.paidStartDate
                          : f.paidStartDate
                            ? [f.paidStartDate]
                            : [],
                        paidEndDate: "",
                      };
                    return {
                      ...f,
                      paidDateMode: mode,
                      paidStartDate: Array.isArray(f.paidStartDate)
                        ? f.paidStartDate[0] || ""
                        : f.paidStartDate,
                      paidEndDate: "",
                    };
                  });
                }}
              >
                <SelectTrigger id="records-filter-paid-date-mode" className="mt-2 w-full">
                  <SelectValue placeholder="All Dates" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All Dates">All Dates</SelectItem>
                  <SelectItem value="Single Date">Single Date</SelectItem>
                  <SelectItem value="Custom Date">Custom Date</SelectItem>
                </SelectContent>
              </Select>

              <div className="mt-3">
                {filters.paidDateMode === "Single Date" ? (
                  <>
                    <Label htmlFor="records-filter-paid-date">Select Paid date</Label>
                    <RecordsMultiSelect
                      id="records-filter-paid-date"
                      allLabel="Select Paid date"
                      placeholder="Select Paid date"
                      searchPlaceholder="Search date..."
                      searchValue={searchQuery.paidStartDate}
                      onSearchChange={(value) =>
                        setSearchQuery((prev) => ({ ...prev, paidStartDate: value }))
                      }
                      options={availablePaidDateOptions.map((value) => ({
                        value,
                        label: formatDateForDisplay(value),
                      }))}
                      selected={selectedPaidDates}
                      onChange={(selected) =>
                        setFilters((current) => ({
                          ...current,
                          paidStartDate: selected,
                          paidEndDate: "",
                        }))
                      }
                    />
                  </>
                ) : filters.paidDateMode === "Custom Date" ? (
                  <>
                    <Label htmlFor="records-filter-paid-start-date">Start Date</Label>
                    <Input
                      id="records-filter-paid-start-date"
                      type="date"
                      className="mt-2"
                      value={
                        Array.isArray(filters.paidStartDate)
                          ? filters.paidStartDate[0] || ""
                          : filters.paidStartDate
                      }
                      onChange={(e) =>
                        setFilters((f) => ({ ...f, paidStartDate: e.target.value }))
                      }
                    />
                    <Label htmlFor="records-filter-paid-end-date" className="mt-3">
                      End Date
                    </Label>
                    <Input
                      id="records-filter-paid-end-date"
                      type="date"
                      className="mt-2"
                      value={filters.paidEndDate}
                      onChange={(e) =>
                        setFilters((f) => ({ ...f, paidEndDate: e.target.value }))
                      }
                    />
                  </>
                ) : null}
              </div>
            </div>

            <div>
              <Label htmlFor="records-filter-tds">TDS Deduction</Label>
              <RecordsMultiSelect
                id="records-filter-tds"
                allLabel="All TDS Deductions"
                placeholder="All TDS Deductions"
                searchPlaceholder="Search TDS..."
                searchValue={searchQuery.tdsDeduction}
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, tdsDeduction: value }))
                }
                options={tdsDeductionOptions.map((value) => ({
                  value,
                  label: formatTdsDeductionOptionLabel(value),
                }))}
                selected={filters.tdsDeduction}
                onChange={(selected) =>
                  setFilters((current) => ({ ...current, tdsDeduction: selected }))
                }
              />
            </div>

            <div>
              <Label htmlFor="records-filter-security-deposit">Security Deposit</Label>
              <RecordsMultiSelect
                id="records-filter-security-deposit"
                allLabel="All Security Deposits"
                placeholder="All Security Deposits"
                searchPlaceholder="Search security deposit..."
                searchValue={searchQuery.securityDeposit}
                onSearchChange={(value) =>
                  setSearchQuery((prev) => ({ ...prev, securityDeposit: value }))
                }
                options={securityDepositOptions.map((value) => ({
                  value,
                  label:
                    value === "N/A"
                      ? "N/A"
                      : formatCurrency(Number(value)),
                }))}
                selected={filters.securityDeposit}
                onChange={(selected) =>
                  setFilters((current) => ({
                    ...current,
                    securityDeposit: selected,
                  }))
                }
              />
            </div>

            <div>
              <Label htmlFor="records-filter-min-amount">Amount Range</Label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Input
                  id="records-filter-min-amount"
                  type="number"
                  min={0}
                  placeholder="Min"
                  aria-label="Minimum amount"
                  value={filters.minAmount}
                  onChange={(e) =>
                    setFilters((f) => ({
                      ...f,
                      minAmount: e.target.value,
                    }))
                  }
                />
                <Input
                  type="number"
                  min={0}
                  placeholder="Max"
                  aria-label="Maximum amount"
                  value={filters.maxAmount}
                  onChange={(e) =>
                    setFilters((f) => ({
                      ...f,
                      maxAmount: e.target.value,
                    }))
                  }
                />
              </div>
            </div>

            <div>
              <Label htmlFor="records-filter-min-actual-amount">Actual Amount Range</Label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Input
                  id="records-filter-min-actual-amount"
                  type="number"
                  min={0}
                  placeholder="Min"
                  aria-label="Minimum actual amount"
                  value={filters.minActualAmount}
                  onChange={(e) =>
                    setFilters((f) => ({
                      ...f,
                      minActualAmount: e.target.value,
                    }))
                  }
                />
                <Input
                  type="number"
                  min={0}
                  placeholder="Max"
                  aria-label="Maximum actual amount"
                  value={filters.maxActualAmount}
                  onChange={(e) =>
                    setFilters((f) => ({
                      ...f,
                      maxActualAmount: e.target.value,
                    }))
                  }
                />
              </div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <Button variant="outline" onClick={clearFilters}>
              Clear
            </Button>
            <Button
              className="cursor-pointer"
              onClick={() => setFilterOpen(false)}
            >
              Close
            </Button>
          </div>
        </div>
      )}

      <div className="data-table-wrap @container max-h-[70vh]">
        <Table className="w-full text-sm">
          <TableHeader className="sticky top-0 z-10">
            <TableRow>
              <TableHead className="text-center py-3">S.No.</TableHead>
              <TableHead className="text-center py-3">Timestamp</TableHead>
              <TableHead className="text-center py-3">Email</TableHead>
              <TableHead className="text-center py-3">Unique ID</TableHead>
              <TableHead className="text-center py-3">Expense Type</TableHead>
              <TableHead className="text-center py-3">Event Name</TableHead>
              <TableHead className="text-center py-3">Project of Expense</TableHead>
              <TableHead className="text-center py-3">Amount</TableHead>
              <TableHead className="text-center py-3">TDS Deduction</TableHead>
              <TableHead className="text-center py-3">Security Deposit</TableHead>
              <TableHead className="text-center py-3">Actual Amount</TableHead>
              <TableHead className="text-center py-3">Bills</TableHead>
              <TableHead className="text-center py-3">Date of expense</TableHead>
              <TableHead className="text-center py-3">Status</TableHead>
              <TableHead className="text-center py-3">
                <div className="flex items-center justify-center gap-2">
                  <span>UTR</span>
                  {!isPasswordVerified ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-xs cursor-pointer"
                      onClick={() => {
                        setPasswordModal({ open: true, expenseId: "unlock" });
                        setEnteredPassword("");
                      }}
                    >
                      Unlock
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-xs text-red-600 border-red-300 hover:bg-red-50 cursor-pointer"
                      onClick={() => {
                        setIsPasswordVerified(false);
                        // Close any open UTR editing fields
                        setEditingFields((prev) => {
                          const updated = { ...prev };
                          Object.keys(updated).forEach((key) => {
                            if (updated[key].utr) {
                              updated[key] = { ...updated[key], utr: false };
                            }
                          });
                          return updated;
                        });
                        toast.success("UTR editing locked");
                      }}
                    >
                      Lock
                    </Button>
                  )}
                </div>
              </TableHead>
              <TableHead className="text-center py-3">Paid date</TableHead>
              <TableHead className="text-center py-3">Payment Status</TableHead>
              <TableHead className="text-center py-3">Paid by bank</TableHead>
              <TableHead className="text-center py-3">Advance Payment</TableHead>
              <TableHead className="text-center py-3">Actions</TableHead>
            </TableRow>
          </TableHeader>

          <TableBody>
            {loading ? (
              <TableSkeleton colSpan={20} rows={5} />
            ) : pagination.totalItems === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell
                  colSpan={20}
                  className="p-0"
                >
                  {/* Sticky and as wide as the scroll box, so it stays in view however wide the table is */}
                  <EmptyState
                    className="sticky left-0 w-[100cqw]"
                    title="No payment records found."
                  />
                </TableCell>
              </TableRow>
            ) : (
              pagination.paginatedData.map((record, index) => (
                <TableRow
                  key={record.id}
                  ref={highlightedExpenseId === record.id ? highlightedRowRef : null}
                  className={`${highlightedExpenseId === record.id
                    ? "border-2 border-yellow-400 bg-yellow-50"
                    : ""
                    }`}
                >
                  <TableCell className="text-center py-2">
                    {displaySerialNumber(record)}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {formatDateTime(record.updated_at || record.created_at)}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {record.creator_email}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {record.unique_id || "N/A"}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {record.expense_type}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {record.event_title || "N/A"}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {record.location || "N/A"}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    ₹{getBaseAmount(record)}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {(() => {
                      const tdsPercent = record.tds_deduction_percentage;
                      const tdsAmount = getTdsAmount(record);

                      if (tdsPercent) {
                        return (
                          <div className="flex flex-col items-center gap-1">
                            <span className="text-sm">{tdsPercent}%</span>
                            <span className="text-xs text-amber-600 font-medium whitespace-nowrap">
                              {tdsAmount !== null
                                ? record.tds_round_off_amount != null
                                  ? `TDS amount: ${formatCurrency(tdsAmount)} | Round off: ₹${record.tds_round_off_amount}`
                                  : `TDS amount: ${formatCurrency(tdsAmount)}`
                                : "—"}
                            </span>
                          </div>
                        );
                      }

                      if (tdsAmount !== null) {
                        return formatCurrency(tdsAmount);
                      }

                      return "N/A";
                    })()}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {(() => {
                      const securityDepositAmount =
                        getSecurityDepositAmount(record);
                      return securityDepositAmount !== null
                        ? formatCurrency(securityDepositAmount)
                        : "N/A";
                    })()}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {(() => {
                      const actualAmount = getActualAmount(record);
                      return actualAmount !== null
                        ? formatCurrency(actualAmount)
                        : "N/A";
                    })()}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {record.receipt ? (
                      <Button
                        variant="link"
                        size="sm"
                        className="p-0 h-auto font-normal cursor-pointer text-blue-600"
                        onClick={() => {
                          if (record.receipt?.path) {
                            expenses
                              .getReceiptUrl(record.receipt.path)
                              .then(({ url, error }) => {
                                if (error) {
                                  console.error(
                                    "Error getting receipt URL:",
                                    error
                                  );
                                  toast.error("Failed to load receipt");
                                } else if (url) {
                                  window.open(url, "_blank");
                                }
                              });
                          }
                        }}
                      >
                        View Receipt
                      </Button>
                    ) : record.hasVoucher ? (
                      <Button
                        variant="link"
                        size="sm"
                        className="p-0 h-auto font-normal cursor-pointer text-blue-600"
                        onClick={() =>
                          router.push(
                            `/org/${slug}/expenses/${record.id}/voucher?from=records`
                          )
                        }
                      >
                        View Voucher
                      </Button>
                    ) : (
                      "No receipt or voucher"
                    )}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {new Date(record.date).toLocaleDateString("en-IN")}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {record.status}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {editingFields[record.id]?.utr ? (
                      <div className="flex items-center justify-center space-x-2 w-40 mx-auto">
                        <Input
                          type="text"
                          className="h-7 px-2 text-center"
                          aria-label="UTR"
                          value={record.utr || ""}
                          onChange={(e) => {
                            const value = e.target.value;
                            setRecords((prev) =>
                              prev.map((r) =>
                                r.id === record.id ? { ...r, utr: value } : r
                              )
                            );
                            // keep filtered view in sync
                            setFilteredRecords((prev) =>
                              prev.map((r: any) =>
                                r.id === record.id
                                  ? { ...r, utr: e.target.value }
                                  : r
                              )
                            );
                          }}
                          onKeyDown={async (e) => {
                            if (e.key === "Enter") {
                              // Save UTR when Enter is pressed
                              const { error } = await supabase
                                .from("expense_new")
                                .update({ utr: record.utr })
                                .eq("id", record.id);

                              if (error) {
                                toast.error("Failed to update UTR");
                              } else {
                                toast.success("UTR updated");
                                setEditingFields((prev) => ({
                                  ...prev,
                                  [record.id]: {
                                    ...prev[record.id],
                                    utr: false,
                                  },
                                }));
                              }
                            }
                          }}
                        />
                        <div className="w-16">
                          <Button
                            size="icon"
                            variant="outline"
                            className="h-7 w-full px-1 text-sm"
                            onClick={async () => {
                              // Update UTR in Supabase when saving
                              const { error } = await supabase
                                .from("expense_new")
                                .update({ utr: record.utr })
                                .eq("id", record.id);

                              if (error) {
                                toast.error("Failed to update UTR");
                              } else {
                                toast.success("UTR updated");
                                setEditingFields((prev) => ({
                                  ...prev,
                                  [record.id]: {
                                    ...prev[record.id],
                                    utr: false,
                                  },
                                }));
                              }
                            }}
                            title="Save"
                            aria-label="Save UTR"
                          >
                            <Save className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-center space-x-2 w-40 mx-auto">
                        <span className="truncate max-w-[100px] text-sm">
                          {record.utr || "—"}
                        </span>
                        <div className="w-16">
                          <Button
                            size="icon"
                            variant="outline"
                            className="h-7 w-full px-1 text-sm cursor-pointer"
                            onClick={() => {
                              if (isPasswordVerified) {
                                setEditingFields((prev) => ({
                                  ...prev,
                                  [record.id]: {
                                    ...(prev[record.id] || {}),
                                    utr: true,
                                  },
                                }));
                              } else {
                                setPasswordModal({
                                  open: true,
                                  expenseId: record.id,
                                });
                                setEnteredPassword("");
                              }
                            }}
                            title="Edit"
                            aria-label="Edit UTR"
                          >
                            <Pencil className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {record.paid_approval_time ? new Date(record.paid_approval_time).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) : "—"}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    <ExpenseStatusBadge
                      status={record.payment_status}
                      className="text-xs"
                    />
                  </TableCell>
                  <TableCell className="text-center py-2">
                    <Select
                      value={record.paid_by_bank || "none"}
                      onValueChange={(val) => {
                        const newVal = val === "none" ? "" : val;
                        const oldVal = record.paid_by_bank;
                        const sNo = displaySerialNumber(record);
                        setConfirmBankModal({
                          open: true,
                          recordId: record.id,
                          newVal,
                          oldVal,
                          sNo,
                        });
                      }}
                    >
                      <SelectTrigger size="sm" aria-label="Paid by bank" className="w-40 mx-auto bg-transparent">
                        <SelectValue placeholder="N/A" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">N/A</SelectItem>
                        {Array.from(new Set(["NGIDFC Current", "FCIDFC Current", "KOTAK", "SBI", ...paidByBankOptions])).map((bank) => (
                          <SelectItem key={bank} value={bank}>{bank}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                  <TableCell className="text-center py-2">
                    {(() => {
                      const hasAdvancePrefix =
                        record.unique_id?.toLowerCase().startsWith("advance_") ||
                        record.unique_id?.startsWith("Advance_");
                      const isMarkedAsAdvance = record.custom_fields?.marked_as_advance === true;
                      const isAdvance = isMarkedAsAdvance || hasAdvancePrefix;

                      if (isAdvance) {
                        // If marked as advance (green button) or has advance prefix but not marked (blue button)
                        return (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <div className="inline-flex align-middle">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() =>
                                      setMarkAdvanceModal({ open: true, id: record.id })
                                    }
                                    disabled={isMarkedAsAdvance}
                                    className={isMarkedAsAdvance ? "bg-muted text-green-700" : ""}
                                  >
                                    {isMarkedAsAdvance && <CheckCircle className="w-5 h-5 " />}
                                    {isMarkedAsAdvance ? "Mark as Advance" : "Mark as Advance"}
                                  </Button>
                                </div>
                              </TooltipTrigger>
                              <TooltipContent>
                                <p>
                                  {isMarkedAsAdvance ? "Added on Advance Payment" : "Mark as Advance"}
                                </p>
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        );
                      }

                      return (
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <div className="inline-flex align-middle">
                                <Select
                                  value={"regular"}
                                  onValueChange={(val) => {
                                    if (val === "advance") {
                                      setMarkAdvanceModal({ open: true, id: record.id });
                                    }
                                  }}
                                >
                                  <SelectTrigger size="sm" aria-label="Payment type" className="w-44">
                                    <SelectValue placeholder="Regular Payment" />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="regular">Regular Payment</SelectItem>
                                    <SelectItem value="advance">Mark as Advance</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                            </TooltipTrigger>
                            <TooltipContent>
                              <p>Mark as Advance Payment</p>
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      );
                    })()}
                  </TableCell>
                  <TableCell className="text-center py-2">
                    <div className="flex items-center justify-center gap-1">
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label="View details"
                              disabled={viewingId === record.id}
                              onClick={() => {
                                setViewingId(record.id);
                                const params = new URLSearchParams();
                                params.set("activeTab", activeTab);
                                params.set("page", String(pagination.currentPage));
                                const sNo = displaySerialNumber(record);
                                params.set("sNo", String(sNo));
                                router.push(
                                  `/org/${slug}/finance/records/${record.id}?${params.toString()}`
                                );
                              }}
                              className="size-8"
                            >
                              {viewingId === record.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>View details</p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                      <TooltipProvider>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              type="button"
                              size="icon"
                              variant="ghost"
                              aria-label="Back to Payment Processing"
                              disabled={sendBackLoading && sendBackModal.id === record.id}
                              onClick={() =>
                                setSendBackModal({ open: true, id: record.id })
                              }
                              className="size-8"
                            >
                              {sendBackLoading && sendBackModal.id === record.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Undo2 className="w-4 h-4" />
                              )}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            <p>Back to Payment Processing</p>
                          </TooltipContent>
                        </Tooltip>
                      </TooltipProvider>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        aria-label="Delete record"
                        disabled={deletingId === record.id}
                        onClick={() =>
                          setDeleteModal({ open: true, id: record.id })
                        }
                        className="size-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                      >
                        {deletingId === record.id ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>
      {pagination.totalItems > 0 && (
        <Pagination
          currentPage={pagination.currentPage}
          totalPages={pagination.totalPages}
          totalItems={pagination.totalItems}
          itemsPerPage={RECORDS_PER_PAGE}
          onPageChange={pagination.setCurrentPage}
          isLoading={loading}
          itemLabel="Records"
        />
      )}

      {/* Password Modal for UTR Editing */}
      <Dialog
        open={passwordModal.open}
        onOpenChange={() => setPasswordModal({ open: false, expenseId: null })}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Enter Password to Unlock UTR Editing</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <input
              type="password"
              className="w-full border px-3 py-2 rounded mb-0"
              placeholder="Password"
              value={enteredPassword}
              onChange={(e) => setEnteredPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  if (enteredPassword === ADMIN_PASSWORD) {
                    setIsPasswordVerified(true);
                    if (
                      passwordModal.expenseId &&
                      passwordModal.expenseId !== "unlock"
                    ) {
                      const id = passwordModal.expenseId;
                      setEditingFields((prev) => ({
                        ...prev,
                        [id]: { ...(prev[id] || {}), utr: true },
                      }));
                    }
                    setPasswordModal({ open: false, expenseId: null });
                    toast.success("UTR editing unlocked");
                  } else {
                    toast.error("Incorrect password");
                  }
                }
              }}
            />
            <p className="text-sm text-gray-600">
              Reach out to admin for password to unlock UTR editing.
            </p>
          </div>
          <DialogFooter className="mt-4">
            <Button
              onClick={() => {
                if (enteredPassword === ADMIN_PASSWORD) {
                  setIsPasswordVerified(true);
                  if (
                    passwordModal.expenseId &&
                    passwordModal.expenseId !== "unlock"
                  ) {
                    const id = passwordModal.expenseId;
                    setEditingFields((prev) => ({
                      ...prev,
                      [id]: { ...(prev[id] || {}), utr: true },
                    }));
                  }
                  setPasswordModal({ open: false, expenseId: null });
                  toast.success("UTR editing unlocked");
                } else {
                  toast.error("Incorrect password");
                }
              }}
            >
              Confirm
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Send back to Payment Processing modal */}
      <Dialog
        open={sendBackModal.open}
        onOpenChange={() => setSendBackModal({ open: false, id: null })}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send back to Payment Processing</DialogTitle>
          </DialogHeader>
          <div>
            <p>
              Move this record back to Payment Processing? It will be removed
              from Payment Records.
            </p>
          </div>
          <DialogFooter className="mt-4">
            <Button
              variant="outline"
              onClick={() => setSendBackModal({ open: false, id: null })}
              className="cursor-pointer"
              disabled={sendBackLoading}
            >
              Cancel
            </Button>
            <Button
              onClick={sendBackToPaymentProcessing}
              className="cursor-pointer"
              disabled={sendBackLoading}
            >
              {sendBackLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Sending...
                </>
              ) : (
                "Confirm"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Confirm Bank Change modal */}
      <Dialog
        open={confirmBankModal.open}
        onOpenChange={() => setConfirmBankModal({ open: false, recordId: null, newVal: "", oldVal: "", sNo: "" })}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Confirm Bank Update</DialogTitle>
          </DialogHeader>
          <div>
            <p>
              Are you sure you want to update the bank for <b>S.No. {confirmBankModal.sNo}</b> from{" "}
              <b>{confirmBankModal.oldVal || "N/A"}</b> to <b>{confirmBankModal.newVal || "N/A"}</b>?
            </p>
          </div>
          <DialogFooter className="mt-4">
            <Button
              variant="outline"
              onClick={() => setConfirmBankModal({ open: false, recordId: null, newVal: "", oldVal: "", sNo: "" })}
              className="cursor-pointer"
              disabled={confirmBankLoading}
            >
              Cancel
            </Button>
            <Button
              onClick={confirmBankChange}
              className="cursor-pointer"
              disabled={confirmBankLoading}
            >
              {confirmBankLoading ? "Updating..." : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Mark as Advance Payment modal */}
      <Dialog
        open={markAdvanceModal.open}
        onOpenChange={() => setMarkAdvanceModal({ open: false, id: null })}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Mark as Advance Payment</DialogTitle>
          </DialogHeader>
          <div>
            <p>
              Are you sure you want to mark this expense as an advance payment?
            </p>
          </div>
          <DialogFooter className="mt-4">
            <Button
              variant="outline"
              onClick={() => setMarkAdvanceModal({ open: false, id: null })}
              className="cursor-pointer"
              disabled={markAdvanceLoading}
            >
              Cancel
            </Button>
            <Button
              onClick={markAsAdvancePayment}
              className="cursor-pointer"
              disabled={markAdvanceLoading}
            >
              {markAdvanceLoading ? "Marking..." : "Confirm"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirmation modal */}
      <Dialog
        open={deleteModal.open}
        onOpenChange={() => setDeleteModal({ open: false, id: null })}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete Payment Record</DialogTitle>
          </DialogHeader>
          <div>
            <p>
              Are you sure you want to delete this payment record? This action
              cannot be undone.
            </p>
          </div>
          <DialogFooter className="mt-4">
            <Button
              variant="outline"
              onClick={() => setDeleteModal({ open: false, id: null })}
              className="cursor-pointer"
              disabled={deletingId !== null}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deletingId !== null}
              onClick={async () => {
                const id = deleteModal.id;
                if (!id) return;
                setDeletingId(id);
                try {
                  // Mark the record as removed so it doesn't reappear in Payment Processing
                  const { error } = await supabase
                    .from("expense_new")
                    .update({ payment_status: "removed" })
                    .eq("id", id);

                  if (error) throw error;

                  // Remove from local UI list
                  setRecords((prev) => prev.filter((r) => r.id !== id));
                  setFilteredRecords((prev) =>
                    prev.filter((r: any) => r.id !== id)
                  );
                  reloadPageIfFastMode();
                  toast.success("Record removed from Payment Records");
                } catch (err: any) {
                  toast.error("Failed to remove record", {
                    description: err.message,
                  });
                } finally {
                  setDeletingId(null);
                  setDeleteModal({ open: false, id: null });
                }
              }}
              className="cursor-pointer"
            >
              {deletingId !== null ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" /> Deleting...
                </>
              ) : (
                "Delete"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={showTdsExportModal} onOpenChange={setShowTdsExportModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>TDS Calculation Export</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label htmlFor="tds-export-date-mode">Data Filter</Label>
              <Select
                value={tdsExportDateMode}
                onValueChange={(value) =>
                  setTdsExportDateMode(
                    value as
                      | "Date-wise"
                      | "Custom Date Range"
                      | "Monthly"
                  )
                }
              >
                <SelectTrigger id="tds-export-date-mode" className="mt-2 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="Date-wise">Date-wise</SelectItem>
                  <SelectItem value="Custom Date Range">Custom Date Range</SelectItem>
                  <SelectItem value="Monthly">Monthly</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {tdsExportDateMode === "Date-wise" && (
              <div>
                <Label htmlFor="tds-export-date">Paid Date</Label>
                <RecordsMultiSelect
                  id="tds-export-date"
                  placeholder="Select one or more dates"
                  searchPlaceholder="Search paid dates..."
                  searchValue={tdsExportDateSearch}
                  onSearchChange={setTdsExportDateSearch}
                  options={tdsPaidDateOptions.map((date) => ({
                    value: date,
                    label: formatDateForDisplay(date),
                  }))}
                  selected={tdsExportDate}
                  onChange={setTdsExportDate}
                />
              </div>
            )}

            {tdsExportDateMode === "Custom Date Range" && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="tds-export-from">From</Label>
                  <Input
                    id="tds-export-from"
                    type="date"
                    className="mt-2"
                    value={tdsExportStartDate}
                    onChange={(event) => setTdsExportStartDate(event.target.value)}
                  />
                </div>
                <div>
                  <Label htmlFor="tds-export-to">To</Label>
                  <Input
                    id="tds-export-to"
                    type="date"
                    className="mt-2"
                    value={tdsExportEndDate}
                    onChange={(event) => setTdsExportEndDate(event.target.value)}
                  />
                </div>
              </div>
            )}

            {tdsExportDateMode === "Monthly" && (
              <div>
                <Label htmlFor="tds-export-month">Month</Label>
                <Select
                  value={tdsExportMonth || undefined}
                  onValueChange={setTdsExportMonth}
                >
                  <SelectTrigger id="tds-export-month" className="mt-2 w-full">
                    <SelectValue placeholder="Select month" />
                  </SelectTrigger>
                  <SelectContent>
                    {tdsPaidMonthOptions.map((month) => (
                      <SelectItem key={month.value} value={month.value}>
                        {month.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Dates use Paid Date. The export lists each matching Vendor
              ID and New Code combination once.
            </p>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowTdsExportModal(false)}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button onClick={handleTdsExportNext} className="cursor-pointer">
              Next
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Export Modal - Bank Type Selection */}
      <Dialog open={showExportModal} onOpenChange={setShowExportModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Select Records to Export</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center space-x-2">
              <Checkbox
                id="export-all-records"
                checked={exportBankType === "ALL_RECORDS"}
                onCheckedChange={(checked) =>
                  setExportBankType(checked ? "ALL_RECORDS" : "")
                }
              />
              <label htmlFor="export-all-records" className="text-sm font-medium cursor-pointer">
                All Records
              </label>
            </div>
            <div className="flex items-center space-x-2">
              <Checkbox
                id="export-ng"
                checked={exportBankType === "NGIDFC Current"}
                onCheckedChange={(checked) =>
                  setExportBankType(checked ? "NGIDFC Current" : "")
                }
              />
              <label htmlFor="export-ng" className="text-sm font-medium cursor-pointer">
                NG Records (NGIDFC Current)
              </label>
            </div>
            <div className="flex items-center space-x-2">
              <Checkbox
                id="export-fc"
                checked={exportBankType === "FCIDFC Current"}
                onCheckedChange={(checked) =>
                  setExportBankType(checked ? "FCIDFC Current" : "")
                }
              />
              <label htmlFor="export-fc" className="text-sm font-medium cursor-pointer">
                FC Records (FCIDFC Current)
              </label>
            </div>
            <div className="flex items-center space-x-2">
              <Checkbox
                id="export-kotak"
                checked={exportBankType === "KOTAK"}
                onCheckedChange={(checked) =>
                  setExportBankType(checked ? "KOTAK" : "")
                }
              />
              <label htmlFor="export-kotak" className="text-sm font-medium cursor-pointer">
                KOTAK Records
              </label>
            </div>
            <div className="flex items-center space-x-2">
              <Checkbox
                id="export-no-bank"
                checked={exportBankType === "NO_BANK"}
                onCheckedChange={(checked) =>
                  setExportBankType(checked ? "NO_BANK" : "")
                }
              />
              <label htmlFor="export-no-bank" className="text-sm font-medium cursor-pointer">
                No Bank Records (Not paid by bank)
              </label>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowExportModal(false)}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                setShowExportModal(false);
                if (exportBankType === "ALL_RECORDS") {
                  setExportDateFilters({
                    expenseDateMode: "All Dates",
                    expenseStartDate: "",
                    expenseEndDate: "",
                    paidDateMode: "All Dates",
                    paidStartDate: "",
                    paidEndDate: "",
                  });
                  setShowFormatModal(true);
                  return;
                }
                setShowExportDateModal(true);
              }}
              disabled={
                !exportBankType ||
                (activeTab === "all" && exportBankType !== "ALL_RECORDS") ||
                (activeTab === "ngidfc" && exportBankType !== "NGIDFC Current") ||
                (activeTab === "fcidfc" && exportBankType !== "FCIDFC Current") ||
                (activeTab === "kotak" && exportBankType !== "KOTAK")
              }
              className="cursor-pointer"
            >
              Next
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Export Date Selection Modal */}
      <Dialog open={showExportDateModal} onOpenChange={setShowExportDateModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Select Date Range</DialogTitle>
          </DialogHeader>
          <div className="space-y-6">
            <div className="space-y-2">
              <Label htmlFor="export-expense-date-mode">Date of Expense</Label>
              <Select
                value={exportDateFilters.expenseDateMode}
                onValueChange={(mode) => {
                  setExportDateFilters((prev) => {
                    if (mode === "Single Date") {
                      return {
                        ...prev,
                        expenseDateMode: mode,
                        expenseStartDate: prev.expenseStartDate || "",
                        expenseEndDate: prev.expenseStartDate || "",
                      };
                    }
                    if (mode === "Custom Date") {
                      return {
                        ...prev,
                        expenseDateMode: mode,
                      };
                    }
                    return {
                      ...prev,
                      expenseDateMode: mode,
                      expenseStartDate: "",
                      expenseEndDate: "",
                    };
                  });
                }}
              >
                <SelectTrigger
                  id="export-expense-date-mode"
                  className="mt-2 w-full"
                >
                  <SelectValue placeholder="All Dates" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All Dates">All Dates</SelectItem>
                  <SelectItem value="Single Date">Single Date</SelectItem>
                  <SelectItem value="Custom Date">Custom Date</SelectItem>
                </SelectContent>
              </Select>

              <div className="mt-3">
                {exportDateFilters.expenseDateMode === "Single Date" ? (
                  <>
                    <Label htmlFor="export-expense-date">Select Date</Label>
                    <Select
                      value={exportDateFilters.expenseStartDate || undefined}
                      onValueChange={(date) =>
                        setExportDateFilters((prev) => ({
                          ...prev,
                          expenseStartDate: date,
                          expenseEndDate: date,
                        }))
                      }
                    >
                      <SelectTrigger
                        id="export-expense-date"
                        className="mt-2 w-full"
                      >
                        <SelectValue placeholder="Select Date" />
                      </SelectTrigger>
                      <SelectContent>
                        {expenseDateOptions.map((date) => (
                          <SelectItem key={date} value={date}>
                            {formatDateForDisplay(date)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </>
                ) : exportDateFilters.expenseDateMode === "Custom Date" ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="export-expense-from">From</Label>
                      <Input
                        id="export-expense-from"
                        type="date"
                        className="mt-2"
                        value={exportDateFilters.expenseStartDate}
                        onChange={(e) =>
                          setExportDateFilters((prev) => ({
                            ...prev,
                            expenseStartDate: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="export-expense-to">To</Label>
                      <Input
                        id="export-expense-to"
                        type="date"
                        className="mt-2"
                        value={exportDateFilters.expenseEndDate}
                        onChange={(e) =>
                          setExportDateFilters((prev) => ({
                            ...prev,
                            expenseEndDate: e.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="export-paid-date-mode">Paid Date</Label>
              <Select
                value={exportDateFilters.paidDateMode}
                onValueChange={(mode) => {
                  setExportDateFilters((prev) => {
                    if (mode === "Single Date") {
                      return {
                        ...prev,
                        paidDateMode: mode,
                        paidStartDate: prev.paidStartDate || "",
                        paidEndDate: prev.paidStartDate || "",
                      };
                    }
                    if (mode === "Custom Date") {
                      return {
                        ...prev,
                        paidDateMode: mode,
                      };
                    }
                    return {
                      ...prev,
                      paidDateMode: mode,
                      paidStartDate: "",
                      paidEndDate: "",
                    };
                  });
                }}
              >
                <SelectTrigger
                  id="export-paid-date-mode"
                  className="mt-2 w-full"
                >
                  <SelectValue placeholder="All Dates" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All Dates">All Dates</SelectItem>
                  <SelectItem value="Single Date">Single Date</SelectItem>
                  <SelectItem value="Custom Date">Custom Date</SelectItem>
                </SelectContent>
              </Select>

              <div className="mt-3">
                {exportDateFilters.paidDateMode === "Single Date" ? (
                  <>
                    <Label htmlFor="export-paid-date">Select Date</Label>
                    <Select
                      value={exportDateFilters.paidStartDate || undefined}
                      onValueChange={(date) =>
                        setExportDateFilters((prev) => ({
                          ...prev,
                          paidStartDate: date,
                          paidEndDate: date,
                        }))
                      }
                    >
                      <SelectTrigger
                        id="export-paid-date"
                        className="mt-2 w-full"
                      >
                        <SelectValue placeholder="Select Date" />
                      </SelectTrigger>
                      <SelectContent>
                        {paidDateOptions.map((date) => (
                          <SelectItem key={date} value={date}>
                            {formatDateForDisplay(date)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </>
                ) : exportDateFilters.paidDateMode === "Custom Date" ? (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <Label htmlFor="export-paid-from">From</Label>
                      <Input
                        id="export-paid-from"
                        type="date"
                        className="mt-2"
                        value={exportDateFilters.paidStartDate}
                        onChange={(e) =>
                          setExportDateFilters((prev) => ({
                            ...prev,
                            paidStartDate: e.target.value,
                          }))
                        }
                      />
                    </div>
                    <div>
                      <Label htmlFor="export-paid-to">To</Label>
                      <Input
                        id="export-paid-to"
                        type="date"
                        className="mt-2"
                        value={exportDateFilters.paidEndDate}
                        onChange={(e) =>
                          setExportDateFilters((prev) => ({
                            ...prev,
                            paidEndDate: e.target.value,
                          }))
                        }
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowExportDateModal(false);
                setShowExportModal(true);
              }}
              className="cursor-pointer"
            >
              Back
            </Button>
            <Button
              variant="outline"
              onClick={() => setShowExportDateModal(false)}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              onClick={handleExportDateNext}
              className="cursor-pointer"
            >
              Next
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Quick Weekly/Monthly Export Modal */}
      <Dialog open={showQuickExportModal} onOpenChange={setShowQuickExportModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Weekly / Monthly Export</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div>
              <Label id="quick-export-type-label">Export Type</Label>
              <RadioGroup
                aria-labelledby="quick-export-type-label"
                className="mt-3 flex flex-wrap gap-x-6 gap-y-3"
                value={quickExportMode}
                onValueChange={(v) => setQuickExportMode(v as "weekly" | "monthly")}
              >
                <div className="flex items-center space-x-2">
                  <RadioGroupItem id="weekly-export" value="weekly" />
                  <Label htmlFor="weekly-export" className="text-sm cursor-pointer">
                    Weekly Export
                  </Label>
                </div>
                <div className="flex items-center space-x-2">
                  <RadioGroupItem id="monthly-export" value="monthly" />
                  <Label htmlFor="monthly-export" className="text-sm cursor-pointer">
                    Monthly Export
                  </Label>
                </div>
              </RadioGroup>
            </div>
            <div>
              <Label htmlFor="quick-export-location">Project of Expense (Date of Expense)</Label>
              <Select
                value={quickExportLocation}
                onValueChange={setQuickExportLocation}
              >
                <SelectTrigger
                  id="quick-export-location"
                  className="mt-2 w-full"
                >
                  <SelectValue placeholder="All Projects" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="All Locations">All Projects</SelectItem>
                  {quickExportLocationOptions.map((location) => (
                    <SelectItem key={location} value={location}>
                      {location}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label htmlFor="quick-export-period">
                {quickExportMode === "monthly"
                  ? "Month (Date of Expense)"
                  : "Week (Date of Expense)"}
              </Label>
              {quickExportMode === "weekly" ? (
                <Select
                  value={quickExportDate || undefined}
                  onValueChange={setQuickExportDate}
                >
                  <SelectTrigger
                    id="quick-export-period"
                    className="mt-2 w-full"
                  >
                    <SelectValue placeholder="Select week" />
                  </SelectTrigger>
                  <SelectContent>
                    {weeklyExpenseOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Select
                  value={quickExportDate || undefined}
                  onValueChange={setQuickExportDate}
                >
                  <SelectTrigger
                    id="quick-export-period"
                    className="mt-2 w-full"
                  >
                    <SelectValue placeholder="Select month" />
                  </SelectTrigger>
                  <SelectContent>
                    {monthlyExpenseOptions.map((opt) => (
                      <SelectItem key={opt.value} value={opt.value}>
                        {opt.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                {quickExportMode === "weekly"
                  ? "Select the week (based on Date of Expense) whose records you want to export."
                  : "Select the month (based on Date of Expense) whose records you want to export."}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShowQuickExportModal(false)}
              className="cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              onClick={handleQuickExportConfirm}
              disabled={!quickExportDate}
              className="cursor-pointer"
            >
              Next
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Format Selection Modal */}
      <Dialog open={showFormatModal} onOpenChange={setShowFormatModal}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Select Export Format</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Choose the format for your export file:
            </p>
          </div>
          <DialogFooter>
            <Button
              onClick={handleExportCSV}
              className="cursor-pointer"
            >
              Export as CSV
            </Button>
            <Button
              onClick={handleExportXLSX}
              className="cursor-pointer"
            >
              Export as XLSX
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

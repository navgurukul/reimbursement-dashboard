"use client";

import { useEffect, useState, useRef } from "react";
import { useRouter, useParams, useSearchParams } from "next/navigation";
import { useOrgStore } from "@/store/useOrgStore";
import {
  orgSettings,
  expenses,
  ReceiptInfo,
  ExpenseEvent,
  expenseEvents,
  profiles,
} from "@/lib/db";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { PageHeader } from "@/components/page-header";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ArrowLeft,
  CalendarIcon,
  Save,
  Upload,
  Trash2,
  Info,
  FileText,
  Plus,
} from "lucide-react";
import { Spinner } from "@/components/ui/spinner";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuthStore } from "@/store/useAuthStore";
import { organizations, expenseHistory, voucherAttachments } from "@/lib/db";
import { defaultExpenseColumns } from "@/lib/defaults";
import { Switch } from "@/components/ui/switch";
import VoucherForm from "./VoucherForm";
import { mergeReceiptsToPdf } from "@/lib/receipt-pdf-utils";
import SignaturePad from "@/components/SignatureCanvas";
import supabase from "@/lib/supabase";
import { parseLeaveDuration, cleanExpiredLeaveProfiles } from "@/lib/leave-status";
import {
  getUserSignatureUrl,
  saveUserSignature,
  uploadSignature,
} from "@/lib/utils";

import { sendExpenseNotification } from "@/lib/notify";
interface Column {
  key: string;
  label: string;
  type: string;
  required?: boolean;
  visible?: boolean;
  options?: Array<string | { value: string; label: string; display_name?: string; leave_duration?: string }>;
}

interface ExpenseData {
  org_id: string;
  user_id: string;
  expense_type: string;
  amount: number;
  date: string;
  status: "submitted" | "approved" | "rejected";
  receipt: ReceiptInfo | null;
  custom_fields: Record<string, any>;
  approver_id?: string;
  event_id?: string | null;
  signature_url?: string;
  unique_id?: string;
  expense_credit_person?: string | null;
}

interface ExpenseItemData {
  expense_type: string;
  amount: number;
  date: string;
  description: string;
  purpose_of_expense?: string;
  expense_credit_person?: string;
  [key: string]: string | number | string[] | undefined;
}

interface BankDetailRecord {
  id: number;
  account_holder: string | null;
  email: string | null;
  unique_id: string | null;
  bank_name?: string | null;
  account_number?: string | null;
  ifsc_code?: string | null;
  advance_unique_id?: string | null;
  direct_payment?: boolean | null;
  bankDetails?: { advanceUniqueId?: string | null } | null;
}

interface DuplicateCheckInput {
  expenseType: string;
  location: string;
  amount: number;
  receiptFile?: File | null;
  receiptHash?: string | null;
  voucherFile?: File | null;
  voucherHash?: string | null;
  isVoucher?: boolean;
  voucherYourName?: string;
  voucherPurpose?: string;
  voucherCreditPerson?: string;
  sourceLabel?: string;
}

interface DuplicateMatchDetails {
  matchedExpenseId: string;
  expenseType: string;
  location: string;
  amount: number;
  date: string;
  matchedReceiptFile?: string | null;
  matchedVoucherFile?: string | null;
  matchedSource?: string;
  triggeringEntry?: string;
  matchedBy?: "Receipt" | "Voucher Attachment" | "Voucher Details";
}

export default function NewExpensePage() {
  const router = useRouter();
  const params = useParams();
  const searchParams = useSearchParams();
  const eventIdFromQuery = searchParams.get("eventId");

  const { organization, userRole } = useOrgStore();
  const { user, profile } = useAuthStore();
  const orgId = organization?.id!;
  const slug = params.slug as string;

  const [isMounted, setIsMounted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const creatorSigRef = useRef<HTMLDivElement | null>(null);
  const [creatorHighlight, setCreatorHighlight] = useState(false);

  const scrollToCreatorSignature = () => {
    try {
      if (creatorSigRef.current) {
        creatorSigRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
        setCreatorHighlight(true);
        setTimeout(() => setCreatorHighlight(false), 3000);
      }
    } catch (e) {
      console.error("Scroll to creator signature failed:", e);
    }
  };

  const [oooModalOpen, setOooModalOpen] = useState(false);
  const [oooApproverName, setOooApproverName] = useState("");
  const [oooLeaveDuration, setOooLeaveDuration] = useState("");

  const [columns, setColumns] = useState<Column[]>([]);
  const [formData, setFormData] = useState<Record<string, any>>({
    event_id: eventIdFromQuery || "",
  });

  const [events, setEvents] = useState<ExpenseEvent[]>([]);
  const [selectedEvent, setSelectedEvent] = useState<ExpenseEvent | null>(null);

  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  const [receiptPreview, setReceiptPreview] = useState<string | null>(null);
  const [receiptFiles, setReceiptFiles] = useState<Record<number, File | null>>(
    {}
  );
  const [receiptPreviews, setReceiptPreviews] = useState<
    Record<number, string | null>
  >({});
  const [isReceiptProcessing, setIsReceiptProcessing] = useState(false);
  const [receiptProcessingMap, setReceiptProcessingMap] = useState<
    Record<number, boolean>
  >({});
  const [receiptPageImages, setReceiptPageImages] = useState<string[]>([]);
  const [receiptPageImagesMap, setReceiptPageImagesMap] = useState<
    Record<number, string[]>
  >({});
  const [previewPdfModal, setPreviewPdfModal] = useState<{
    open: boolean;
    url: string;
    title: string;
    pageImages?: string[];
  }>({
    open: false,
    url: "",
    title: "",
    pageImages: [],
  });

  const [voucherModalOpen, setVoucherModalOpen] = useState(false);
  const [voucherModalOpenMap, setVoucherModalOpenMap] = useState<
    Record<number, boolean>
  >({});

  const formatDateInput = (date: Date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  };

  const getAllowedMonthBounds = () => {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { start: formatDateInput(start), end: formatDateInput(end) };
  };

  const getDateBounds = (event: ExpenseEvent | null) => {
    const { start, end } = getAllowedMonthBounds();
    let min = start;
    let max = end;

    if (event) {
      const eventStart = event.start_date.split("T")[0];
      const eventEnd = event.end_date.split("T")[0];
      if (eventStart > min) min = eventStart;
      if (eventEnd < max) max = eventEnd;
    }

    return { min, max };
  };

  const dateBounds = getDateBounds(selectedEvent);

  const isDirectPaymentValue = (value: string | number | boolean | string[]) =>
    String(value ?? "")
      .trim()
      .toLowerCase() === "direct payment";

  const isDirectPayment = isDirectPaymentValue(formData.unique_id || "");

  // Separate signature states for expense and voucher
  const [expenseSignature, setExpenseSignature] = useState<string | undefined>(
    undefined
  );

  const [savedUserSignature, setSavedUserSignature] = useState<string | null>(
    null
  );
  const [loadingSignature, setLoadingSignature] = useState(true);

  const [expenseItems, setExpenseItems] = useState<number[]>([]);
  const [expenseItemsData, setExpenseItemsData] = useState<
    Record<number, ExpenseItemData>
  >({});
  const [voucherAttachmentsMap, setVoucherAttachmentsMap] = useState<
    Record<number, File | null>
  >({});

  // voucherDataMap
  const [voucherDataMap, setVoucherDataMap] = useState<Record<number, any>>({});

  // Location options from settings
  const [locationOptions, setLocationOptions] = useState<string[]>([]);

  // Location of expense → approver mapping (from org settings); used to auto-fill approver and second approver
  const [locationApproverMapping, setLocationApproverMapping] = useState<
    {
      location: string | string[];
      expense_type?: string | string[];
      approver_name?: string | string[];
      second_approver_name?: string | string[];
      approver_id?: string | string[];
      second_approver_id?: string | string[];
      enabled?: boolean;
      approver_enabled?: boolean;
      second_approver_enabled?: boolean;
    }[]
  >([]);

  // Expense type → approver mapping (from org settings); used to auto-fill approver and second approver
  const [expenseTypeApproverMapping, setExpenseTypeApproverMapping] = useState<
    {
      expense_type: string | string[];
      approver_name?: string | string[];
      second_approver_name?: string | string[];
      approver_id?: string | string[];
      second_approver_id?: string | string[];
      enabled?: boolean;
      approver_enabled?: boolean;
      second_approver_enabled?: boolean;
    }[]
  >([]);

  // Payment Unique ID helpers
  const [uniqueIdModalOpen, setUniqueIdModalOpen] = useState(false);
  const [bankSearchQuery, setBankSearchQuery] = useState("");
  const [bankSearchResults, setBankSearchResults] = useState<
    BankDetailRecord[]
  >([]);
  const [bankSearchLoading, setBankSearchLoading] = useState(false);
  const [bankSearchError, setBankSearchError] = useState<string | null>(null);
  const [selectedUniqueIdUser, setSelectedUniqueIdUser] =
    useState<BankDetailRecord | null>(null);
  const [prefilledUniqueId, setPrefilledUniqueId] = useState<string | null>(
    null
  );
  const [uniqueIdUnavailable, setUniqueIdUnavailable] = useState(false);
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false);
  const [duplicateMatchDetails, setDuplicateMatchDetails] =
    useState<DuplicateMatchDetails[]>([]);
  const [searchQueries, setSearchQueries] = useState<Record<string, string>>({});

  const handleSearchChange = (key: string, value: string) => {
    setSearchQueries((prev) => ({ ...prev, [key]: value }));
  };
  const uploadFileHashCacheRef = useRef<Map<string, Promise<string | null>>>(
    new Map()
  );
  const storedReceiptHashCacheRef = useRef<Map<string, Promise<string | null>>>(
    new Map()
  );
  const storedVoucherHashCacheRef = useRef<Map<string, Promise<string | null>>>(
    new Map()
  );

  const getDefaultValueByType = (type: string) => {
    switch (type) {
      case "text":
      case "textarea":
      case "dropdown":
      case "radio":
        return "";
      case "checkbox":
        return [];
      case "number":
        return 0;
      case "date":
        return new Date().toISOString().split("T")[0];
      default:
        return "";
    }
  };

  const addItem = () => {
    const newId = Date.now();

    const customFieldValues: Record<string, any> = {};
    customFields.forEach((col) => {
      customFieldValues[col.label] = getDefaultValueByType(col.type);
    });

    setExpenseItems((prev) => [...prev, newId]);
    setExpenseItemsData((prev) => ({
      ...prev,
      [newId]: {
        expense_type: "",
        amount: 0,
        // date: new Date().toISOString().split("T")[0],
        date: new Date().toISOString().split("T")[0],
        description: "",
        purpose_of_expense: "",
        unique_id: formData.unique_id || "",
        expense_credit_person: "",
        ...customFieldValues, // ✅ Add label-based custom fields
      },
    }));
  };

  const deleteItem = (id: number) => {
    setExpenseItems((prev) => prev.filter((item) => item !== id));
    setExpenseItemsData((prev) => {
      const newData = { ...prev };
      delete newData[id];
      return newData;
    });
    // Clean up voucher modal state
    setVoucherModalOpenMap((prev) => {
      const newMap = { ...prev };
      delete newMap[id];
      return newMap;
    });
    // Clean up receipt files
    setReceiptFiles((prev) => {
      const newFiles = { ...prev };
      delete newFiles[id];
      return newFiles;
    });
    setReceiptPreviews((prev) => {
      const newPreviews = { ...prev };
      delete newPreviews[id];
      return newPreviews;
    });
  };

  // Handler for expense items - separate from main form
  const handleExpenseItemChange = (
    itemId: number,
    key: keyof ExpenseItemData,
    value: string | number | string[]
  ) => {
    const shouldResetApprovers = key === "location" || key === "expense_type";

    // Clear this item's "required" error once the field has a value
    if (String(value ?? "").trim() !== "") {
      setErrors((prevErrors) => {
        const errorKey = `${key}-${itemId}`;
        if (!prevErrors[errorKey]) return prevErrors;
        const updatedErrors = { ...prevErrors };
        delete updatedErrors[errorKey];
        return updatedErrors;
      });
    }

    setExpenseItemsData((prev) => ({
      ...prev,
      [itemId]: {
        ...prev[itemId],
        [key]: value,
        ...(shouldResetApprovers
          ? { approver: "", second_approver_id: "" }
          : {}),
      },
    }));

    // If "date" field is changed, also update voucherDataMap
    if (key === "date") {
      setVoucherDataMap((prev) => ({
        ...prev,
        [itemId]: {
          ...prev[itemId],
          date: value,
        },
      }));
    }

    // If "amount" field is changed, also update voucherDataMap
    if (key === "amount") {
      setVoucherDataMap((prev) => ({
        ...prev,
        [itemId]: {
          ...prev[itemId],
          voucherAmount: value,
        },
      }));
    }
  };

  const getExpenseItemValue = (
    itemId: number,
    key: keyof ExpenseItemData
  ): string | number | string[] => {
    const value = expenseItemsData[itemId]?.[key];
    if (
      value === undefined ||
      value === null ||
      (key === "amount" && (value === 0 || isNaN(Number(value))))
    ) {
      return "";
    }
    return value;
  };
  // Add these utility functions for error handling and UX improvements
  const scrollToFirstError = (errors: Record<string, string>) => {
    const firstErrorField = Object.keys(errors)[0];
    if (firstErrorField) {
      // Try to find the element by ID first, then by name attribute
      const element =
        document.getElementById(firstErrorField) ||
        document.querySelector(`[name="${firstErrorField}"]`) ||
        document.querySelector(`input[id="${firstErrorField}"]`) ||
        document.querySelector(`select[id="${firstErrorField}"]`) ||
        document.querySelector(`textarea[id="${firstErrorField}"]`);

      if (element) {
        // Scroll to the element with some offset for better visibility
        element.scrollIntoView({
          behavior: "smooth",
          block: "center",
          inline: "nearest",
        });

        // Focus the element after a small delay to ensure scroll is complete
        setTimeout(() => {
          (element as HTMLElement).focus();
        }, 300);
      }
    }
  };

  const showErrorSummary = (errors: Record<string, string>) => {
    const firstErrorKey = Object.keys(errors)[0];
    const firstErrorMessage = firstErrorKey ? errors[firstErrorKey] : undefined;

    toast.error("Please fill in the required fields", {
      duration: 4000,
      description: firstErrorMessage,
    });
  };

  useEffect(() => {
    setIsMounted(true);
  }, []);

  // Load the user's saved signature if it exists
  useEffect(() => {
    // Fetch user's saved signature if it exists
    async function fetchUserSignature() {
      if (!user?.id) return;

      try {
        setLoadingSignature(true);

        const { url, error } = await getUserSignatureUrl(user.id);

        if (error) {
          console.error("Error fetching signature:", error);
          return;
        }

        if (url) {
          setSavedUserSignature(url);

          // If no current expense signature is set, use the saved one
          if (!formData.expense_signature_data_url) {
            setExpenseSignature(url);
            setFormData((prev) => ({
              ...prev,
              expense_signature_data_url: url,
              expense_signature_preview: url,
            }));
          }
        } else {
        }
      } catch (error) {
        console.error("Error in fetchUserSignature:", error);
      } finally {
        setLoadingSignature(false);
      }
    }

    fetchUserSignature();
  }, [user?.id]);

  // Fetch available expense events
  useEffect(() => {
    if (!orgId || !user) return;

    const fetchEvents = async () => {
      try {
        // Use the new function that considers user role when fetching events
        const { data, error } = await expenseEvents.getAvailableEvents(
          orgId,
          user.id,
          userRole || "member" // Default to member if userRole is undefined
        );

        if (error) throw error;

        // Filter to only show "submitted" status events for regular members
        // Admins/owners will see events with both "draft" and "submitted" status
        const availableEvents = (data || []).filter((event) => {
          if (userRole === "admin" || userRole === "owner") {
            // Admins and owners can see events with any status
            return true;
          } else {
            // Regular members can see:
            // - Their own events with any status
            // - Events created by others only if they have "submitted" status
            return event.user_id === user.id || event.status === "submitted";
          }
        });

        setEvents(availableEvents);

        // If we have an eventId from the URL and it exists in available events, select it
        if (eventIdFromQuery) {
          const event = availableEvents.find(
            (event) => event.id === eventIdFromQuery
          );
          if (event) {
            setSelectedEvent(event);
            handleInputChange("event_id", eventIdFromQuery);
          }
        }
      } catch (error: any) {
        console.error("Failed to load events:", error);
      }
    };

    fetchEvents();
  }, [orgId, user, eventIdFromQuery, userRole]);

  useEffect(() => {
    async function fetchData() {
      if (!orgId) return;

      try {
        const { data: settings, error: settingsError } =
          await orgSettings.getByOrgId(orgId);

        if (settingsError) {
          toast.error("Failed to load organization settings");
          return;
        }

        // Fetch organization members
        const { data: membersData } =
          await organizations.getOrganizationMembers(orgId);

        let approverOptions: Array<{ value: string; label: string; display_name?: string }> = [];

        if (membersData) {
          // Filter to get only approvers (owners, admins, managers)
          const approvers = membersData.filter((member) =>
            ["owner", "admin", "manager"].includes(member.role)
          );

          // Fetch profiles for approvers
          const { data: profilesData } = await profiles.getByIds(
            approvers.map((approver) => approver.user_id)
          );

          // Auto-clean expired leave in DB
          const expiredIds = await cleanExpiredLeaveProfiles(profilesData || []);

          // Create a map of user_id to full_name or email
          const approverNames = new Map(
            profilesData?.map((profile) => [
              profile.user_id,
              profile.full_name || profile.email,
            ]) || []
          );

          const approverDisplayNames = new Map(
            profilesData?.map((profile) => {
              const isExpired = expiredIds.includes(profile.id) || expiredIds.includes(profile.user_id);
              const parsed = parseLeaveDuration(profile.leave_duration, profile.updated_at);
              const isActive = !isExpired && parsed.isActive && !parsed.isExpired;
              return [
                profile.user_id,
                isActive ? profile.display_name : undefined,
              ];
            }) || []
          );

          const approverLeaveDurations = new Map(
            profilesData?.map((profile) => {
              const isExpired = expiredIds.includes(profile.id) || expiredIds.includes(profile.user_id);
              const parsed = parseLeaveDuration(profile.leave_duration, profile.updated_at);
              const isActive = !isExpired && parsed.isActive && !parsed.isExpired;
              return [
                profile.user_id,
                isActive ? parsed.label : undefined,
              ];
            }) || []
          );

          // Create approver options
          approverOptions = approvers.map((approver) => ({
            value: approver.user_id,
            label: approverNames.get(approver.user_id) || approver.user_id,
            display_name: approverDisplayNames.get(approver.user_id),
            leave_duration: approverLeaveDurations.get(approver.user_id) || undefined,
          }));
        }

        if (settings) {
          if (
            settings.expense_type_approver_mapping &&
            Array.isArray(settings.expense_type_approver_mapping)
          ) {
            setExpenseTypeApproverMapping(settings.expense_type_approver_mapping);
          }
          if (
            settings.location_approver_mapping &&
            Array.isArray(settings.location_approver_mapping)
          ) {
            setLocationApproverMapping(
              settings.location_approver_mapping
            );
          }
          const columnsToUse =
            settings.expense_columns && settings.expense_columns.length > 0
              ? settings.expense_columns
              : defaultExpenseColumns;

          // Process the columns to filter out self-approval and add approver options
          const processedColumns = columnsToUse.map((col: Column) => {
            if (col.key === "approver") {
              return {
                ...col,
                options: approverOptions.filter(
                  (option) => option.value !== user?.id
                ),
              };
            }
            return col;
          });

          setColumns(processedColumns);

          // Extract location options from settings
          const locationColumn = columnsToUse.find(
            (col: Column) => col.key === "location"
          );
          if (locationColumn && locationColumn.options) {
            const options = locationColumn.options;
            if (Array.isArray(options) && options.length > 0) {
              if (typeof options[0] === "object") {
                // Convert array of objects to array of strings
                setLocationOptions(
                  (options as Array<{ value: string; label: string }>).map(
                    (opt) => opt.label || opt.value
                  )
                );
              } else {
                // It's already a string array
                setLocationOptions(options as string[]);
              }
            }
          }

          const initialData: Record<string, any> = {};
          processedColumns.forEach((col: any) => {
            if (col.visible) {
              initialData[col.key] = "";
            }
          });

          initialData.date = new Date().toISOString().split("T")[0];
          initialData.event_id = eventIdFromQuery || "";
          initialData.unique_id = "";
          initialData.approver_name = "";
          initialData.second_approver_id = "";
          initialData.second_approver_name = "";
          setFormData((prev) => ({ ...initialData, ...prev }));
        } else {
          // Process default columns with approver options
          const processedDefaultColumns = defaultExpenseColumns.map((col) => {
            if (col.key === "approver") {
              return {
                ...col,
                options: approverOptions.filter(
                  (option) => option.value !== user?.id
                ),
              };
            }
            return col;
          });

          setColumns(processedDefaultColumns);

          const initialData: Record<string, any> = {};
          processedDefaultColumns.forEach((col) => {
            if (col.visible) {
              initialData[col.key] = "";
            }
          });
          initialData.date = new Date().toISOString().split("T")[0];
          initialData.event_id = eventIdFromQuery || "";
          initialData.unique_id = "";
          initialData.approver_name = "";
          initialData.second_approver_id = "";
          initialData.second_approver_name = "";
          setFormData((prev) => ({ ...initialData, ...prev }));
        }
      } catch (error) {
        console.error("Error fetching data:", error);
        toast.error("An unexpected error occurred");
      } finally {
        setLoading(false);
      }
    }

    fetchData();
  }, [orgId, eventIdFromQuery, user]);

  // Auto-fill approver fields when expense type/location mapping changes
  useEffect(() => {
    const selectedLocation =
      typeof formData.location === "string" ? formData.location : "";
    const selectedExpenseType =
      typeof formData.expense_type === "string" ? formData.expense_type : "";

    if (!selectedLocation && !selectedExpenseType) return;

    const mappedApprovers = getLocationSpecificApproverOptions(
      "approver",
      selectedLocation,
      selectedExpenseType
    );
    const mappedSecondApprovers = getLocationSpecificApproverOptions(
      "second_approver_id",
      selectedLocation,
      selectedExpenseType
    );

    const currentApproverValid = mappedApprovers.some(
      (opt) => opt.value === formData.approver
    );
    const nextApprover = currentApproverValid
      ? formData.approver
      : mappedApprovers[0]?.value || "";
    const nextApproverName =
      mappedApprovers.find((opt) => opt.value === nextApprover)?.label || "";

    const currentSecondValid = mappedSecondApprovers.some(
      (opt) => opt.value === formData.second_approver_id
    );
    const nextSecondId = currentSecondValid
      ? formData.second_approver_id
      : mappedSecondApprovers[0]?.value || "";
    const nextSecondName =
      mappedSecondApprovers.find((opt) => opt.value === nextSecondId)?.label || "";

    setFormData((prev) => {
      if (
        prev.approver === nextApprover &&
        prev.approver_name === nextApproverName &&
        prev.second_approver_id === nextSecondId &&
        prev.second_approver_name === nextSecondName
      ) {
        return prev;
      }
      return {
        ...prev,
        approver: nextApprover,
        approver_name: nextApproverName,
        second_approver_id: nextSecondId,
        second_approver_name: nextSecondName,
      };
    });
  }, [
    formData.location,
    formData.expense_type,
    locationApproverMapping,
    expenseTypeApproverMapping,
    columns,
  ]);

  useEffect(() => {
    if (!expenseItems.length) return;

    setExpenseItemsData((prev) => {
      let changed = false;
      const next = { ...prev };

      expenseItems.forEach((itemId) => {
        const item = prev[itemId];
        if (!item) return;

        const itemLocation =
          typeof item.location === "string" ? item.location : "";
        const itemExpenseType =
          typeof item.expense_type === "string" ? item.expense_type : "";

        if (!itemLocation && !itemExpenseType) return;

        const mappedApprovers = getLocationSpecificApproverOptions(
          "approver",
          itemLocation,
          itemExpenseType
        );
        const mappedSecondApprovers = getLocationSpecificApproverOptions(
          "second_approver_id",
          itemLocation,
          itemExpenseType
        );

        const currentApproverValid = mappedApprovers.some(
          (opt) => opt.value === item.approver
        );
        const nextApprover = currentApproverValid
          ? item.approver
          : mappedApprovers[0]?.value || "";

        const currentSecondValid = mappedSecondApprovers.some(
          (opt) => opt.value === item.second_approver_id
        );
        const nextSecond = currentSecondValid
          ? item.second_approver_id
          : mappedSecondApprovers[0]?.value || "";

        if (
          item.approver !== nextApprover ||
          item.second_approver_id !== nextSecond
        ) {
          changed = true;
          next[itemId] = {
            ...item,
            approver: nextApprover,
            second_approver_id: nextSecond,
          };
        }
      });

      return changed ? next : prev;
    });
  }, [
    expenseItems,
    expenseItemsData,
    locationApproverMapping,
    expenseTypeApproverMapping,
    columns,
  ]);

  const prevApproversRef = useRef<{
    main: string;
    mainSecond: string;
    items: Record<number, { approver: string; second: string }>;
  }>({ main: "", mainSecond: "", items: {} });

  useEffect(() => {
    const approverCol = columns.find(c => c.key === "approver");
    if (!approverCol || !approverCol.options) return;

    const checkAndAlert = (currentId: string, prevId: string) => {
      if (currentId && currentId !== prevId) {
        const opt = (approverCol.options as any[]).find((o) => o.value === currentId);
        if (opt && opt.display_name === "OOO") {
          setOooApproverName(opt.label || currentId);
          setOooLeaveDuration(opt.leave_duration || "");
          setOooModalOpen(true);
          return true;
        }
      }
      return false;
    };

    let alerted = false;

    if (!alerted && checkAndAlert(formData.approver as string, prevApproversRef.current.main)) {
      alerted = true;
    }
    const hasVisibleSecondApprover = columns.some(c => c.key === "second_approver_id" && c.visible);
    if (hasVisibleSecondApprover && !alerted && checkAndAlert(formData.second_approver_id as string, prevApproversRef.current.mainSecond)) {
      alerted = true;
    }

    if (!alerted) {
      for (const id of expenseItems) {
        const item = expenseItemsData[id];
        const prevItem = prevApproversRef.current.items[id] || { approver: "", second: "" };
        if (item) {
          if (checkAndAlert(item.approver as string, prevItem.approver)) {
            alerted = true;
            break;
          }
          if (hasVisibleSecondApprover && checkAndAlert(item.second_approver_id as string, prevItem.second)) {
            alerted = true;
            break;
          }
        }
      }
    }

    // Update refs
    prevApproversRef.current.main = formData.approver || "";
    prevApproversRef.current.mainSecond = formData.second_approver_id || "";
    const newItemsRef: Record<number, { approver: string; second: string }> = {};
    for (const id of expenseItems) {
      newItemsRef[id] = {
        approver: (expenseItemsData[id]?.approver as string) || "",
        second: (expenseItemsData[id]?.second_approver_id as string) || "",
      };
    }
    prevApproversRef.current.items = newItemsRef;

  }, [formData.approver, formData.second_approver_id, expenseItemsData, expenseItems, columns]);

  // Handle single receipt files
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setErrors((prevErrors) => {
      const updatedErrors = { ...prevErrors };
      delete updatedErrors["receipt"];
      return updatedErrors;
    });

    setIsReceiptProcessing(true);
    try {
      const result = await mergeReceiptsToPdf(files);
      setReceiptFile(result.file);
      setReceiptPreview(result.previewUrl);
      setReceiptPageImages(result.pageImages || []);
      if (files.length > 1) {
        toast.success(`Merged ${files.length} receipts into a single PDF (${result.pageCount} pages)`);
      } else if (!files[0].name.toLowerCase().endsWith(".pdf")) {
        toast.success("Receipt image converted to PDF");
      }
    } catch (err: any) {
      console.error("Receipt processing error:", err);
      toast.error(err?.message || "Failed to process receipt into PDF");
    } finally {
      setIsReceiptProcessing(false);
    }
  };

  // Handle multiple receipt files
  const handleFileChanges = async (
    e: React.ChangeEvent<HTMLInputElement>,
    itemId: number
  ) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    setErrors((prevErrors) => {
      const updatedErrors = { ...prevErrors };
      delete updatedErrors[`receipt-${itemId}`];
      return updatedErrors;
    });

    setReceiptProcessingMap((prev) => ({ ...prev, [itemId]: true }));
    try {
      const result = await mergeReceiptsToPdf(files);
      setReceiptFiles((prev) => ({ ...prev, [itemId]: result.file }));
      setReceiptPreviews((prev) => ({
        ...prev,
        [itemId]: result.previewUrl,
      }));
      setReceiptPageImagesMap((prev) => ({
        ...prev,
        [itemId]: result.pageImages || [],
      }));
      if (files.length > 1) {
        toast.success(`Merged ${files.length} receipts into a single PDF (${result.pageCount} pages)`);
      } else if (!files[0].name.toLowerCase().endsWith(".pdf")) {
        toast.success("Receipt image converted to PDF");
      }
    } catch (err: any) {
      console.error("Receipt processing error:", err);
      toast.error(err?.message || "Failed to process receipt into PDF");
    } finally {
      setReceiptProcessingMap((prev) => ({ ...prev, [itemId]: false }));
    }
  };

  const toggleVoucherModal = (index: number) => {
    setVoucherModalOpenMap((prev) => {
      const next = !prev[index];
      const newMap = { ...prev, [index]: next };

      // If turning voucher ON for this item, prefill voucherDataMap amount from the expense item
      if (next) {
        const expenseAmount = expenseItemsData[index]?.amount;
        const expenseDate = expenseItemsData[index]?.date;

        // Sanitize amount to ensure it's never NaN
        const sanitizedAmount = !isNaN(Number(expenseAmount)) ? expenseAmount : 0;

        setVoucherDataMap((prevData) => ({
          ...prevData,
          [index]: {
            ...(prevData[index] || {}),
            voucherAmount: sanitizedAmount || prevData[index]?.voucherAmount || 0,
            date: expenseDate || prevData[index]?.date || new Date().toISOString().split("T")[0],
          },
        }));
      }

      return newMap;
    });
  };

  // Handler for top-level voucher toggle to prefill voucher fields from expense amount
  const handleVoucherToggle = (value: boolean) => {
    setVoucherModalOpen(value);
    if (value) {
      // Prefill top-level voucherAmount from top-level amount
      const amt =
        typeof formData.amount === "number"
          ? formData.amount
          : parseFloat(formData.amount || "0") || 0;
      setFormData((prev) => ({ ...prev, voucherAmount: amt }));
    }
  };

  const handleInputChange = (
    key: string,
    value: string | number | boolean | string[]
  ) => {
    const newErrors: Record<string, string> = {};
    // Validate date against selected event
    if (selectedEvent && formData.date) {
      const selectedDate = new Date(formData.date);
      const startDate = new Date(selectedEvent.start_date);
      const endDate = new Date(selectedEvent.end_date);

      if (selectedDate < startDate || selectedDate > endDate) {
        newErrors[
          "date"
        ] = `Date must be within the event duration (${startDate.toLocaleDateString()} to ${endDate.toLocaleDateString()})`;
      }
    }
    // Clear error if value is now filled
    if (errors[key] && value !== "") {
      setErrors((prevErrors) => {
        const updatedErrors = { ...prevErrors };
        delete updatedErrors[key];
        return updatedErrors;
      });
    }
    setFormData((prev) => {
      const next = { ...prev, [key]: value };

      if (key === "approver" && typeof value === "string") {
        next.approver_name = getApproverOptionLabel(value);
      }

      if (key === "second_approver_id" && typeof value === "string") {
        next.second_approver_name = getApproverOptionLabel(value);
      }

      // Clear approver fields on location/expense type change so mapping can repopulate
      if (key === "location" || key === "expense_type") {
        next.approver = "";
        next.approver_name = "";
        next.second_approver_id = "";
        next.second_approver_name = "";
      }
      return next;
    });

    // If top-level amount is changed and top-level voucher mode is enabled, sync to voucherAmount
    if (key === "amount") {
      const amt = typeof value === "number" ? value : parseFloat(String(value)) || 0;
      if (voucherModalOpen) {
        setFormData((prev) => ({ ...prev, voucherAmount: amt }));
      }
      // Also update any per-item voucher amounts if an item has no explicit voucher amount
      setVoucherDataMap((prev) => {
        const next: Record<number, any> = { ...prev };
        expenseItems.forEach((id) => {
          if (!next[id] || next[id]?.voucherAmount === undefined) {
            next[id] = { ...(next[id] || {}), voucherAmount: amt };
          }
        });
        return next;
      });
    }
    if (key === "unique_id" && typeof value === "string") {
      // If user types or changes the value, consider it available
      setUniqueIdUnavailable(false);
      if (selectedUniqueIdUser && selectedUniqueIdUser.unique_id !== value) {
        setSelectedUniqueIdUser(null);
      }
      if (prefilledUniqueId && prefilledUniqueId !== value) {
        setPrefilledUniqueId(null);
      }
    }

    // If the top-level Payment Unique ID is changed, propagate it to all expense items
    if (key === "unique_id") {
      const v = typeof value === "string" ? value : String(value);
      const isDirect = isDirectPaymentValue(v);
      setExpenseItemsData((prev) => {
        const updated: Record<number, ExpenseItemData> = { ...prev };
        expenseItems.forEach((id) => {
          const item = updated[id] || {};
          updated[id] = {
            ...item,
            unique_id: v,
            expense_credit_person: isDirect
              ? item.expense_credit_person || ""
              : "",
          };
        });
        return updated;
      });
      if (!isDirect) {
        setFormData((prev) => ({ ...prev, expense_credit_person: "" }));
      }
    }
    // If changing the event, update the selected event
    if (key === "event_id" && value) {
      const event = events.find((e) => e.id === value);
      setSelectedEvent(event || null);
    }
  };

  function getApproverOptionLabel(value?: string) {
    if (!value) return "";
    const approverCol = columns.find((c) => c.key === "approver");
    const opts = (approverCol?.options || []) as Array<
      string | { value: string; label: string }
    >;
    const opt = opts.find((o) =>
      (typeof o === "string" ? o : o.value) === value
    );
    if (!opt) return "";
    return typeof opt === "string" ? opt : opt.label || opt.value;
  }

  function getApproverDisplayName(
    approverId?: string,
    approverName?: string
  ) {
    const name = (approverName || "").trim();
    if (name) return name;
    const label = getApproverOptionLabel(approverId);
    return label || approverId || "";
  }

  const getLocationSpecificApproverOptions = (
    fieldKey: "approver" | "second_approver_id" = "approver",
    locationValue?: string,
    expenseTypeValue?: string
  ) => {
    const approverCol = columns.find((c) => c.key === "approver");
    const allOptions = (approverCol?.options || []) as Array<
      string | { value: string; label: string }
    >;

    const normalizeIds = (value?: string | string[]) => {
      if (!value) return [] as string[];
      return Array.isArray(value)
        ? value.filter((v) => v && v.trim())
        : value.trim()
          ? [value]
          : [];
    };

    const normalizeNames = (value?: string | string[]) => {
      if (!value) return [] as string[];
      if (Array.isArray(value)) return value.filter((v) => v && v.trim());
      return value
        .split(",")
        .map((v) => v.trim())
        .filter(Boolean);
    };

    const resolveIdsFromNames = (value?: string | string[]) => {
      const names = normalizeNames(value);
      if (!names.length) return [] as string[];
      const mapByLabel = new Map(
        allOptions.map((option) => {
          const optValue = typeof option === "string" ? option : option.value;
          const optLabel = typeof option === "string" ? option : option.label;
          return [optLabel.toLowerCase(), optValue];
        })
      );
      return names
        .map((name) => mapByLabel.get(name.toLowerCase()))
        .filter((v): v is string => Boolean(v));
    };

    const selectedLocation =
      typeof locationValue === "string"
        ? locationValue
        : typeof formData.location === "string"
          ? formData.location
          : "";
    const selectedExpenseType =
      typeof expenseTypeValue === "string"
        ? expenseTypeValue
        : typeof formData.expense_type === "string"
          ? formData.expense_type
          : "";

    // 1) Try expense-type specific mapping first (global, not tied to location)
    const expenseTypeEntry =
      selectedExpenseType && expenseTypeApproverMapping?.length
        ? expenseTypeApproverMapping.find(
          (m) => {
            if (Array.isArray(m.expense_type)) {
              return m.expense_type.includes(selectedExpenseType);
            }
            return m.expense_type === selectedExpenseType;
          }
        )
        : undefined;

    // 2) Then look for location-based mappings.
    let locationEntry: (typeof locationApproverMapping)[number] | undefined;
    if (selectedLocation && locationApproverMapping?.length) {
      const candidates = locationApproverMapping.filter((m) =>
        Array.isArray(m.location)
          ? m.location.includes(selectedLocation)
          : m.location === selectedLocation
      );

      if (candidates.length) {
        if (selectedExpenseType) {
          locationEntry = candidates.find(
            (m) =>
              (typeof m.expense_type === "string" &&
                m.expense_type === selectedExpenseType) ||
              (Array.isArray(m.expense_type) &&
                m.expense_type.includes(selectedExpenseType))
          );
        }

        if (!locationEntry) {
          locationEntry = candidates.find(
            (m) =>
              m.expense_type === undefined ||
              (typeof m.expense_type === "string" &&
                m.expense_type.trim() === "") ||
              (Array.isArray(m.expense_type) &&
                m.expense_type.length === 0)
          );
        }
      }
    }
    // Only use mappings that are enabled (true); ignore when enabled === false
    const effectiveExpenseTypeEntry =
      expenseTypeEntry && expenseTypeEntry.enabled !== false
        ? expenseTypeEntry
        : undefined;
    const effectiveLocationEntry =
      locationEntry && locationEntry.enabled !== false
        ? locationEntry
        : undefined;
    const activeEntry = effectiveLocationEntry || effectiveExpenseTypeEntry;

    const isFirstApproverEnabled =
      activeEntry &&
      activeEntry.enabled !== false &&
      activeEntry.approver_enabled !== false;

    const isSecondApproverEnabled =
      activeEntry &&
      activeEntry.enabled !== false &&
      activeEntry.second_approver_enabled === true;

    const firstApproverIds = isFirstApproverEnabled
      ? (normalizeIds(activeEntry?.approver_id).length
        ? normalizeIds(activeEntry?.approver_id)
        : resolveIdsFromNames(activeEntry?.approver_name))
      : [];

    const allSecondApproverIds = normalizeIds(activeEntry?.second_approver_id).length
      ? normalizeIds(activeEntry?.second_approver_id)
      : resolveIdsFromNames(activeEntry?.second_approver_name);

    // Check if any first approver is currently on leave (display_name === 'OOO')
    const isFirstApproverOnLeave = firstApproverIds.some((id) => {
      const opt = (allOptions as any[]).find((o) =>
        typeof o === "string" ? o === id : o?.value === id
      );
      return opt && typeof opt === "object" && opt.display_name === "OOO";
    });

    const secondApproverIds =
      isSecondApproverEnabled || isFirstApproverOnLeave || (firstApproverIds.length === 0 && activeEntry?.enabled !== false)
        ? allSecondApproverIds
        : [];

    // If the logged-in user is a mapped first approver (regardless of the
    // "show on form" checkbox), their expense goes to the second approver instead.
    const rawFirstApproverIds = activeEntry
      ? normalizeIds(activeEntry.approver_id).length
        ? normalizeIds(activeEntry.approver_id)
        : resolveIdsFromNames(activeEntry.approver_name)
      : [];
    const isLoggedInUserFirstApprover =
      !!user?.id &&
      rawFirstApproverIds.includes(user.id) &&
      allSecondApproverIds.length > 0;

    // In approver dropdown, show both first and second approvers when enabled (or when first approver is OOO)
    const mappedIds =
      fieldKey === "second_approver_id"
        ? allSecondApproverIds
        : isLoggedInUserFirstApprover
          ? allSecondApproverIds.filter((id) => id !== user?.id)
          : Array.from(new Set([...firstApproverIds, ...secondApproverIds]));

    if (!mappedIds.length) {
      return [];
    }

    const optionLookup = new Map(
      allOptions.map((option) => {
        const value = typeof option === "string" ? option : option.value;
        const label = typeof option === "string" ? option : option.label;
        const display_name =
          typeof option === "string" ? undefined : (option as any).display_name;
        const leave_duration =
          typeof option === "string" ? undefined : (option as any).leave_duration;
        return [value, { value, label, display_name, leave_duration }];
      })
    );

    return mappedIds.map((id) => {
      const mapped = optionLookup.get(id);
      if (mapped) return mapped;
      return { value: id, label: getApproverOptionLabel(id) || id };
    });
  };

  const isLocationApproverUnavailable = (
    fieldKey: "approver" | "second_approver_id" = "approver",
    locationValue?: string,
    expenseTypeValue?: string
  ) => {
    const selectedLocation =
      typeof locationValue === "string"
        ? locationValue
        : typeof formData.location === "string"
          ? formData.location
          : "";
    const selectedExpenseType =
      typeof expenseTypeValue === "string"
        ? expenseTypeValue
        : typeof formData.expense_type === "string"
          ? formData.expense_type
          : "";

    if (!selectedLocation && !selectedExpenseType) return false;

    const mappedIds = getLocationSpecificApproverOptions(
      fieldKey,
      selectedLocation,
      selectedExpenseType
    ).map((opt) => opt.value);

    return mappedIds.length === 0;
  };

  // Prefill Payment Unique ID using the logged-in user's bank details
  useEffect(() => {
    const fetchLoggedInUserUniqueId = async () => {
      if (!user?.email || !organization?.id) return;
      if (formData.unique_id) return;

      try {
        const { data, error } = await supabase
          .from("bank_details")
          .select(
            "id,account_holder,email,unique_id,bank_name,account_number,ifsc_code,advance_unique_id,direct_payment"
          )
          .eq("email", user.email)
          .limit(1);

        if (error) {
          console.error("Failed to fetch bank details for prefill:", error);
          return;
        }

        const record = data?.[0];
        if (record?.unique_id) {
          handleInputChange("unique_id", record.unique_id);
          setSelectedUniqueIdUser(record as BankDetailRecord);
          setPrefilledUniqueId(record.unique_id);
          setUniqueIdUnavailable(false);
        } else {
          // Logged-in user's bank details are missing a unique ID
          setUniqueIdUnavailable(true);
        }
      } catch (err) {
        console.error("Unexpected error while prefilling unique ID:", err);
      }
    };

    fetchLoggedInUserUniqueId();
  }, [formData.unique_id, organization?.id, user?.email]);

  const handleUniqueIdSelect = (detail: BankDetailRecord) => {
    const value = detail.unique_id || "";
    handleInputChange("unique_id", value);
    setSelectedUniqueIdUser(detail);
    setPrefilledUniqueId(detail.unique_id || null);
    setUniqueIdUnavailable(false);
    setUniqueIdModalOpen(false);
  };

  const handleAdvanceUniqueIdSelect = (
    detail: BankDetailRecord,
    advanceId: string
  ) => {
    handleInputChange("unique_id", advanceId);
    setSelectedUniqueIdUser(detail);
    setPrefilledUniqueId(advanceId || null);
    setUniqueIdUnavailable(false);
    setUniqueIdModalOpen(false);
  };

  const handleDirectPaymentSelect = (detail: BankDetailRecord) => {
    const value = "Direct Payment";
    handleInputChange("unique_id", value);
    setSelectedUniqueIdUser(detail);
    setPrefilledUniqueId(value);
    setUniqueIdUnavailable(false);
    setUniqueIdModalOpen(false);
  };

  // Search bank details when the modal is open
  useEffect(() => {
    if (!uniqueIdModalOpen) {
      setBankSearchLoading(false);
      setBankSearchError(null);
      setBankSearchResults([]);
      return;
    }

    const timeoutId = setTimeout(async () => {
      setBankSearchLoading(true);
      setBankSearchError(null);

      try {
        const trimmed = bankSearchQuery.trim();

        let query = supabase
          .from("bank_details")
          .select(
            "id,account_holder,email,unique_id,bank_name,account_number,ifsc_code,advance_unique_id,direct_payment"
          )
          .order("account_holder", { ascending: true });
        // .limit(20);

        if (trimmed) {
          query = query.or(
            `account_holder.ilike.%${trimmed}%,email.ilike.%${trimmed}%,unique_id.ilike.%${trimmed}%`
          );
        }

        const { data, error } = await query;
        if (error) throw error;

        setBankSearchResults((data || []) as BankDetailRecord[]);
      } catch (err: any) {
        console.error("Error searching bank details:", err);
        setBankSearchError("Unable to search users right now");
      } finally {
        setBankSearchLoading(false);
      }
    }, 250);

    return () => clearTimeout(timeoutId);
  }, [bankSearchQuery, uniqueIdModalOpen]);

  // Handle expense signature save - separate from voucher signature
  const handleExpenseSignatureSave = async (dataUrl: string) => {
    // Update local state
    setExpenseSignature(dataUrl);
    setFormData((prev) => ({
      ...prev,
      expense_signature_data_url: dataUrl,
      expense_signature_preview: dataUrl,
    }));

    // Only save to profile if this is a new signature (not the saved one)
    if (dataUrl !== savedUserSignature && user?.id && organization?.id) {
      try {
        // Use the comprehensive function that handles both upload and profile update
        const { success, path, error } = await saveUserSignature(
          dataUrl,
          user.id,
          organization.id
        );

        if (error || !success) {
          console.error("Error saving signature:", error);
          toast.error("Could not save your signature for future use");
          return;
        }

        toast.success("Your signature has been saved for future use");

        // Refresh the saved signature URL
        const { url } = await getUserSignatureUrl(user.id);
        if (url) {
          setSavedUserSignature(url);
        }
      } catch (error) {
        console.error("Unexpected error saving signature:", error);
        toast.error("An error occurred while saving your signature");
      }
    }
  };

  const notifyApprover = async (params: {
    expenseId: string;
    amount: number;
    expenseType: string;
    approverEmail: string;
    approverName?: string;
  }) => {
    const { expenseId, amount, expenseType, approverEmail, approverName } =
      params;

    if (!approverEmail) return;

    try {
      await sendExpenseNotification("approver", {
          expenseId,
          approverEmail,
          approverName,
          requesterName: profile?.full_name || user?.email || "",
          orgName: organization?.name,
          slug,
          amount,
          expenseType,
        });
    } catch (err) {
      console.error("Failed to send approver notification", err);
    }
  };

  const normalizeFileName = (filename?: string | null) =>
    String(filename || "")
      .trim()
      .toLowerCase();

  const normalizeHash = (value?: string | null) =>
    String(value || "")
      .trim()
      .toLowerCase();

  const getFileHashCacheKey = (file: File) =>
    [file.name, file.size, file.lastModified, file.type].join("|");

  const bytesToHex = (bytes: Uint8Array) =>
    Array.from(bytes)
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");

  const hashArrayBuffer = async (
    buffer: ArrayBuffer
  ): Promise<string | null> => {
    try {
      const subtle = globalThis.crypto?.subtle;
      if (!subtle) return null;
      const digest = await subtle.digest("SHA-256", buffer);
      return bytesToHex(new Uint8Array(digest));
    } catch (error) {
      console.error("Failed to hash file content:", error);
      return null;
    }
  };

  const getFileContentHash = async (file?: File | null) => {
    if (!file) return null;

    const cacheKey = getFileHashCacheKey(file);
    const existingHashPromise = uploadFileHashCacheRef.current.get(cacheKey);
    if (existingHashPromise) {
      return existingHashPromise;
    }

    const hashPromise = (async () => {
      const fileBuffer = await file.arrayBuffer();
      return hashArrayBuffer(fileBuffer);
    })();

    uploadFileHashCacheRef.current.set(cacheKey, hashPromise);
    return hashPromise;
  };

  const getStoredReceiptContentHash = async (path?: string | null) => {
    if (!path) return null;

    const existingHashPromise = storedReceiptHashCacheRef.current.get(path);
    if (existingHashPromise) {
      return existingHashPromise;
    }

    const hashPromise = (async () => {
      const { url, error } = await expenses.getReceiptUrl(path);
      if (error || !url) {
        return null;
      }

      const response = await fetch(url);
      if (!response.ok) {
        return null;
      }

      const buffer = await response.arrayBuffer();
      return hashArrayBuffer(buffer);
    })();

    storedReceiptHashCacheRef.current.set(path, hashPromise);
    return hashPromise;
  };

  const parseVoucherAttachmentPath = (attachment?: string | null) => {
    if (!attachment) return "";
    const [, path] = attachment.split(",");
    return path || "";
  };

  const getStoredVoucherContentHash = async (path?: string | null) => {
    if (!path) return null;

    const existingHashPromise = storedVoucherHashCacheRef.current.get(path);
    if (existingHashPromise) {
      return existingHashPromise;
    }

    const hashPromise = (async () => {
      const { url, error } = await voucherAttachments.getUrl(path);
      if (error || !url) {
        return null;
      }

      const response = await fetch(url);
      if (!response.ok) {
        return null;
      }

      const buffer = await response.arrayBuffer();
      return hashArrayBuffer(buffer);
    })();

    storedVoucherHashCacheRef.current.set(path, hashPromise);
    return hashPromise;
  };

  const normalizeVoucherText = (value?: string | null) =>
    String(value || "")
      .trim()
      .toLowerCase();

  /**
   * Block duplicates only when the existing expense is in an approved state.
   * Allow creation when previous matching expense is rejected by manager/finance.
   */
  const duplicateBlockingStatusSet = new Set([
    "submitted",
    "approved",
    "approved_as_per_policy",
    "finance_approved",
  ]);
  const duplicateNonBlockingStatusSet = new Set([
    "rejected",
    "finance_rejected",
    "finance_rejeced",
  ]);

  const isDuplicateBlockingStatus = (status?: string | null) => {
    const normalizedStatus = String(status || "")
      .trim()
      .toLowerCase();

    if (duplicateNonBlockingStatusSet.has(normalizedStatus)) {
      return false;
    }

    return duplicateBlockingStatusSet.has(normalizedStatus);
  };

  const parseVoucherAttachmentFilename = (attachment?: string | null) => {
    if (!attachment) return "";
    const [name] = attachment.split(",");
    return name || "";
  };

  const formatDuplicateDate = (date?: string | null) => {
    if (!date) return "-";
    const parsed = new Date(date);
    if (Number.isNaN(parsed.getTime())) return date;
    return parsed.toLocaleDateString("en-GB");
  };

  const getDuplicateMatchType = (
    candidate: DuplicateCheckInput
  ): DuplicateMatchDetails["matchedBy"] | undefined => {
    if (candidate.receiptFile) return "Receipt";
    if (candidate.voucherFile) return "Voucher Attachment";
    if (candidate.isVoucher) return "Voucher Details";
    return undefined;
  };

  const getDraftCandidateKey = (candidate: DuplicateCheckInput) => {
    const normalizedExpenseType = String(candidate.expenseType || "")
      .trim()
      .toLowerCase();
    const normalizedLocation = String(candidate.location || "")
      .trim()
      .toLowerCase();
    const normalizedAmount = Number(Number(candidate.amount || 0).toFixed(2));

    if (
      !normalizedExpenseType ||
      !normalizedLocation ||
      Number.isNaN(normalizedAmount)
    ) {
      return null;
    }

    const receiptSignature = candidate.receiptFile
      ? `receipt:${normalizeHash(candidate.receiptHash) ||
      `${normalizeFileName(candidate.receiptFile.name)}:${candidate.receiptFile.size}`
      }`
      : "";
    const voucherFileSignature = candidate.voucherFile
      ? `voucher:${normalizeHash(candidate.voucherHash) ||
      `${normalizeFileName(candidate.voucherFile.name)}:${candidate.voucherFile.size}`
      }`
      : "";

    const voucherDetailsSignature = candidate.isVoucher
      ? `voucher-details:${normalizeVoucherText(candidate.voucherYourName)}:${normalizeVoucherText(candidate.voucherPurpose)}:${normalizeVoucherText(candidate.voucherCreditPerson)}`
      : "";

    const voucherSignature = voucherFileSignature || voucherDetailsSignature;

    const fileSignature = receiptSignature || voucherSignature;
    if (!fileSignature) return null;

    return `${normalizedExpenseType}|${normalizedLocation}|${normalizedAmount}|${fileSignature}`;
  };

  const dedupeDuplicateMatches = (matches: DuplicateMatchDetails[]) => {
    const seen = new Set<string>();
    return matches.filter((match) => {
      const key = [
        match.matchedSource || "",
        match.triggeringEntry || "",
        match.matchedBy || "",
        match.matchedExpenseId || "",
        match.expenseType || "",
        match.location || "",
        String(Number(Number(match.amount || 0).toFixed(2))),
        match.matchedReceiptFile || "",
        match.matchedVoucherFile || "",
      ].join("|");

      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const findDuplicatesInCurrentDraft = (
    candidates: DuplicateCheckInput[]
  ): DuplicateMatchDetails[] => {
    const seen = new Map<string, DuplicateCheckInput>();
    const matches: DuplicateMatchDetails[] = [];

    for (const candidate of candidates) {
      const key = getDraftCandidateKey(candidate);
      if (!key) continue;

      const firstMatch = seen.get(key);
      if (!firstMatch) {
        seen.set(key, candidate);
        continue;
      }

      const candidateMatchType = getDuplicateMatchType(candidate);
      const firstMatchType = getDuplicateMatchType(firstMatch);
      const resolvedMatchType = candidateMatchType || firstMatchType;

      matches.push({
        matchedExpenseId: `${firstMatch.sourceLabel || "Entry"} / ${candidate.sourceLabel || "Entry"}`,
        expenseType: candidate.expenseType,
        location: candidate.location,
        amount: Number(Number(candidate.amount || 0).toFixed(2)),
        date: "",
        matchedReceiptFile:
          candidate.receiptFile?.name || firstMatch.receiptFile?.name || null,
        matchedVoucherFile:
          candidate.voucherFile?.name ||
          firstMatch.voucherFile?.name ||
          (resolvedMatchType === "Voucher Details"
            ? "Voucher details matched"
            : null),
        matchedSource: "Current form entries",
        triggeringEntry: `${firstMatch.sourceLabel || "Entry"} & ${candidate.sourceLabel || "Entry"}`,
        matchedBy: resolvedMatchType,
      });
    }

    return dedupeDuplicateMatches(matches);
  };

  const getPotentialDuplicatesForUser = async ({
    expenseType,
    location,
    amount,
    receiptFile,
    receiptHash,
    voucherFile,
    voucherHash,
    isVoucher,
    voucherYourName,
    voucherPurpose,
    voucherCreditPerson,
    sourceLabel,
  }: DuplicateCheckInput): Promise<DuplicateMatchDetails[]> => {
    if (!user?.id || !organization?.id) return [];
    if (!receiptFile && !voucherFile && !isVoucher) return [];

    const normalizedExpenseType = String(expenseType || "").trim();
    const normalizedLocation = String(location || "").trim();
    const normalizedAmount = Number(Number(amount || 0).toFixed(2));

    if (
      !normalizedExpenseType ||
      !normalizedLocation ||
      Number.isNaN(normalizedAmount)
    ) {
      return [];
    }

    let expenseQuery = supabase
      .from("expense_new")
      .select("id, expense_type, amount, location, date, receipt, status")
      .eq("org_id", organization.id)
      .eq("user_id", user.id)
      .eq("expense_type", normalizedExpenseType)
      .eq("amount", normalizedAmount);

    expenseQuery = normalizedLocation
      ? expenseQuery.eq("location", normalizedLocation)
      : expenseQuery.is("location", null);

    const { data: potentialMatches, error: potentialMatchesError } =
      await expenseQuery.limit(50);

    if (potentialMatchesError) {
      console.error(
        "Duplicate check failed during expense lookup:",
        potentialMatchesError
      );
      return [];
    }

    const eligiblePotentialMatches = (potentialMatches || []).filter(
      (entry: any) => isDuplicateBlockingStatus(entry?.status)
    );

    if (eligiblePotentialMatches.length === 0) {
      return [];
    }

    if (receiptFile) {
      const normalizedReceiptHash = normalizeHash(receiptHash);
      const receiptName = normalizeFileName(receiptFile.name);

      const matchResults = await Promise.all(
        eligiblePotentialMatches.map(async (entry: any) => {
          const existingReceipt = entry?.receipt as ReceiptInfo | null;
          if (!existingReceipt) return false;

          if (normalizedReceiptHash) {
            const existingStoredHash = normalizeHash(existingReceipt.content_hash);
            if (existingStoredHash) {
              return existingStoredHash === normalizedReceiptHash;
            }

            const existingFileHash = normalizeHash(
              await getStoredReceiptContentHash(existingReceipt.path)
            );
            if (existingFileHash) {
              return existingFileHash === normalizedReceiptHash;
            }
          }

          return (
            normalizeFileName(existingReceipt.filename) === receiptName &&
            Number(existingReceipt.size) === Number(receiptFile.size)
          );
        })
      );

      const matchedExpenses = eligiblePotentialMatches.filter(
        (_entry: any, index: number) => matchResults[index]
      );

      if (!matchedExpenses.length) return [];

      return dedupeDuplicateMatches(
        matchedExpenses.map((matchedExpense: any) => ({
          matchedExpenseId: matchedExpense.id,
          expenseType: matchedExpense.expense_type || normalizedExpenseType,
          location: matchedExpense.location || normalizedLocation,
          amount: Number(matchedExpense.amount ?? normalizedAmount),
          date: matchedExpense.date || "",
          matchedReceiptFile: (matchedExpense.receipt as ReceiptInfo | null)
            ?.filename,
          matchedVoucherFile: null,
          matchedSource: "Submitted expenses",
          triggeringEntry: sourceLabel || "Main Expense",
          matchedBy: "Receipt",
        }))
      );
    }

    if (voucherFile || isVoucher) {
      const expenseIds = eligiblePotentialMatches
        .map((entry: any) => entry?.id)
        .filter(Boolean);

      if (expenseIds.length === 0) return [];

      const { data: voucherRows, error: voucherLookupError } = await supabase
        .from("vouchers")
        .select("expense_id, attachment, your_name, purpose, credit_person")
        .in("expense_id", expenseIds);

      if (voucherLookupError) {
        console.error(
          "Duplicate check failed during voucher lookup:",
          voucherLookupError
        );
        return [];
      }

      const normalizedVoucherHash = normalizeHash(voucherHash);
      const normalizedVoucherName = normalizeFileName(voucherFile?.name);
      const normalizedYourName = normalizeVoucherText(voucherYourName);
      const normalizedPurpose = normalizeVoucherText(voucherPurpose);
      const normalizedCreditPerson = normalizeVoucherText(voucherCreditPerson);

      const matchedVoucherCandidates = await Promise.all(
        (voucherRows || []).map(async (voucher: any) => {
          const existingVoucherAttachmentPath = parseVoucherAttachmentPath(
            voucher?.attachment
          );
          const existingVoucherFileName = normalizeFileName(
            parseVoucherAttachmentFilename(voucher?.attachment)
          );

          const hasIncomingAttachment = normalizedVoucherName.length > 0;
          const hasExistingAttachment = existingVoucherFileName.length > 0;

          let isAttachmentMatch =
            hasIncomingAttachment === hasExistingAttachment &&
            (!hasIncomingAttachment ||
              existingVoucherFileName === normalizedVoucherName);

          if (
            hasIncomingAttachment &&
            hasExistingAttachment &&
            normalizedVoucherHash
          ) {
            const existingVoucherHash = normalizeHash(
              await getStoredVoucherContentHash(existingVoucherAttachmentPath)
            );
            if (existingVoucherHash) {
              isAttachmentMatch = existingVoucherHash === normalizedVoucherHash;
            } else {
              // Fallback for historical records where hash cannot be resolved.
              isAttachmentMatch = existingVoucherFileName === normalizedVoucherName;
            }
          }

          const isVoucherDetailsMatch =
            normalizedYourName.length > 0 &&
            normalizedPurpose.length > 0 &&
            normalizedCreditPerson.length > 0 &&
            normalizeVoucherText(voucher?.your_name) === normalizedYourName &&
            normalizeVoucherText(voucher?.purpose) === normalizedPurpose &&
            normalizeVoucherText(voucher?.credit_person) ===
            normalizedCreditPerson;

          const isFullVoucherMatch = isAttachmentMatch && isVoucherDetailsMatch;

          if (!isFullVoucherMatch) {
            return null;
          }

          return {
            voucher,
            matchedBy: hasIncomingAttachment
              ? "Voucher Attachment"
              : "Voucher Details",
          } as {
            voucher: any;
            matchedBy: NonNullable<DuplicateMatchDetails["matchedBy"]>;
          };
        })
      );
      const matchedVouchers = matchedVoucherCandidates.filter(Boolean) as Array<{
        voucher: any;
        matchedBy: NonNullable<DuplicateMatchDetails["matchedBy"]>;
      }>;

      if (!matchedVouchers.length) return [];

      const mappedMatches = matchedVouchers.map(({ voucher, matchedBy }) => {
        const matchedExpense = eligiblePotentialMatches.find(
          (entry: any) => entry?.id === voucher.expense_id
        );

        const matchedVoucherFile = parseVoucherAttachmentFilename(
          voucher.attachment
        );

        return {
          matchedExpenseId: matchedExpense?.id || voucher.expense_id,
          expenseType: matchedExpense?.expense_type || normalizedExpenseType,
          location: matchedExpense?.location || normalizedLocation,
          amount: Number(matchedExpense?.amount ?? normalizedAmount),
          date: matchedExpense?.date || "",
          matchedReceiptFile: null,
          matchedVoucherFile:
            matchedVoucherFile || "Voucher details matched",
          matchedSource: "Submitted expenses",
          triggeringEntry: sourceLabel || "Main Expense",
          matchedBy,
        };
      });

      return dedupeDuplicateMatches(mappedMatches);
    }

    return [];
  };

  const buildDuplicateCandidates = (): DuplicateCheckInput[] => {
    const duplicateCandidates: DuplicateCheckInput[] = [
      {
        expenseType: String(formData.expense_type || ""),
        location: String(formData.location || ""),
        amount: parseFloat(formData.amount || "0"),
        receiptFile: voucherModalOpen ? null : receiptFile,
        voucherFile: voucherModalOpen
          ? ((formData.attachment as File | null) ?? null)
          : null,
        isVoucher: voucherModalOpen,
        voucherYourName: voucherModalOpen ? String(formData.yourName || "") : "",
        voucherPurpose: voucherModalOpen ? String(formData.purpose || "") : "",
        voucherCreditPerson: voucherModalOpen
          ? String(formData.voucherCreditPerson || "")
          : "",
        sourceLabel: "Main Expense",
      },
    ];

    for (let index = 0; index < expenseItems.length; index++) {
      const itemId = expenseItems[index];
      const item = expenseItemsData[itemId];
      if (!item) continue;

      const itemIsVoucher = voucherModalOpenMap[itemId] || voucherModalOpen;
      const itemVoucherAttachment =
        (voucherDataMap[itemId]?.attachment as File | null | undefined) ||
        null;
      const itemVoucherData = voucherDataMap[itemId] || {};

      duplicateCandidates.push({
        expenseType: String(item.expense_type || ""),
        location: String(item.location || formData.location || ""),
        amount: Number(item.amount || 0),
        receiptFile: itemIsVoucher ? null : receiptFiles[itemId] || null,
        voucherFile: itemIsVoucher ? itemVoucherAttachment : null,
        isVoucher: itemIsVoucher,
        voucherYourName: itemIsVoucher
          ? String(itemVoucherData.yourName || formData.yourName || "")
          : "",
        voucherPurpose: itemIsVoucher
          ? String(itemVoucherData.purpose || formData.purpose || "")
          : "",
        voucherCreditPerson: itemIsVoucher
          ? String(
            itemVoucherData.voucherCreditPerson ||
            formData.voucherCreditPerson ||
            ""
          )
          : "",
        sourceLabel: `Expense Item ${index + 1}`,
      });
    }

    return duplicateCandidates;
  };

  const runDuplicateCheck = async (
    duplicateCandidates: DuplicateCheckInput[]
  ): Promise<DuplicateMatchDetails[]> => {
    const duplicateCandidatesWithHashes = await Promise.all(
      duplicateCandidates.map(async (candidate) => ({
        ...candidate,
        receiptHash: candidate.receiptFile
          ? await getFileContentHash(candidate.receiptFile)
          : null,
        voucherHash: candidate.voucherFile
          ? await getFileContentHash(candidate.voucherFile)
          : null,
      }))
    );

    const allDuplicateMatches: DuplicateMatchDetails[] = [];

    const draftDuplicates = findDuplicatesInCurrentDraft(
      duplicateCandidatesWithHashes
    );
    if (draftDuplicates.length > 0) {
      allDuplicateMatches.push(...draftDuplicates);
    }

    for (const candidate of duplicateCandidatesWithHashes) {
      const duplicateMatchesForCandidate =
        await getPotentialDuplicatesForUser(candidate);

      if (duplicateMatchesForCandidate.length > 0) {
        allDuplicateMatches.push(...duplicateMatchesForCandidate);
      }
    }

    const uniqueDuplicateMatches = dedupeDuplicateMatches(allDuplicateMatches);

    if (uniqueDuplicateMatches.length > 0) {
      setDuplicateMatchDetails(uniqueDuplicateMatches);
      setDuplicateDialogOpen(true);
      toast.error("Duplicate Expense Entry Detected", {
        description: `${uniqueDuplicateMatches.length} matching duplicate expense(s) found.`,
        duration: 10000,
      });
    }

    return uniqueDuplicateMatches;
  };

  const handleAddItem = async () => {
    try {
      const duplicateCandidates = buildDuplicateCandidates();
      const hasDuplicateCheckableEntry = duplicateCandidates.some(
        (candidate) =>
          Boolean(candidate.receiptFile) ||
          Boolean(candidate.voucherFile) ||
          Boolean(candidate.isVoucher)
      );

      if (hasDuplicateCheckableEntry) {
        const duplicateMatches = await runDuplicateCheck(duplicateCandidates);
        if (duplicateMatches.length > 0) {
          return;
        }
      }

      addItem();
    } catch (error) {
      console.error("Duplicate check failed before adding expense item:", error);
      toast.error("Unable to validate duplicate expense right now.");
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);

    const newErrors: Record<string, string> = {};

    // Validate main form fields
    if (voucherModalOpen) {
      if (!formData.yourName) newErrors["yourName"] = "Your Name is required";
      if (!formData.voucherAmount)
        newErrors["voucherAmount"] = "Amount is required";
      if (!formData.purpose) newErrors["purpose"] = "Purpose is required";
      if (!formData.voucherCreditPerson)
        newErrors["voucherCreditPerson"] = "Credit Person is required";
      if (!formData.voucher_signature_data_url)
        newErrors["voucher_signature_data_url"] = "Signature is required";
    }

    // Validate required Payment Unique ID
    if (!formData.unique_id || String(formData.unique_id).trim() === "") {
      newErrors["unique_id"] = "Payment Unique ID is required";
    }

    const isDirectPaymentSelected = isDirectPaymentValue(
      formData.unique_id || ""
    );

    // Resolve the actual top-level "Expense Credit Person" value, even if
    // the settings use a different column key for this label.
    let topLevelExpenseCreditPerson = formData.expense_credit_person;

    if (!topLevelExpenseCreditPerson) {
      const expenseCreditCol = columns.find(
        (col) =>
          col.visible &&
          (col.key === "expense_credit_person" ||
            col.label?.trim().toLowerCase() === "expense credit person")
      );

      if (expenseCreditCol) {
        topLevelExpenseCreditPerson = formData[expenseCreditCol.key] as string;
      }
    }

    if (isDirectPaymentSelected) {
      if (!String(topLevelExpenseCreditPerson || "").trim()) {
        newErrors["expense_credit_person"] =
          "Expense Credit Person is required";
      }
    }

    if (!String(formData.purpose_of_expense || "").trim()) {
      newErrors["purpose_of_expense"] = "Purpose of Expense is required";
    }

    // Validate expense items
    for (const itemId of expenseItems) {
      const item = expenseItemsData[itemId];
      const itemIsDirectPayment = isDirectPaymentValue(
        item?.unique_id || formData.unique_id || ""
      );
      if (!String(item?.purpose_of_expense || "").trim()) {
        newErrors[`purpose_of_expense-${itemId}`] =
          "Purpose of Expense is required";
      }
      if (!item.expense_type)
        newErrors[`expense_type-${itemId}`] = "Expense Type is required";
      if (!item.amount || isNaN(item.amount))
        newErrors[`amount-${itemId}`] = "Amount is required";
      // if (!item.date) newErrors[`date-${itemId}`] = "Date is required";

      if (!item.date) {
        newErrors[`date-${itemId}`] = "Date is required";
      } else if (selectedEvent && item.date) {
        const itemDate = new Date(item.date);
        const startDate = new Date(selectedEvent.start_date);
        const endDate = new Date(selectedEvent.end_date);
        if (itemDate < startDate || itemDate > endDate) {
          newErrors[
            `date-${itemId}`
          ] = `Date must be within the event duration (${startDate.toLocaleDateString()} to ${endDate.toLocaleDateString()})`;
        }
      }

      // Validate custom fields for expense items
      customFields.forEach((col) => {
        const isExpenseCreditPersonField =
          col.key === "expense_credit_person" ||
          col.label?.trim().toLowerCase() === "expense credit person";

        // For "Expense Credit Person", only require it when this item is Direct Payment.
        // Item errors are keyed `${col.key}-${itemId}`, like the item's field ids, so
        // they don't collide with the main form's fields.
        if (
          col.required &&
          !item[col.key] &&
          (!isExpenseCreditPersonField || itemIsDirectPayment)
        ) {
          newErrors[`${col.key}-${itemId}`] = `${col.label} is required`;
        }
      });

      if (voucherModalOpenMap[itemId]) {
        const voucherData = voucherDataMap[itemId] || {};
        if (!voucherData.yourName)
          newErrors[`yourName-${itemId}`] = "Your Name is required";

        if (!voucherData.voucherAmount)
          newErrors[`voucherAmount-${itemId}`] = "Amount is required";
        if (!voucherData.purpose)
          newErrors[`purpose-${itemId}`] = "Purpose is required";
        if (!voucherData.voucherCreditPerson)
          newErrors[`voucherCreditPerson-${itemId}`] =
            "Credit Person is required";
        if (!voucherData.voucher_signature_data_url)
          newErrors[`voucher_signature_data_url-${itemId}`] =
            "Signature is required";
      } else {
        if (!receiptFiles[itemId])
          newErrors[`receipt-${itemId}`] = "Receipt is required";
      }
    }

    // Validate required fields from columns
    for (const col of columns) {
      const isExpenseCreditPersonField =
        col.key === "expense_credit_person" ||
        col.label?.trim().toLowerCase() === "expense credit person";

      // For "Expense Credit Person", only require it when top-level Payment Unique ID is Direct Payment
      if (
        col.required &&
        col.visible &&
        !formData[col.key] &&
        (!isExpenseCreditPersonField ||
          isDirectPaymentValue(formData.unique_id || ""))
      ) {
        newErrors[col.key] = `${col.label} is required`;
      }
    }

    // ✅ Validate single Location
    if (!formData.location) {
      newErrors["location"] = "Project of expense is required";
    }

    // Receipt required for main expense if not in voucher mode
    if (!voucherModalOpen && !receiptFile) {
      newErrors["receipt"] = "Receipt is required";
    }

    // If any errors, stop and show them
    if (Object.keys(newErrors).length > 0) {
      setErrors(newErrors);
      showErrorSummary(newErrors);
      setTimeout(() => {
        scrollToFirstError(newErrors);
      }, 100);
      setSaving(false);
      return;
    }

    // Clear previous errors
    setErrors({});

    // Require creator signature for non-voucher expenses
    if (!voucherModalOpen && !formData.expense_signature_data_url) {
      toast.error("Please add your signature.");
      scrollToCreatorSignature();
      setSaving(false);
      return;
    }

    try {
      if (!user?.id || !organization) {
        throw new Error("Missing required data");
      }

      // Validate that user is not approving their own expense (if approver ID is set)
      if (formData.approver && formData.approver === user.id) {
        toast.error("You cannot approve your own expenses");
        setSaving(false);
        return;
      }


      const duplicateCandidates = buildDuplicateCandidates();
      const uniqueDuplicateMatches = await runDuplicateCheck(duplicateCandidates);

      if (uniqueDuplicateMatches.length > 0) {
        setSaving(false);
        return;
      }

      // Get the user's saved signature path from their profile if needed
      let profileSignaturePath: string | null = null;
      if (
        (savedUserSignature === formData.expense_signature_data_url &&
          !voucherModalOpen) ||
        (savedUserSignature === formData.voucher_signature_data_url &&
          voucherModalOpen)
      ) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("signature_url")
          .eq("user_id", user.id)
          .single();

        if (profile?.signature_url) {
          profileSignaturePath = profile.signature_url;
        }
      }

      // Process signatures
      let expense_signature_url: string | null = null;
      let voucher_signature_url: string | null = null;
      let manager_signature_url: string | null = null;

      // Handle voucher signature
      if (voucherModalOpen && formData.voucher_signature_data_url) {
        if (
          formData.voucher_signature_data_url === savedUserSignature &&
          profileSignaturePath
        ) {
          voucher_signature_url = profileSignaturePath;
        } else if (
          formData.voucher_signature_data_url.startsWith("data:image/")
        ) {
          const { path, error } = await uploadSignature(
            formData.voucher_signature_data_url,
            user.id,
            organization.id,
            "user"
          );
          if (error) {
            toast.error(`Failed to upload your signature: ${error.message}`);
            setSaving(false);
            return;
          }
          voucher_signature_url = path;
        } else {
          toast.error(
            "Invalid signature format. Please redraw your signature."
          );
          setSaving(false);
          return;
        }
      }

      // Handle expense signature
      if (!voucherModalOpen && formData.expense_signature_data_url) {
        if (
          formData.expense_signature_data_url === savedUserSignature &&
          profileSignaturePath
        ) {
          expense_signature_url = profileSignaturePath;
        } else if (
          formData.expense_signature_data_url.startsWith("data:image/")
        ) {
          const { path, error } = await uploadSignature(
            formData.expense_signature_data_url,
            user.id,
            organization.id,
            "user"
          );
          if (error) {
            toast.error(`Failed to upload your signature: ${error.message}`);
            setSaving(false);
            return;
          }
          expense_signature_url = path;
        } else {
          toast.error(
            "Invalid signature format. Please redraw your signature."
          );
          setSaving(false);
          return;
        }
      }

      // Handle manager signature for voucher
      if (voucherModalOpen && formData.manager_signature_data_url) {
        if (formData.manager_signature_data_url.startsWith("data:image/")) {
          const { path, error } = await uploadSignature(
            formData.manager_signature_data_url,
            user.id,
            organization.id,
            "approver"
          );
          if (error) {
            toast.error(
              `Failed to upload approver signature: ${error.message}`
            );
            setSaving(false);
            return;
          }
          manager_signature_url = path;
        } else {
          toast.error("Invalid manager signature format.");
          setSaving(false);
          return;
        }
      }

      const approver_id = formData.approver || null;
      const signature_url_to_use = voucherModalOpen
        ? voucher_signature_url
        : expense_signature_url;

      const sanitizeLabel = (label: string): string => {
        return label
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9\s]/g, "")
          .replace(/\s+/g, "_");
      };

      const custom_fields: Record<string, any> = {};
      columns.forEach((col) => {
        if (
          col.visible &&
          col.key !== "expense_type" &&
          col.key !== "amount" &&
          col.key !== "date" &&
          col.key !== "approver" &&
          col.key !== "event_id"
        ) {
          let label = col.label?.trim();
          if (label) {
            label = sanitizeLabel(label);
            custom_fields[label] = formData[col.key];
          }
        }
      });
      // Always save approver_name and second_approver_name
      if (formData.approver_name) {
        custom_fields["approver_name"] = formData.approver_name;
      }
      if (formData.second_approver_id) {
        custom_fields["second_approver_id"] = formData.second_approver_id;
      }
      if (formData.second_approver_name) {
        custom_fields["second_approver_name"] = formData.second_approver_name;
      }

      custom_fields["purpose_of_expense"] =
        formData.purpose_of_expense || "";

      if (voucherModalOpen) {
        custom_fields["description"] = formData.description || "Cash Voucher";
      }

      const approverProfile = formData.approver
        ? await profiles.getById(formData.approver)
        : null;
      const approverEmail = approverProfile?.data?.email || "";
      const approverName =
        approverProfile?.data?.full_name ||
        formData.approver_name ||
        "";

      // Create the base expense
      const baseExpenseData = {
        org_id: organization.id,
        user_id: user.id,
        // Expense amount should always come from the expense `amount` field.
        // Voucher has its own `voucherAmount` and will be created separately.
        amount: parseFloat(formData.amount || "0"),
        expense_type: (formData.expense_type as string) || "Other",
        date: new Date(formData.date).toISOString(),
        custom_fields: custom_fields,
        event_id: formData.event_id || null,
        approver_id,
        // include top-level Payment Unique ID if provided
        unique_id: formData.unique_id || undefined,
        expense_credit_person: isDirectPaymentValue(
          formData.unique_id || ""
        )
          ? topLevelExpenseCreditPerson || null
          : null,
        signature_url: signature_url_to_use ?? undefined,
        receipt: null,
        creator_email: user.email,
        approver_email: approverEmail,
        location: formData.location || null,
      };

      const { data: baseData, error: baseError } = await expenses.create(
        baseExpenseData,
        receiptFile || undefined
      );

      if (baseError) {
        console.error("Error creating base expense:", baseError);
        toast.error(`Failed to create base expense: ${baseError.message}`);
        setSaving(false);
        return;
      }

      void notifyApprover({
        expenseId: baseData.id,
        amount: baseExpenseData.amount,
        expenseType: baseExpenseData.expense_type,
        approverEmail,
        approverName,
      });

      // Log history for main/base expense
      void (async () => {
        try {
          const authRaw = localStorage.getItem("auth-storage");
          const authStorage = JSON.parse(authRaw || "{}");
          let userName = "Unknown User";
          if (authStorage?.state?.user?.profile?.full_name) {
            userName = authStorage.state.user.profile.full_name;
          } else if (
            typeof authRaw === "string" &&
            authRaw.includes("full_name")
          ) {
            const match = authRaw.match(/"full_name":\s*"([^"]+)"/);
            if (match && match[1]) {
              userName = match[1];
            }
          }
          await expenseHistory.addEntry(
            baseData.id,
            user.id,
            userName,
            "created",
            null,
            baseData.amount.toString()
          );
        } catch (logError) {
          console.error("Error logging base expense creation:", logError);
          await expenseHistory.addEntry(
            baseData.id,
            user.id,
            "Unknown User",
            "created",
            null,
            baseData.amount.toString()
          );
        }
      })();

      let attachmentData = null;
      if (formData.attachment) {
        const file = formData.attachment;

        const { path, error: fileError } = await voucherAttachments.upload(
          file,
          user.id,
          organization.id
        );

        if (fileError) {
          console.error("Upload error:", fileError.message || fileError);
          toast.error("Failed to upload payment screenshot");
          setSaving(false);
          return;
        }
        // Store in same format as expense.receipt
        attachmentData = [file.name, path, file.type].join(",");
      }

      // Create voucher for the base expense if in voucher mode
      if (voucherModalOpen) {
        const voucherData = {
          expense_id: baseData.id,
          your_name: formData.yourName || null,
          amount: parseFloat(formData.voucherAmount || "0"),
          purpose: formData.purpose || null,
          credit_person: formData.voucherCreditPerson || null,
          signature_url: voucher_signature_url,
          manager_signature_url: manager_signature_url,
          created_by: user.id,
          org_id: organization.id,
          approver_id,
          attachment: attachmentData,
        };

        const { data: voucherResponse, error: voucherError } = await supabase
          .from("vouchers")
          .insert([voucherData])
          .select()
          .single();

        if (voucherError) {
          console.error("Voucher creation error:", voucherError);
          toast.error(`Failed to create voucher: ${voucherError.message}`);
          try {
            await supabase.from("expense_new").delete().eq("id", baseData.id);
          } catch (cleanupError) {
            console.error("Failed to clean up expense:", cleanupError);
          }
          setSaving(false);
          return;
        }
      }

      // Process additional expense items (parallelized for faster saves)
      if (expenseItems.length > 0) {
        const processItem = async (itemId: number) => {
          const item = expenseItemsData[itemId];
          const isVoucher = voucherModalOpenMap[itemId] || voucherModalOpen;
          const itemIsDirectPayment = isDirectPaymentValue(
            item?.unique_id || formData.unique_id || ""
          );
          const itemApproverId =
            typeof item?.approver === "string" && item.approver.trim()
              ? item.approver
              : formData.approver || null;

          const itemApproverProfile = itemApproverId
            ? await profiles.getById(itemApproverId)
            : null;
          const itemApproverEmail = itemApproverProfile?.data?.email || "";
          const itemApproverName =
            itemApproverProfile?.data?.full_name ||
            getApproverDisplayName(itemApproverId || undefined);

          // Prepare custom fields for the item
          const itemCustomFields: Record<string, any> = {
            description: item.description || "",
            purpose_of_expense: item.purpose_of_expense || "",
          };

          if (itemApproverName) {
            itemCustomFields["approver_name"] = itemApproverName;
          }

          const itemSecondApproverId = Array.isArray(item.second_approver_id)
            ? item.second_approver_id[0]
            : typeof item.second_approver_id === "string"
              ? item.second_approver_id
              : "";
          if (itemSecondApproverId) {
            itemCustomFields["second_approver_id"] = itemSecondApproverId;
            itemCustomFields["second_approver_name"] = getApproverDisplayName(
              itemSecondApproverId
            );
          }

          // Add custom fields from expenseItemsData
          customFields.forEach((col) => {
            const label = col.label?.trim();
            if (label && item[col.key] !== undefined) {
              itemCustomFields[label] = item[col.key];
            }
          });

          let itemExpenseCreditPerson = item.expense_credit_person;
          if (!itemExpenseCreditPerson) {
            const expenseCreditCol = columns.find(
              (col) =>
                col.visible &&
                (col.key === "expense_credit_person" ||
                  col.label?.trim().toLowerCase() === "expense credit person")
            );
            if (expenseCreditCol) {
              itemExpenseCreditPerson = item[expenseCreditCol.key] as string;
            }
          }

          const individualExpenseData = {
            org_id: organization.id,
            user_id: user.id,
            amount: item.amount,
            expense_type: item.expense_type || "Other",
            date: new Date(item.date).toISOString(),
            custom_fields: itemCustomFields,
            event_id: formData.event_id || null,
            approver_id: itemApproverId,
            // Use per-item unique_id if present, otherwise fall back to top-level Payment Unique ID
            unique_id: item.unique_id || formData.unique_id || undefined,
            expense_credit_person: itemIsDirectPayment
              ? itemExpenseCreditPerson || null
              : null,
            signature_url: isVoucher
              ? signature_url_to_use ?? undefined
              : expense_signature_url ?? undefined,
            receipt: null,
            creator_email: user.email,
            approver_email: approverEmail || itemApproverEmail,
            location: (item.location as string) || null,
          };

          const { data: itemData, error: itemError } = await expenses.create(
            individualExpenseData,
            receiptFiles[itemId] || undefined
          );

          if (itemError) {
            console.error("Error creating item:", itemError);
            throw new Error(`Failed to create expense item: ${itemError.message}`);
          }

          void notifyApprover({
            expenseId: itemData.id,
            amount: individualExpenseData.amount,
            expenseType: individualExpenseData.expense_type,
            approverEmail: itemApproverEmail,
            approverName: itemApproverName,
          });

          let attachmentData = null;
          const voucherAttachment = voucherDataMap[itemId]?.attachment;
          if (voucherAttachment) {
            const { path, error: fileError } = await voucherAttachments.upload(
              voucherAttachment,
              user.id,
              organization.id
            );
            if (fileError) {
              console.error("Upload error:", fileError.message || fileError);
              throw new Error("Failed to upload payment screenshot");
            }
            attachmentData = [
              voucherAttachment.name,
              path,
              voucherAttachment.type,
            ].join(",");
          }

          if (isVoucher) {
            const itemVoucherData = voucherDataMap[itemId] || {};
            const voucherData = {
              expense_id: itemData.id,
              your_name: itemVoucherData.yourName || formData.yourName || null,
              // Use explicit per-item voucher amount if provided, otherwise fall back to the item amount
              amount:
                itemVoucherData.voucherAmount !== undefined
                  ? parseFloat(itemVoucherData.voucherAmount || "0")
                  : item.amount,
              purpose:
                itemVoucherData.purpose || formData.purpose || "Cash Voucher",
              credit_person:
                itemVoucherData.voucherCreditPerson ||
                formData.voucherCreditPerson ||
                null,
              signature_url: itemVoucherData.voucher_signature_url
                ? itemVoucherData.voucher_signature_url
                : signature_url_to_use ?? expense_signature_url ?? undefined,
              manager_signature_url:
                itemVoucherData.manager_signature_url ||
                manager_signature_url ||
                null,
              created_by: user.id,
              org_id: organization.id,
              approver_id: itemApproverId,
              attachment: attachmentData,
            };

            const { error: voucherError } = await supabase
              .from("vouchers")
              .insert([voucherData]);

            if (voucherError) {
              console.error("Voucher creation error:", voucherError);
              try {
                await supabase
                  .from("expense_new")
                  .delete()
                  .eq("id", itemData.id);
              } catch (cleanupError) {
                console.error("Failed to clean up expense:", cleanupError);
              }
              throw new Error(
                `Failed to create voucher for item: ${voucherError.message}`
              );
            }
          }

          // Log history entry
          void (async () => {
            try {
              const authRaw = localStorage.getItem("auth-storage");
              const authStorage = JSON.parse(authRaw || "{}");
              let userName = "Unknown User";
              if (authStorage?.state?.user?.profile?.full_name) {
                userName = authStorage.state.user.profile.full_name;
              } else if (
                typeof authRaw === "string" &&
                authRaw.includes("full_name")
              ) {
                const match = authRaw.match(/"full_name":\s*"([^"]+)"/);
                if (match && match[1]) {
                  userName = match[1];
                }
              }
              await expenseHistory.addEntry(
                itemData.id,
                user.id,
                userName,
                "created",
                null,
                itemData.amount.toString()
              );
            } catch (logError) {
              console.error("Error logging expense item creation:", logError);
              await expenseHistory.addEntry(
                itemData.id,
                user.id,
                "Unknown User",
                "created",
                null,
                itemData.amount.toString()
              );
            }
          })();
        };

        const itemResults = await Promise.allSettled(
          expenseItems.map((itemId) => processItem(itemId))
        );

        const failedItems = itemResults.filter(
          (result) => result.status === "rejected"
        ) as PromiseRejectedResult[];

        if (failedItems.length > 0) {
          failedItems.forEach((fail) => {
            toast.error(fail.reason?.message || "Failed to create expense item");
          });
          throw new Error("One or more expense items failed to save");
        }
      }

      toast.success("All expenses and vouchers have been submitted successfully. Email notification has been sent to the expense approver.");
      if (eventIdFromQuery) {
        router.push(`/org/${slug}/expense-events/${eventIdFromQuery}`);
      } else {
        router.push(`/org/${slug}/expenses`);
      }
    } catch (error: any) {
      console.error("Error in submit handler:", error);
      toast.error("Failed to create expense", {
        description: error.message,
      });
    } finally {
      setSaving(false);
    }
  };

  if (loading || !isMounted) {
    return (
      <div className="flex items-center justify-center h-64">
        <Spinner size="lg" />
      </div>
    );
  }

  const defaultSystemFields = [
    "amount",
    "date",
    "expense_type",
    "approver",
    "event_id",
    "description",
  ];
  const customFields = columns.filter(
    (col) => col.visible && !defaultSystemFields.includes(col.key)
  );

  // Same label for the Save button in the page header and at the end of the form.
  const saveExpenseButtonContent = saving ? (
    <>
      <Spinner className="h-4 w-4" />
      Saving...
    </>
  ) : (
    <>
      <svg
        className="h-4 w-4"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          d="M8 7H16M8 12H16M8 17H12M19 3H5C3.89543 3 3 3.89543 3 5V19C3 20.1046 3.89543 21 5 21H19C20.1046 21 21 20.1046 21 19V5C21 3.89543 20.1046 3 19 3Z"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      Save Expense
    </>
  );

  return (
    <div className="mx-auto max-w-[800px] space-y-6">
      <PageHeader
        title="New Expense"
        leading={
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (eventIdFromQuery) {
                router.push(`/org/${slug}/expense-events/${eventIdFromQuery}`);
              } else {
                router.push(`/org/${slug}/expenses`);
              }
            }}
            className="-ml-2 w-fit"
          >
            <ArrowLeft className="h-4 w-4" />
            {eventIdFromQuery ? "Back to Event" : "Back to Expenses"}
          </Button>
        }
        actions={
          <Button
            onClick={handleSubmit}
            disabled={saving}
            variant="neutral"
          >
            {saveExpenseButtonContent}
          </Button>
        }
      />

      <Card className="shadow-sm">
        <CardContent className="px-4 py-2 sm:px-6">
          <form onSubmit={handleSubmit} noValidate className="space-y-6">
            {/* Unique Expense ID - editable by user */}
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Label
                  htmlFor="unique_id"
                  className="text-sm font-medium text-gray-700"
                >
                  Payment Unique ID
                </Label>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label="About Payment Unique ID"
                      className="rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 cursor-help"
                    >
                      <Info className="h-4 w-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right" className="max-w-xs">
                    <p>A unique identifier used for payment processing</p>
                  </TooltipContent>
                </Tooltip>
                <span className="text-red-500 ml-1 text-sm">*</span>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <Input
                  id="unique_id"
                  name="unique_id"
                  type="text"
                  value={formData.unique_id || ""}
                  onChange={(e) =>
                    handleInputChange("unique_id", e.target.value)
                  }
                  required
                  aria-invalid={errors["unique_id"] ? "true" : "false"}
                  aria-describedby={
                    errors["unique_id"] ? "unique_id-error" : undefined
                  }
                  placeholder={
                    uniqueIdUnavailable
                      ? "Unique ID not available"
                      : "Enter payment unique ID"
                  }
                  className={`w-full border ${errors["unique_id"]
                    ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                    : "border-gray-300"
                    } disabled:bg-gray-50 disabled:text-gray-700 disabled:border-gray-300 disabled:opacity-100`}
                  disabled={
                    !!prefilledUniqueId ||
                    (uniqueIdUnavailable && !formData.unique_id)
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  className="sm:w-40"
                  onClick={() => {
                    // setBankSearchQuery(formData.unique_id || user?.email || "");
                    setBankSearchQuery("");
                    setUniqueIdModalOpen(true);
                  }}
                >
                  Search user
                </Button>
              </div>
              {errors["unique_id"] && (
                <p
                  className="text-red-500 text-sm mt-1"
                  role="alert"
                  id={`unique_id-error`}
                >
                  {errors["unique_id"]}
                </p>
              )}

              {uniqueIdUnavailable && !formData.unique_id && (
                <p className="text-xs text-muted-foreground">
                  Unique ID is not available for your login email. Please search
                  for a user.
                </p>
              )}

              {(selectedUniqueIdUser || prefilledUniqueId) && (
                <div className="text-sm">
                  <p className="mt-1 text-xs text-muted-foreground">
                    Pre-filled Payment Unique ID; allows searching and replacing
                    with another user’s Unique ID.
                  </p>
                </div>
              )}
            </div>

            <Dialog
              open={uniqueIdModalOpen}
              onOpenChange={setUniqueIdModalOpen}
            >
              <DialogContent className="sm:max-w-xl">
                <DialogHeader>
                  <DialogTitle>Select a user</DialogTitle>
                  <DialogDescription>
                    Search by name, email, or Unique ID and click a row to
                    autofill the payment Unique ID.
                  </DialogDescription>
                </DialogHeader>

                <div className="space-y-3">
                  <Input
                    autoFocus
                    value={bankSearchQuery}
                    onChange={(e) => setBankSearchQuery(e.target.value)}
                    placeholder="Search by name, email, or Unique ID"
                  />

                  {bankSearchError && (
                    <p className="text-sm text-red-600">{bankSearchError}</p>
                  )}

                  <div className="max-h-80 overflow-y-auto rounded-md border bg-gray-50">
                    {bankSearchLoading ? (
                      <div className="px-3 py-4">
                        {[...Array(5)].map((_, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between gap-3 py-3"
                          >
                            <div className="flex flex-col gap-2 w-2/3">
                              <Skeleton className="h-4 w-32" />
                              <Skeleton className="h-3 w-40" />
                            </div>
                            <div className="flex flex-col items-end gap-2 w-1/3">
                              <Skeleton className="h-4 w-20" />
                              <Skeleton className="h-3 w-24" />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : bankSearchResults.length === 0 &&
                      bankSearchQuery.trim() ? (
                      <p className="px-3 py-4 text-sm text-gray-600">
                        No matching users found.
                      </p>
                    ) : bankSearchResults.length === 0 ? (
                      <p className="px-3 py-4 text-sm text-gray-400">
                        Type to search users.
                      </p>
                    ) : (
                      <div className="divide-y">
                        {bankSearchResults.map((row) => {
                          const advanceUniqueId =
                            row.advance_unique_id ||
                            row.bankDetails?.advanceUniqueId ||
                            null;

                          return (
                            <div key={row.id} className="w-full px-3 py-3">
                              <div className="space-y-3">
                                <button
                                  type="button"
                                  onClick={() => handleUniqueIdSelect(row)}
                                  className="flex w-full items-center justify-between gap-3 rounded-lg border bg-white px-3 py-3 text-left shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-200 cursor-pointer"
                                >
                                  <div className="min-w-0">
                                    <p className="text-sm font-semibold text-gray-900">
                                      {row.account_holder || "Unnamed account"}
                                    </p>
                                    <p className="text-xs text-gray-600 break-all">
                                      {row.email || "No email available"}
                                    </p>
                                  </div>
                                  <div className="shrink-0 text-right">
                                    <p className="font-mono text-sm text-gray-900">
                                      {row.unique_id || "—"}
                                    </p>
                                    {row.bank_name && (
                                      <p className="text-[11px] text-gray-500">
                                        {row.bank_name}
                                      </p>
                                    )}
                                  </div>
                                </button>

                                {row.direct_payment && (
                                  <button
                                    type="button"
                                    onClick={() => handleDirectPaymentSelect(row)}
                                    className="flex w-full flex-col rounded-lg border bg-white px-3 py-3 text-left shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-200 cursor-pointer disabled:cursor-not-allowed disabled:opacity-60"
                                  >
                                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-700">
                                      Direct Payment
                                    </p>
                                    <p className="mt-2 inline-flex items-center rounded-md bg-emerald-50 px-2 py-1 font-mono text-sm font-semibold text-emerald-800 ring-1 ring-inset ring-emerald-100">
                                      {row.direct_payment || "Direct payment not available"}
                                    </p>
                                  </button>
                                )}

                                {advanceUniqueId && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleAdvanceUniqueIdSelect(
                                        row,
                                        advanceUniqueId
                                      )
                                    }
                                    className="flex w-full flex-col rounded-lg border bg-white px-3 py-3 text-left shadow-sm hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-200 cursor-pointer"
                                  >
                                    <p className="text-xs font-semibold uppercase tracking-wide text-gray-700">
                                      Advance Unique ID
                                    </p>
                                    <p className="mt-2 inline-flex items-center rounded-md bg-blue-50 px-2 py-1 font-mono text-sm font-semibold text-blue-800 ring-1 ring-inset ring-blue-100">
                                      {advanceUniqueId}
                                    </p>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <DialogFooter>
                  <Button
                    type="button"
                    onClick={() => setUniqueIdModalOpen(false)}
                    className="cursor-pointer"
                  >
                    Close
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* Matching expense details Popup */}
            <Dialog
              open={duplicateDialogOpen}
              onOpenChange={(open) => {
                setDuplicateDialogOpen(open);
                if (!open) setDuplicateMatchDetails([]);
              }}
            >
              <DialogContent className="sm:max-w-2xl max-h-[85vh] overflow-hidden">
                <DialogHeader>
                  <DialogTitle>Duplicate Expense Entry Detected</DialogTitle>
                  <DialogDescription>
                    All matching receipt or voucher entries found for your account.
                  </DialogDescription>
                </DialogHeader>

                {duplicateMatchDetails.length > 0 && (
                  <div className="max-h-[50vh] overflow-y-auto overscroll-contain space-y-3 pr-1">
                    {duplicateMatchDetails.map((match, index) => (
                      <div
                        key={`${match.matchedSource || "source"}-${match.matchedExpenseId}-${index}`}
                        className="rounded-md border bg-gray-50 p-4 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-3 text-sm">
                          <span className="text-gray-600">Matched By</span>
                          <span className="font-medium text-gray-900">
                            {match.matchedBy || "Voucher Details"}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 text-sm">
                          <span className="text-gray-600">Expense Type</span>
                          <span className="font-medium text-gray-900">
                            {match.expenseType}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 text-sm">
                          <span className="text-gray-600">Project of Expense</span>
                          <span className="font-medium text-gray-900">
                            {match.location}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 text-sm">
                          <span className="text-gray-600">Amount</span>
                          <span className="font-medium text-gray-900">
                            ₹{match.amount}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 text-sm">
                          <span className="text-gray-600">Date</span>
                          <span className="font-medium text-gray-900">
                            {formatDuplicateDate(match.date)}
                          </span>
                        </div>
                        {match.matchedReceiptFile && (
                          <div className="flex items-center justify-between gap-3 text-sm">
                            <span className="text-gray-600">Matched Receipt</span>
                            <span className="font-medium text-gray-900 text-right break-all">
                              {match.matchedReceiptFile}
                            </span>
                          </div>
                        )}
                        {match.matchedVoucherFile && (
                          <div className="flex items-center justify-between gap-3 text-sm">
                            <span className="text-gray-600">Matched Voucher</span>
                            <span className="font-medium text-gray-900 text-right break-all">
                              {match.matchedVoucherFile}
                            </span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}

                <DialogFooter>
                  <Button
                    type="button"
                    onClick={() => {
                      setDuplicateDialogOpen(false);
                      setDuplicateMatchDetails([]);
                    }}
                    className="cursor-pointer"
                  >
                    Close
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            <Dialog open={oooModalOpen} onOpenChange={setOooModalOpen}>
              <DialogContent className="sm:max-w-md">
                <DialogHeader>
                  <DialogTitle>Approver On Leave</DialogTitle>
                  <DialogDescription>
                    <strong className="text-black">{oooApproverName}</strong> is on leave<strong className="text-black">{oooLeaveDuration ? ` (${oooLeaveDuration})` : ""}</strong>. Please select another approver name on the Approver dropdown.
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter>
                  <Button onClick={() => setOooModalOpen(false)}>OK</Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>

            {/* Merged Receipt PDF Preview & Verification Modal */}
            <Dialog
              open={previewPdfModal.open}
              onOpenChange={(open) =>
                setPreviewPdfModal((prev) => ({ ...prev, open }))
              }
            >
              <DialogContent className="sm:max-w-4xl max-h-[90vh] flex flex-col p-0 sm:p-0 bg-white text-gray-900 overflow-hidden shadow-2xl">
                <DialogHeader className="p-4 pb-3 border-b bg-gray-50/80 pr-10 text-left">
                  <DialogTitle className="text-base font-semibold text-gray-900 truncate">
                    {previewPdfModal.title}
                  </DialogTitle>
                  <div className="flex flex-wrap items-center justify-between gap-2 mt-1 text-xs text-gray-500">
                    <DialogDescription asChild>
                      <span>
                        {previewPdfModal.pageImages && previewPdfModal.pageImages.length > 0
                          ? `${previewPdfModal.pageImages.length} page${previewPdfModal.pageImages.length > 1 ? "s" : ""} in merged PDF`
                          : "Verify all pages of your merged receipt PDF before submitting."}
                      </span>
                    </DialogDescription>
                    {previewPdfModal.url && (
                      <a
                        href={previewPdfModal.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-blue-600 hover:text-blue-700 hover:underline font-medium inline-flex items-center gap-1 border border-blue-700 rounded-md px-1 py-1"
                      >
                        Open in new tab
                      </a>
                    )}
                  </div>
                </DialogHeader>
                <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-gray-100/70 max-h-[calc(90vh-80px)]">
                  {previewPdfModal.pageImages && previewPdfModal.pageImages.length > 0 ? (
                    previewPdfModal.pageImages.map((imgSrc, idx) => (
                      <div
                        key={idx}
                        className="bg-white rounded-lg shadow-sm border border-gray-200 overflow-hidden flex flex-col items-center p-3"
                      >
                        <div className="w-full flex items-center justify-between pb-2 mb-2 border-b text-xs text-gray-500 font-medium">
                          <span>Page {idx + 1} of {previewPdfModal.pageImages?.length}</span>
                        </div>
                        <img
                          src={imgSrc}
                          alt={`Receipt page ${idx + 1}`}
                          className="max-w-full h-auto object-contain rounded"
                        />
                      </div>
                    ))
                  ) : (
                    <div className="w-full h-[60vh] bg-white rounded border overflow-hidden">
                      <iframe
                        src={`${previewPdfModal.url}#toolbar=0&navpanes=0&scrollbar=1`}
                        className="w-full h-full border-0"
                        title="Receipt PDF Preview"
                      />
                    </div>
                  )}
                </div>
              </DialogContent>
            </Dialog>


            {/* Event Selection */}
            <div className="p-4 bg-blue-50/50 rounded-lg border border-blue-100 mb-6">
              <div className="flex items-center space-x-3 mb-2">
                <CalendarIcon className="h-5 w-5 text-blue-500" />
                <Label
                  htmlFor="event_id"
                  className="text-sm font-medium text-gray-900"
                >
                  Expense Event
                </Label>
              </div>
              <Select
                value={formData.event_id || "none"}
                onValueChange={(value) =>
                  handleInputChange("event_id", value === "none" ? "" : value)
                }
              >
                <SelectTrigger id="event_id" className="w-full">
                  <SelectValue placeholder="Select expense type (optional)" />
                </SelectTrigger>
                <SelectContent
                  searchPlaceholder="Search event..."
                  searchValue={searchQueries["event_id"] || ""}
                  onSearchChange={(v) => handleSearchChange("event_id", v)}
                >
                  <SelectItem value="none">No event</SelectItem>
                  {events
                    .filter((event) => event.title.toLowerCase().includes((searchQueries["event_id"] || "").toLowerCase()))
                    .map((event) => (
                      <SelectItem key={event.id} value={event.id}>
                        {event.title} (
                        {new Date(event.start_date).toLocaleDateString()} -{" "}
                        {new Date(event.end_date).toLocaleDateString()})
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-gray-600 mt-2">
                {selectedEvent ? (
                  <span>
                    This expense will be added to the event:{" "}
                    <strong>{selectedEvent.title}</strong>
                  </span>
                ) : (
                  "Group your expense under an event for better organization"
                )}
              </p>
            </div>

            {/* Location of Expense */}
            {columns.map((col) => {
              if (!col.visible || col.key !== "location") return null;

              return (
                <div key={col.key} className="mb-6">
                  <div className="space-y-2">
                    <Label
                      htmlFor={col.key}
                      className="text-sm font-medium text-gray-700"
                    >
                      {col.label}
                      {col.required && (
                        <span className="text-red-500 ml-1 text-sm">*</span>
                      )}
                    </Label>
                    {col.type === "dropdown" && col.options && (
                      <Select
                        value={formData[col.key] || ""}
                        onValueChange={(value: string) =>
                          handleInputChange(col.key, value)
                        }
                      >
                        <SelectTrigger
                          id={col.key}
                          className={`w-full ${errors[col.key]
                            ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                            : ""
                            }`}
                        >
                          <SelectValue placeholder="Please Select" />
                        </SelectTrigger>
                        <SelectContent
                          searchPlaceholder={`Search ${col.label?.toLowerCase() || "option"}...`}
                          searchValue={searchQueries[col.key] || ""}
                          onSearchChange={(v) => handleSearchChange(col.key, v)}
                        >
                          {col.options
                            .filter((option: any) => {
                              const label = typeof option === "string" ? option : option.label;
                              return String(label).toLowerCase().includes((searchQueries[col.key] || "").toLowerCase());
                            })
                            .map((option: any) => {
                              const value =
                                typeof option === "string"
                                  ? option
                                  : option.value;
                              const label =
                                typeof option === "string"
                                  ? option
                                  : option.label;
                              return (
                                <SelectItem key={value} value={value}>
                                  {label}
                                </SelectItem>
                              );
                            })}
                        </SelectContent>
                      </Select>
                    )}
                    {col.type === "text" && (
                      <Input
                        id={col.key}
                        name={col.key}
                        type="text"
                        value={formData[col.key] || ""}
                        onChange={(e) =>
                          handleInputChange(col.key, e.target.value)
                        }
                        className={`w-full ${errors[col.key]
                          ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                          : ""
                          }`}
                        placeholder={`Enter ${col.label}`}
                      />
                    )}
                    {errors[col.key] && (
                      <p
                        className="text-red-500 text-sm mt-1"
                        role="alert"
                        id={`${col.key}-error`}
                      >
                        {errors[col.key]}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}

            {/* Expense Type, Amount, Date, Approver, Description */}
            <div className="space-y-6">
              {/* Grid Row: Date and Approver */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {columns.map((col) => {
                  if (
                    !col.visible ||
                    !["date", "dropdown", "expense_type", "number"].includes(
                      col.type
                    ) ||
                    !["date", "approver", "expense_type", "amount"].includes(
                      col.key
                    )
                  )
                    return null;

                  return (
                    <div key={col.key} className="space-y-2">
                      <Label
                        htmlFor={col.key}
                        className="text-sm font-medium text-gray-700"
                      >
                        {col.label}
                        {col.required && (
                          <span className="text-red-500 ml-1 text-sm">*</span>
                        )}
                      </Label>

                      {/* Date Input */}
                      {col.type === "date" && (
                        <>
                          <Input
                            id={col.key}
                            name={col.key}
                            type="date"
                            value={formData[col.key] || ""}
                            onChange={(e) =>
                              handleInputChange(col.key, e.target.value)
                            }
                            className={`relative w-full overflow-hidden pr-10 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:right-3 [&::-webkit-calendar-picker-indicator]:left-auto [&::-webkit-calendar-picker-indicator]:cursor-pointer ${errors[col.key]
                              ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                              : ""
                              }`}
                            min={dateBounds.min}
                            max={dateBounds.max}
                          />
                          {errors[col.key] && (
                            <p
                              className="text-red-500 text-sm mt-1"
                              role="alert"
                              id={`${col.key}-error`}
                            >
                              {errors[col.key]}
                            </p>
                          )}
                          <p className="text-xs text-gray-600">
                            Reimbursement bill uploading date / vendor invoice date
                          </p>
                        </>
                      )}

                      {/* Approver Input */}
                      {col.type === "dropdown" && col.key === "approver" && (
                        <>
                          {(() => {
                            const approverOptions =
                              getLocationSpecificApproverOptions("approver");
                            const approverUnavailable =
                              isLocationApproverUnavailable("approver");

                            return (
                              <Select
                                value={formData.approver || ""}
                                onValueChange={(value: string) =>
                                  handleInputChange(col.key, value)
                                }
                              >
                                <SelectTrigger
                                  id={col.key}
                                  className={`w-full ${errors[col.key]
                                    ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                    : ""
                                    }`}
                                >
                                  <SelectValue
                                    placeholder={
                                      approverUnavailable
                                        ? "Not Availble"
                                        : "Select approver"
                                    }
                                  />
                                </SelectTrigger>
                                <SelectContent>
                                  {approverOptions.map(
                                    (option: any) => {
                                      const value =
                                        typeof option === "string"
                                          ? option
                                          : option.value;
                                      const label =
                                        typeof option === "string"
                                          ? option
                                          : option.label;
                                      return (
                                        <SelectItem key={value} value={value}>
                                          {label}
                                        </SelectItem>
                                      );
                                    }
                                  )}
                                </SelectContent>
                              </Select>
                            );
                          })()}
                          {errors[col.key] && (
                            <p
                              className="text-red-500 text-sm mt-1"
                              role="alert"
                              id={`${col.key}-error`}
                            >
                              {errors[col.key]}
                            </p>
                          )}
                          <p className="text-xs text-gray-600">
                            Approver is auto-filled based on the selected Project of Expense and Expense Type
                          </p>
                        </>
                      )}

                      {/* Dropdown Input (non-approver) */}
                      {col.type === "dropdown" && col.key !== "approver" && col.options && (
                        <>
                          <Select
                            value={formData[col.key] || ""}
                            onValueChange={(value: string) =>
                              handleInputChange(col.key, value)
                            }
                          >
                            <SelectTrigger
                              id={col.key}
                              className={`w-full ${errors[col.key]
                                ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                : ""
                                }`}
                            >
                              <SelectValue placeholder="Please Select" />
                            </SelectTrigger>
                            <SelectContent
                              searchPlaceholder={`Search ${col.label?.toLowerCase() || "option"}...`}
                              searchValue={searchQueries[col.key] || ""}
                              onSearchChange={(v) => handleSearchChange(col.key, v)}
                            >
                              {col.options
                                .filter((option: any) => {
                                  const label = typeof option === "string" ? option : option.label;
                                  return String(label).toLowerCase().includes((searchQueries[col.key] || "").toLowerCase());
                                })
                                .map((option: any) => {
                                  const value =
                                    typeof option === "string"
                                      ? option
                                      : option.value;
                                  const label =
                                    typeof option === "string"
                                      ? option
                                      : option.label;
                                  return (
                                    <SelectItem key={value} value={value}>
                                      {label}
                                    </SelectItem>
                                  );
                                })}
                            </SelectContent>
                          </Select>
                          {errors[col.key] && (
                            <p
                              className="text-red-500 text-sm mt-1"
                              role="alert"
                              id={`${col.key}-error`}
                            >
                              {errors[col.key]}
                            </p>
                          )}
                          {(col.key === "expense_type" ||
                            col.label?.trim().toLowerCase() ===
                            "expense type") && (
                              <p className="text-xs text-gray-600">
                                Unsure about any expense type or abbreviation? Check the Abbreviations tab for details.
                              </p>
                            )}
                        </>
                      )}

                      {/* Expense Type Dropdown */}
                      {col.type === "expense_type" && col.options && (
                        <>
                          <Select
                            value={formData[col.key] || ""}
                            onValueChange={(value: string) =>
                              handleInputChange(col.key, value)
                            }
                          >
                            <SelectTrigger
                              id={col.key}
                              className={`w-full ${errors[col.key]
                                ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                : ""
                                }`}
                            >
                              <SelectValue placeholder="Select expense type" />
                            </SelectTrigger>
                            <SelectContent
                              searchPlaceholder={`Search ${col.label?.toLowerCase() || "expense type"}...`}
                              searchValue={searchQueries[col.key] || ""}
                              onSearchChange={(v) => handleSearchChange(col.key, v)}
                            >
                              {col.options
                                .filter((option: any) => {
                                  const label = typeof option === "string" ? option : option.label;
                                  return String(label).toLowerCase().includes((searchQueries[col.key] || "").toLowerCase());
                                })
                                .map((option: any) => {
                                  const value =
                                    typeof option === "string"
                                      ? option
                                      : option.value;
                                  const label =
                                    typeof option === "string"
                                      ? option
                                      : option.label;
                                  return (
                                    <SelectItem key={value} value={value}>
                                      {label}
                                    </SelectItem>
                                  );
                                })}
                            </SelectContent>
                          </Select>
                          {errors[col.key] && (
                            <p
                              className="text-red-500 text-sm mt-1"
                              role="alert"
                              id={`${col.key}-error`}
                            >
                              {errors[col.key]}
                            </p>
                          )}
                        </>
                      )}

                      {/* Amount Input */}
                      {col.type === "number" && (
                        <>
                          <Input
                            id={col.key}
                            name={col.key}
                            type="number"
                            value={formData[col.key] || ""}
                            onChange={(e) =>
                              handleInputChange(
                                col.key,
                                e.target.value === "" ? "" : Math.round(parseFloat(e.target.value))
                              )
                            }

                            className={`w-full ${errors[col.key]
                              ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                              : ""
                              }`}
                            placeholder="Enter amount"
                          />
                          {col.key === "amount" && (
                            <p className="text-xs text-gray-500 mt-1">
                              Decimal values are automatically rounded off.
                            </p>
                          )}
                          {errors[col.key] && (
                            <p
                              className="text-red-500 text-sm mt-1"
                              role="alert"
                              id={`${col.key}-error`}
                            >
                              {errors[col.key]}
                            </p>
                          )}

                        </>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2">
                <Label
                  htmlFor="purpose_of_expense"
                  className="text-sm font-medium text-gray-700"
                >
                  Purpose of Expense
                  <span className="text-red-500 ml-1 text-sm">*</span>
                </Label>
                <Textarea
                  id="purpose_of_expense"
                  name="purpose_of_expense"
                  value={formData.purpose_of_expense || ""}
                  onChange={(e) =>
                    handleInputChange("purpose_of_expense", e.target.value)
                  }
                  className={`w-full min-h-[50px] ${
                    errors.purpose_of_expense
                      ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                      : ""
                  }`}
                  placeholder="Type the purpose of this expense..."
                />
                <p className="text-xs text-gray-600">
                  Mention proper reason for this expense ( Finance team bootcamp, supporting neugo ops, etc)
                </p>
                {errors.purpose_of_expense && (
                  <p
                    className="text-red-500 text-sm"
                    role="alert"
                    id="purpose_of_expense-error"
                  >
                    {errors.purpose_of_expense}
                  </p>
                )}
              </div>

              {/* Full Width Description */}
              {columns.map((col) => {
                if (!col.visible || col.key !== "description") return null;

                return (
                  <div key={col.key} className="space-y-2">
                    <Label
                      htmlFor={col.key}
                      className="text-sm font-medium text-gray-700"
                    >
                      {col.label}
                      {col.required && (
                        <span className="text-red-500 ml-1 text-sm">*</span>
                      )}
                    </Label>
                    <Textarea
                      id={col.key}
                      name={col.key}
                      value={formData[col.key] || ""}
                      onChange={(e) =>
                        handleInputChange(col.key, e.target.value)
                      }
                      className={`w-full min-h-[75px] ${errors[col.key]
                        ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                        : ""
                        }`}
                      placeholder="Brief description of this expense report..."
                    />
                    {errors[col.key] && (
                      <p
                        className="text-red-500 text-sm mt-1"
                        role="alert"
                        id={`${col.key}-error`}
                      >
                        {errors[col.key]}
                      </p>
                    )}
                    <p className="text-xs text-gray-600">
                      Purpose of the expense, related activity/program, amount spent, number of people involved etc...
                    </p>
                  </div>
                );
              })}
              {/* Text and Number Fields (e.g., New, New One) */}
              {customFields.map((col) => {
                if (
                  !col.visible ||
                  col.key === "location" ||
                  ![
                    "text",
                    "number",
                    "date",
                    "textarea",
                    "dropdown",
                    "radio",
                    "checkbox",
                  ].includes(col.type)
                )
                  return null;

                // Show the "Expense Credit Person" field (from Settings)
                // only when Payment Unique ID is "Direct Payment"
                const isExpenseCreditPersonField =
                  col.key === "expense_credit_person" ||
                  col.label?.trim().toLowerCase() === "expense credit person";

                const isProjectOfExpenseField =
                  col.key === "location" ||
                  col.label?.trim().toLowerCase() === "project of expense";

                if (
                  isExpenseCreditPersonField &&
                  !isDirectPaymentValue(formData.unique_id || "")
                ) {
                  return null;
                }

                return (
                  <div key={col.key} className="space-y-2">
                    <Label
                      htmlFor={col.key}
                      className="text-sm font-medium text-gray-700"
                    >
                      {col.label}
                      {col.required && (
                        <span className="text-red-500 ml-1 text-sm">*</span>
                      )}
                    </Label>
                    {col.type === "text" && (
                      <Input
                        id={col.key}
                        name={col.key}
                        type={col.type}
                        value={formData[col.key] || ""}
                        onChange={(e) =>
                          handleInputChange(col.key, e.target.value)
                        }
                        className={`w-full ${errors[col.key]
                          ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                          : ""
                          }`}
                        placeholder={`Enter ${col.label}`}
                      />
                    )}
                    {col.type === "number" && (
                      <Input
                        id={col.key}
                        name={col.key}
                        type={col.type}
                        value={formData[col.key] || ""}
                        onChange={(e) =>
                          handleInputChange(
                            col.key,
                            col.type === "number"
                              ? parseFloat(e.target.value)
                              : e.target.value
                          )
                        }
                        className={`w-full ${errors[col.key]
                          ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                          : ""
                          }`}
                        placeholder={`Enter ${col.label}`}
                      />
                    )}
                    {col.type === "date" && (
                      <Input
                        id={col.key}
                        name={col.key}
                        type="date"
                        value={formData[col.key] || ""}
                        onChange={(e) =>
                          handleInputChange(col.key, e.target.value)
                        }
                        className={`relative w-full overflow-hidden pr-10 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:right-3 [&::-webkit-calendar-picker-indicator]:left-auto [&::-webkit-calendar-picker-indicator]:cursor-pointer ${errors[col.key]
                          ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                          : ""
                          }`}
                        min={dateBounds.min}
                        max={dateBounds.max}
                      />
                    )}
                    {col.type === "textarea" && (
                      <Textarea
                        id={col.key}
                        name={col.key}
                        value={formData[col.key] || ""}
                        onChange={(e) =>
                          handleInputChange(col.key, e.target.value)
                        }
                        className={`w-full min-h-[75px] ${errors[col.key]
                          ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                          : ""
                          }`}
                        placeholder="Brief description of this expense report..."
                      />
                    )}
                    {col.type === "dropdown" && col.options && (
                      <>
                        {(() => {
                          const isSecondApproverField =
                            col.key === "second_approver_id";
                          const optionsToRender = isSecondApproverField
                            ? getLocationSpecificApproverOptions(
                              "second_approver_id"
                            )
                            : col.options;
                          const secondApproverUnavailable =
                            isSecondApproverField &&
                            isLocationApproverUnavailable(
                              "second_approver_id"
                            );

                          return (
                            <Select
                              value={formData[col.key] || ""}
                              onValueChange={(value: string) =>
                                handleInputChange(col.key, value)
                              }
                            >
                              <SelectTrigger
                                id={col.key}
                                className={`w-full ${errors[col.key]
                                  ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                  : ""
                                  }`}
                              >
                                <SelectValue
                                  placeholder={
                                    secondApproverUnavailable
                                      ? "Not Availble"
                                      : "Please Select"
                                  }
                                />
                              </SelectTrigger>
                              <SelectContent
                                searchPlaceholder={`Search ${col.label?.toLowerCase() || "option"}...`}
                                searchValue={searchQueries[col.key] || ""}
                                onSearchChange={(v) => handleSearchChange(col.key, v)}
                              >
                                {col.options
                                  .filter((option: any) => {
                                    const label = typeof option === "string" ? option : option.label;
                                    return String(label).toLowerCase().includes((searchQueries[col.key] || "").toLowerCase());
                                  })
                                  .map((option: any) => {
                                    const value =
                                      typeof option === "string"
                                        ? option
                                        : option.value;
                                    const label =
                                      typeof option === "string"
                                        ? option
                                        : option.label;
                                    return (
                                      <SelectItem key={value} value={value}>
                                        {label}
                                      </SelectItem>
                                    );
                                  })}
                              </SelectContent>
                            </Select>
                          );
                        })()}
                      </>
                    )}
                    {col.type === "radio" && col.options && (
                      <div className="space-y-1">
                        {col.options.map((option: any) => {
                          const value =
                            typeof option === "string" ? option : option.value;
                          const label =
                            typeof option === "string" ? option : option.label;
                          return (
                            <div
                              key={value}
                              className="flex items-center space-x-2"
                            >
                              <input
                                type="radio"
                                id={`${col.key}-${value}`}
                                name={col.key}
                                value={value}
                                checked={formData[col.key] === value}
                                onChange={() =>
                                  handleInputChange(col.key, value)
                                }
                                className="h-4 w-4 text-blue-600 border-gray-300"
                              />
                              <label
                                htmlFor={`${col.key}-${value}`}
                                className="text-sm text-gray-700"
                              >
                                {label}
                              </label>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {col.type === "checkbox" && col.options && (
                      <div className="space-y-2">
                        {col.options.map((option: any) => {
                          const value =
                            typeof option === "string" ? option : option.value;
                          const label =
                            typeof option === "string" ? option : option.label;

                          // Get current selected values (as an array)
                          const selectedValues: string[] =
                            formData[col.key] || [];

                          const isChecked = selectedValues.includes(value);

                          const handleCheckboxChange = (checked: boolean) => {
                            const updatedValues = checked
                              ? [...selectedValues, value]
                              : selectedValues.filter((v) => v !== value);

                            handleInputChange(col.key, updatedValues);
                          };

                          return (
                            <div
                              key={value}
                              className="flex items-center space-x-2"
                            >
                              <input
                                type="checkbox"
                                id={`${col.key}-${value}`}
                                name={`${col.key}-${value}`}
                                checked={isChecked}
                                onChange={(e) =>
                                  handleCheckboxChange(e.target.checked)
                                }
                                className="h-4 w-4 text-blue-600 border-gray-300 rounded"
                              />
                              <label
                                htmlFor={`${col.key}-${value}`}
                                className="text-sm text-gray-700"
                              >
                                {label}
                              </label>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {errors[col.key] && (
                      <p
                        className="text-red-500 text-sm mt-1"
                        role="alert"
                        id={`${col.key}-error`}
                      >
                        {errors[col.key]}
                      </p>
                    )}
                    {isProjectOfExpenseField && (
                      <p className="text-xs text-gray-600">
                        Unsure about any project of expense? Check the Abbreviations tab for details.
                      </p>
                    )}
                  </div>
                );
                return null;
              })}
            </div>

            <div className="space-y-4">
              <div className="p-4 bg-gray-50/50 rounded-lg border">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <svg
                      className="h-5 w-5 shrink-0 text-gray-400"
                      viewBox="0 0 24 24"
                      fill="none"
                      xmlns="http://www.w3.org/2000/svg"
                      aria-hidden="true"
                    >
                      <path
                        d="M8 7H16M8 12H16M8 17H12M19 3H5C3.89543 3 3 3.89543 3 5V19C3 20.1046 3.89543 21 5 21H19C20.1046 21 21 20.1046 21 19V5C21 3.89543 20.1046 3 19 3Z"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <Label
                      htmlFor="voucher-switch"
                      className="text-sm font-medium leading-snug text-gray-900 cursor-pointer"
                    >
                      No receipt? Create a voucher instead
                    </Label>
                  </div>
                  <Switch
                    checked={voucherModalOpen}
                    className="cursor-pointer"
                    onCheckedChange={handleVoucherToggle}
                    id="voucher-switch"
                  />
                </div>

                {!voucherModalOpen && (
                  <div className="mt-4">
                    <Label
                      htmlFor="receipt"
                      className="text-sm font-medium text-gray-700"
                    >
                      Receipt <span className="text-red-500 ml-0.5">*</span>
                    </Label>
                    <div className="mt-2">
                      <Input
                        id="receipt"
                        name="receipt"
                        type="file"
                        multiple
                        accept="image/*,application/pdf"
                        onChange={(e) => handleFileChange(e)}
                        required={!voucherModalOpen}
                        aria-invalid={errors["receipt"] ? "true" : "false"}
                        aria-describedby={
                          errors["receipt"] ? "receipt-error" : undefined
                        }
                        className={
                          errors["receipt"]
                            ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                            : ""
                        }
                      />
                      <p className="text-xs text-gray-600 mt-1">
                        Upload receipts. Multiple files will be merged into a single PDF.
                      </p>
                      {errors["receipt"] && (
                        <p
                          id="receipt-error"
                          className="text-red-500 text-sm mt-1"
                          role="alert"
                        >
                          {errors["receipt"]}
                        </p>
                      )}

                      <div className="text-sm text-muted-foreground mt-1 flex items-center justify-between gap-2">
                        <span className="min-w-0 break-all">{receiptFile ? receiptFile.name : "No file chosen"}</span>
                        {isReceiptProcessing ? (
                          <span className="shrink-0 text-xs text-blue-700 font-medium flex items-center gap-1">
                            <Spinner className="w-3 h-3 animate-spin" /> Merging into PDF...
                          </span>
                        ) : receiptFile ? (
                          <span className="shrink-0 text-xs text-emerald-700 font-medium">
                            PDF Ready
                          </span>
                        ) : null}
                      </div>
                    </div>
                    {receiptPreview && (
                      <div className="mt-2.5">
                        <div className="p-3 bg-gray-50 rounded-md border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                          <div className="flex items-center gap-2 min-w-0 w-full sm:w-auto">
                            <FileText className="w-4 h-4 text-red-500 shrink-0" />
                            <p className="text-sm text-gray-700 font-medium truncate">
                              {receiptFile?.name || "Merged Receipt PDF"}
                            </p>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                setPreviewPdfModal({
                                  open: true,
                                  url: receiptPreview,
                                  title: receiptFile?.name || "Receipt PDF Preview",
                                  pageImages: receiptPageImages,
                                })
                              }
                              className="text-xs h-7 px-2.5 text-blue-600 border-blue-200 hover:bg-blue-50"
                            >
                              Preview & Verify PDF
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setReceiptFile(null);
                                setReceiptPreview(null);
                              }}
                              className="text-xs h-7 px-2 text-red-600 border border-red-300"
                            >
                              Clear
                            </Button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {voucherModalOpen && (
                <VoucherForm
                  formData={formData}
                  onInputChange={handleInputChange}
                  userRole={userRole}
                  savedUserSignature={savedUserSignature}
                  selectedEvent={
                    selectedEvent
                      ? {
                        start_date: selectedEvent.start_date,
                        end_date: selectedEvent.end_date,
                      }
                      : undefined
                  }
                  errors={errors}
                  onPreviewPdf={(params) =>
                    setPreviewPdfModal({
                      open: true,
                      url: params.url,
                      title: params.title,
                      pageImages: params.pageImages,
                    })
                  }
                />
              )}
            </div>

            {/* Expense Items Section */}
            {expenseItems.length > 0 && (
              <div className="space-y-6">
                {expenseItems.map((id, index) => (
                  <div key={id} className="border-t pt-5 sm:rounded-lg sm:border sm:bg-card sm:p-5">
                    <div className="flex justify-between items-center gap-2 mb-3">
                      <h2 className="subsection-heading">
                        Expense {index + 2}
                      </h2>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => deleteItem(id)}
                        className="size-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                        title="Delete"
                        aria-label={`Delete expense ${index + 2}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </div>

                    {/* Location of Expense */}
                    {customFields
                      .filter((col) => col.visible && col.key === "location")
                      .map((col) => (
                        <div key={col.key} className="space-y-2 mb-5">
                          <Label
                            htmlFor={`${col.key}-${id}`}
                            className="text-sm font-medium text-gray-700"
                          >
                            {col.label}
                            {col.required && (
                              <span className="text-red-500 ml-1 text-sm">*</span>
                            )}
                          </Label>

                          {col.type === "dropdown" && col.options && (
                            <Select
                              value={String(
                                getExpenseItemValue(
                                  id,
                                  col.key as keyof ExpenseItemData
                                ) || ""
                              )}
                              onValueChange={(value: string) =>
                                handleExpenseItemChange(
                                  id,
                                  col.key as keyof ExpenseItemData,
                                  value
                                )
                              }
                            >
                              <SelectTrigger
                                id={`${col.key}-${id}`}
                                className={`w-full ${errors[`${col.key}-${id}`]
                                  ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                  : ""
                                  }`}
                              >
                                <SelectValue placeholder="Please Select" />
                              </SelectTrigger>
                              <SelectContent
                                searchPlaceholder={`Search ${col.label?.toLowerCase() || "option"}...`}
                                searchValue={searchQueries[`${col.key}-${id}`] || ""}
                                onSearchChange={(v) => handleSearchChange(`${col.key}-${id}`, v)}
                              >
                                {col.options
                                  .filter((option: any) => {
                                    const label = typeof option === "string" ? option : option.label;
                                    return String(label).toLowerCase().includes((searchQueries[`${col.key}-${id}`] || "").toLowerCase());
                                  })
                                  .map((option: any) => {
                                    const value =
                                      typeof option === "string"
                                        ? option
                                        : option.value;
                                    const label =
                                      typeof option === "string"
                                        ? option
                                        : option.label;
                                    return (
                                      <SelectItem key={value} value={value}>
                                        {label}
                                      </SelectItem>
                                    );
                                  })}
                              </SelectContent>
                            </Select>
                          )}

                          {col.type === "text" && (
                            <Input
                              id={`${col.key}-${id}`}
                              name={`${col.key}-${id}`}
                              type="text"
                              value={String(
                                getExpenseItemValue(
                                  id,
                                  col.key as keyof ExpenseItemData
                                ) || ""
                              )}
                              onChange={(e) =>
                                handleExpenseItemChange(
                                  id,
                                  col.key as keyof ExpenseItemData,
                                  e.target.value
                                )
                              }
                              className={`w-full ${errors[`${col.key}-${id}`]
                                ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                : ""
                                }`}
                              placeholder={`Enter ${col.label}`}
                            />
                          )}

                          {errors[`${col.key}-${id}`] && (
                            <p className="text-red-500 text-sm mt-1" role="alert" id={`${col.key}-${id}-error`}>
                              {errors[`${col.key}-${id}`]}
                            </p>
                          )}
                        </div>
                      ))}

                    {/* Expense Type, Amount, Date */}
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      {columns
                        .filter(
                          (col) =>
                            col.visible &&
                            ["dropdown", "date", "number"].includes(col.type) &&
                            defaultSystemFields.includes(col.key)
                        )
                        .sort((a, b) => {
                          const order: Record<string, number> = {
                            expense_type: 0,
                            amount: 1,
                            date: 2,
                            approver: 3,
                          };
                          const aOrder = order[a.key] ?? 99;
                          const bOrder = order[b.key] ?? 99;
                          return aOrder - bOrder;
                        })
                        .map((col) => (
                          <div
                            key={col.key}
                            className="space-y-2"
                          >
                            <Label
                              htmlFor={`${col.key}-${id}`}
                              className="text-sm font-medium text-gray-700"
                            >
                              {col.label}
                              {col.required && (
                                <span className="text-red-500 ml-1 text-sm">
                                  *
                                </span>
                              )}
                            </Label>

                            {/* Dropdown */}
                            {col.type === "dropdown" && col.key === "approver" && (
                              <>
                                {(() => {
                                  const selectedItemLocation = String(
                                    getExpenseItemValue(
                                      id,
                                      "location" as keyof ExpenseItemData
                                    ) || ""
                                  );
                                  const selectedItemExpenseType = String(
                                    getExpenseItemValue(
                                      id,
                                      "expense_type" as keyof ExpenseItemData
                                    ) || ""
                                  );
                                  const approverOptions =
                                    getLocationSpecificApproverOptions(
                                      "approver",
                                      selectedItemLocation,
                                      selectedItemExpenseType
                                    );
                                  const approverUnavailable =
                                    isLocationApproverUnavailable(
                                      "approver",
                                      selectedItemLocation,
                                      selectedItemExpenseType
                                    );

                                  return (
                                    <Select
                                      value={String(
                                        getExpenseItemValue(
                                          id,
                                          "approver" as keyof ExpenseItemData
                                        ) || ""
                                      )}
                                      onValueChange={(value: string) =>
                                        handleExpenseItemChange(
                                          id,
                                          "approver" as keyof ExpenseItemData,
                                          value
                                        )
                                      }
                                    >
                                      <SelectTrigger
                                        id={`${col.key}-${id}`}
                                        className={`w-full ${errors[`${col.key}-${id}`]
                                          ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                          : ""
                                          }`}
                                      >
                                        <SelectValue
                                          placeholder={
                                            approverUnavailable
                                              ? "Not Availble"
                                              : "Select approver"
                                          }
                                        />
                                      </SelectTrigger>
                                      <SelectContent>
                                        {approverOptions.map((option: any) => {
                                          const value =
                                            typeof option === "string"
                                              ? option
                                              : option.value;
                                          const label =
                                            typeof option === "string"
                                              ? option
                                              : option.label;
                                          return (
                                            <SelectItem key={value} value={value}>
                                              {label}
                                            </SelectItem>
                                          );
                                        })}
                                      </SelectContent>
                                    </Select>
                                  );
                                })()}
                                {errors[`${col.key}-${id}`] && (
                                  <p className="text-red-500 text-sm">
                                    {errors[`${col.key}-${id}`]}
                                  </p>
                                )}
                                <p className="text-xs text-gray-600">
                                  Approver is auto-filled based on the selected Project of Expense and Expense Type
                                </p>
                              </>
                            )}

                            {col.type === "dropdown" && col.key !== "approver" && col.options && (
                              <>
                                <Select
                                  value={
                                    getExpenseItemValue(id, col.key as keyof ExpenseItemData) !==
                                      undefined &&
                                      getExpenseItemValue(id, col.key as keyof ExpenseItemData) !==
                                      null
                                      ? String(
                                        getExpenseItemValue(
                                          id,
                                          col.key as keyof ExpenseItemData
                                        )
                                      )
                                      : undefined
                                  }
                                  onValueChange={(value) =>
                                    handleExpenseItemChange(
                                      id,
                                      col.key as keyof ExpenseItemData,
                                      value
                                    )
                                  }
                                >
                                  <SelectTrigger
                                    id={`${col.key}-${id}`}
                                    className={`w-full ${errors[`${col.key}-${id}`]
                                      ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                      : ""
                                      }`}
                                  >
                                    <SelectValue placeholder={`Select ${col.label?.toLowerCase() || "option"}`} />
                                  </SelectTrigger>
                                  <SelectContent
                                    searchPlaceholder={`Search ${col.label?.toLowerCase() || "option"}...`}
                                    searchValue={searchQueries[`${id}-${col.key}`] || ""}
                                    onSearchChange={(v) => handleSearchChange(`${id}-${col.key}`, v)}
                                  >
                                    {col.options
                                      .filter((option: any) => {
                                        const label = typeof option === "string" ? option : option.label;
                                        return String(label).toLowerCase().includes((searchQueries[`${id}-${col.key}`] || "").toLowerCase());
                                      })
                                      .map((option: any) => {
                                        const value =
                                          typeof option === "string"
                                            ? option
                                            : option.value;
                                        const label =
                                          typeof option === "string"
                                            ? option
                                            : option.label;
                                        return (
                                          <SelectItem key={value} value={value}>
                                            {label}
                                          </SelectItem>
                                        );
                                      })}
                                  </SelectContent>
                                </Select>
                                {errors[`${col.key}-${id}`] && (
                                  <p className="text-red-500 text-sm">
                                    {errors[`${col.key}-${id}`]}
                                  </p>
                                )}
                                {(col.key === "expense_type" ||
                                  col.label?.trim().toLowerCase() ===
                                  "expense type") && (
                                    <p className="text-xs text-gray-600">
                                      Unsure about any expense type or abbreviation? Check the Abbreviations tab for details.
                                    </p>
                                  )}
                              </>
                            )}

                            {/* Date */}
                            {col.type === "date" && (
                              <>
                                <Input
                                  id={`${col.key}-${id}`}
                                  name={col.key}
                                  type="date"
                                  value={getExpenseItemValue(id, "date")}
                                  onChange={(e) =>
                                    handleExpenseItemChange(
                                      id,
                                      "date",
                                      e.target.value
                                    )
                                  }
                                  className={`relative w-full overflow-hidden pr-10 [&::-webkit-calendar-picker-indicator]:absolute [&::-webkit-calendar-picker-indicator]:right-3 [&::-webkit-calendar-picker-indicator]:left-auto [&::-webkit-calendar-picker-indicator]:cursor-pointer ${errors[`${col.key}-${id}`]
                                    ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                    : ""
                                    }`}
                                  min={dateBounds.min}
                                  max={dateBounds.max}
                                />
                                {errors[`${col.key}-${id}`] && (
                                  <p className="text-red-500 text-sm">
                                    {errors[`${col.key}-${id}`]}
                                  </p>
                                )}
                                <p className="text-xs text-gray-600">
                                  Reimbursement bill uploading date / vendor invoice date
                                </p>
                              </>
                            )}

                            {/* Number */}
                            {col.type === "number" && (
                              <>
                                <Input
                                  id={`${col.key}-${id}`}
                                  name={col.key}
                                  type="number"
                                  placeholder="Enter amount"
                                  value={getExpenseItemValue(id, "amount")}
                                  onChange={(e) =>
                                    handleExpenseItemChange(
                                      id,
                                      "amount",
                                      e.target.value === "" ? "" : Math.round(parseFloat(e.target.value))
                                    )
                                  }

                                  className={`w-full ${errors[`${col.key}-${id}`]
                                    ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                    : ""
                                    }`}
                                />
                                {col.key === "amount" && (
                                  <p className="text-xs text-gray-500 mt-1">
                                    Decimal values are automatically rounded off.
                                  </p>
                                )}
                                {errors[`${col.key}-${id}`] && (
                                  <p className="text-red-500 text-sm">
                                    {errors[`${col.key}-${id}`]}
                                  </p>
                                )}

                              </>
                            )}
                          </div>
                        ))}
                    </div>

                    <div className="space-y-2 mt-5">
                      <Label
                        htmlFor={`purpose_of_expense-${id}`}
                        className="text-sm font-medium text-gray-700"
                      >
                        Purpose of Expense
                        <span className="text-red-500 ml-1 text-sm">*</span>
                      </Label>
                      <Textarea
                        id={`purpose_of_expense-${id}`}
                        name="purpose_of_expense"
                        value={getExpenseItemValue(id, "purpose_of_expense")}
                        onChange={(e) =>
                          handleExpenseItemChange(
                            id,
                            "purpose_of_expense",
                            e.target.value
                          )
                        }
                        className={`w-full min-h-[50px] ${
                          errors[`purpose_of_expense-${id}`]
                            ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                            : ""
                        }`}
                        placeholder="Type the purpose of this expense..."
                      />
                      <p className="text-xs text-gray-600">
                        Mention proper reason for this expense ( Finance team bootcamp, supporting neugo ops, etc)
                      </p>
                      {errors[`purpose_of_expense-${id}`] && (
                        <p className="text-red-500 text-sm" role="alert">
                          {errors[`purpose_of_expense-${id}`]}
                        </p>
                      )}
                    </div>

                    {/* Description (full width) */}
                    {columns.map((col) => {
                      if (
                        !col.visible ||
                        col.type !== "textarea" ||
                        col.key === "approver" ||
                        !defaultSystemFields.includes(col.key)
                      )
                        return null;

                      return (
                        <div key={col.key} className="space-y-2 mt-5">
                          <Label
                            htmlFor={`${col.key}-${id}`}
                            className="text-sm font-medium text-gray-700"
                          >
                            {col.label}
                            {col.required && (
                              <span className="text-red-500 ml-1 text-sm">
                                *
                              </span>
                            )}
                          </Label>
                          <Textarea
                            id={`${col.key}-${id}`}
                            name={col.key}
                            value={getExpenseItemValue(id, "description")}
                            onChange={(e) =>
                              handleExpenseItemChange(
                                id,
                                "description",
                                e.target.value
                              )
                            }
                            className={`w-full min-h-[75px] ${errors[`${col.key}-${id}`]
                              ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                              : ""
                              }`}
                            placeholder="Brief description of this expense report..."
                          />
                          <p className="text-xs text-gray-600">
                            Purpose of the expense, related activity/program, amount spent, number of people involved etc...
                          </p>
                          {errors[`${col.key}-${id}`] && (
                            <p className="text-red-500 text-sm">
                              {errors[`${col.key}-${id}`]}
                            </p>
                          )}
                        </div>
                      );
                    })}
                    {/* Text and Number Fields (e.g., New, New One) */}
                    {customFields.map((col) => {
                      if (
                        !col.visible ||
                        col.key === "location" ||
                        ![
                          "text",
                          "number",
                          "date",
                          "textarea",
                          "dropdown",
                          "radio",
                          "checkbox",
                        ].includes(col.type)
                      )
                        return null;

                      // Item-level Expense Credit Person: only for Direct Payment
                      const isExpenseCreditPersonField =
                        col.key === "expense_credit_person" ||
                        col.label?.trim().toLowerCase() ===
                        "expense credit person";
                      const isProjectOfExpenseField =
                        col.key === "location" ||
                        col.label?.trim().toLowerCase() === "project of expense";
                      const itemIsDirectPayment = isDirectPaymentValue(
                        expenseItemsData[id]?.unique_id ||
                        formData.unique_id ||
                        ""
                      );

                      if (isExpenseCreditPersonField && !itemIsDirectPayment) {
                        return null;
                      }

                      return (
                        <div key={col.key} className="space-y-2 mt-5">
                          <Label
                            htmlFor={`${col.key}-${id}`}
                            className="text-sm font-medium text-gray-700"
                          >
                            {col.label}
                            {col.required && (
                              <span className="text-red-500 ml-1 text-sm">
                                *
                              </span>
                            )}
                          </Label>
                          {col.type === "text" && (
                            <Input
                              id={`${col.key}-${id}`}
                              name={col.key}
                              type={col.type}
                              value={
                                getExpenseItemValue(
                                  id,
                                  col.key as keyof ExpenseItemData
                                ) || ""
                              }
                              onChange={(e) =>
                                handleExpenseItemChange(
                                  id,
                                  col.key as keyof ExpenseItemData,
                                  e.target.value
                                )
                              }
                              className={`w-full ${errors[`${col.key}-${id}`]
                                ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                : ""
                                }`}
                              placeholder={`Enter ${col.label}`}
                            />
                          )}
                          {col.type === "number" && (
                            <Input
                              id={`${col.key}-${id}`}
                              name={col.key}
                              type={col.type}
                              value={
                                getExpenseItemValue(
                                  id,
                                  col.key as keyof ExpenseItemData
                                ) || ""
                              }
                              onChange={(e) =>
                                handleExpenseItemChange(
                                  id,
                                  col.key as keyof ExpenseItemData,
                                  col.type === "number"
                                    ? parseFloat(e.target.value)
                                    : e.target.value
                                )
                              }
                              className={`w-full ${errors[`${col.key}-${id}`]
                                ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                : ""
                                }`}
                              placeholder={`Enter ${col.label}`}
                            />
                          )}
                          {col.type === "date" && (
                            <Input
                              id={`${col.key}-${id}`}
                              name={col.key}
                              type="date"
                              value={
                                getExpenseItemValue(
                                  id,
                                  col.key as keyof ExpenseItemData
                                ) || ""
                              }
                              onChange={(e) =>
                                handleExpenseItemChange(
                                  id,
                                  col.key as keyof ExpenseItemData,
                                  e.target.value
                                )
                              }
                              className={`w-full ${errors[`${col.key}-${id}`]
                                ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                : ""
                                }`}
                            />
                          )}
                          {col.type === "textarea" && (
                            <Textarea
                              id={`${col.key}-${id}`}
                              name={col.key}
                              value={
                                getExpenseItemValue(
                                  id,
                                  col.key as keyof ExpenseItemData
                                ) || ""
                              }
                              onChange={(e) =>
                                handleExpenseItemChange(
                                  id,
                                  col.key as keyof ExpenseItemData,
                                  e.target.value
                                )
                              }
                              className={`w-full min-h-[75px] ${errors[`${col.key}-${id}`]
                                ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                : ""
                                }`}
                              placeholder="Brief description of this expense report..."
                            />
                          )}
                          {col.type === "dropdown" && col.options && (
                            <>
                              {(() => {
                                const isSecondApproverField =
                                  col.key === "second_approver_id";
                                const selectedItemLocation = String(
                                  getExpenseItemValue(
                                    id,
                                    "location" as keyof ExpenseItemData
                                  ) || ""
                                );
                                const selectedItemExpenseType = String(
                                  getExpenseItemValue(
                                    id,
                                    "expense_type" as keyof ExpenseItemData
                                  ) || ""
                                );
                                const optionsToRender = isSecondApproverField
                                  ? getLocationSpecificApproverOptions(
                                    "second_approver_id",
                                    selectedItemLocation,
                                    selectedItemExpenseType
                                  )
                                  : col.options;
                                const secondApproverUnavailable =
                                  isSecondApproverField &&
                                  isLocationApproverUnavailable(
                                    "second_approver_id",
                                    selectedItemLocation,
                                    selectedItemExpenseType
                                  );

                                return (
                                  <Select
                                    value={String(
                                      getExpenseItemValue(
                                        id,
                                        col.key as keyof ExpenseItemData
                                      ) || ""
                                    )}
                                    onValueChange={(value: string) =>
                                      handleExpenseItemChange(
                                        id,
                                        col.key as keyof ExpenseItemData,
                                        value
                                      )
                                    }
                                  >
                                    <SelectTrigger
                                      id={`${col.key}-${id}`}
                                      className={`w-full ${errors[`${col.key}-${id}`]
                                        ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                        : ""
                                        }`}
                                    >
                                      <SelectValue
                                        placeholder={
                                          secondApproverUnavailable
                                            ? "Not Availble"
                                            : "Please Select"
                                        }
                                      />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {col.options.map((option: any) => {
                                        const value =
                                          typeof option === "string"
                                            ? option
                                            : option.value;
                                        const label =
                                          typeof option === "string"
                                            ? option
                                            : option.label;
                                        return (
                                          <SelectItem key={value} value={value}>
                                            {label}
                                          </SelectItem>
                                        );
                                      })}
                                    </SelectContent>
                                  </Select>
                                );
                              })()}
                            </>
                          )}

                          {col.type === "radio" && col.options && (
                            <div className="space-y-1">
                              {col.options.map((option: any) => {
                                const value =
                                  typeof option === "string"
                                    ? option
                                    : option.value;
                                const label =
                                  typeof option === "string"
                                    ? option
                                    : option.label;
                                const currentValue = getExpenseItemValue(
                                  id,
                                  col.key as keyof ExpenseItemData
                                );
                                const selectedRadioValue =
                                  typeof currentValue === "string" ||
                                    typeof currentValue === "number"
                                    ? String(currentValue)
                                    : "";
                                return (
                                  <div
                                    key={value}
                                    className="flex items-center space-x-2"
                                  >
                                    <input
                                      type="radio"
                                      id={`${col.key}-${value}-${id}`} // Include itemId in id for uniqueness
                                      name={`${col.key}-${id}`} // Include itemId in name to create separate radio groups
                                      value={value}
                                      checked={
                                        getExpenseItemValue(
                                          id,
                                          col.key as keyof ExpenseItemData
                                        ) === value
                                      }
                                      onChange={() =>
                                        handleExpenseItemChange(
                                          id,
                                          col.key as keyof ExpenseItemData,
                                          value
                                        )
                                      }
                                      className="h-4 w-4 text-blue-600 border-gray-300"
                                    />
                                    <label
                                      htmlFor={`${col.key}-${value}-${id}`}
                                      className="text-sm text-gray-700"
                                    >
                                      {label}
                                    </label>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {col.type === "checkbox" && col.options && (
                            <div className="space-y-2">
                              {col.options.map((option: any) => {
                                const value =
                                  typeof option === "string"
                                    ? option
                                    : option.value;
                                const label =
                                  typeof option === "string"
                                    ? option
                                    : option.label;

                                // Get current selected values (as an array)
                                const rawValue = getExpenseItemValue(
                                  id,
                                  col.key as keyof ExpenseItemData
                                );
                                const selectedValues: string[] = Array.isArray(
                                  rawValue
                                )
                                  ? rawValue
                                  : [];

                                const isChecked =
                                  selectedValues.includes(value);

                                const handleCheckboxChange = (
                                  checked: boolean
                                ) => {
                                  const updatedValues = checked
                                    ? [...selectedValues, value]
                                    : selectedValues.filter((v) => v !== value);

                                  handleExpenseItemChange(
                                    id,
                                    col.key as keyof ExpenseItemData,
                                    updatedValues
                                  );
                                };

                                return (
                                  <div
                                    key={value}
                                    className="flex items-center space-x-2"
                                  >
                                    <input
                                      type="checkbox"
                                      id={`${col.key}-${value}`}
                                      name={`${col.key}-${value}`}
                                      checked={isChecked}
                                      onChange={(e) =>
                                        handleCheckboxChange(e.target.checked)
                                      }
                                      className="h-4 w-4 text-blue-600 border-gray-300 rounded"
                                    />
                                    <label
                                      htmlFor={`${col.key}-${value}`}
                                      className="text-sm text-gray-700"
                                    >
                                      {label}
                                    </label>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {errors[`${col.key}-${id}`] && (
                            <p
                              className="text-red-500 text-sm mt-1"
                              role="alert"
                              id={`${col.key}-${id}-error`}
                            >
                              {errors[`${col.key}-${id}`]}
                            </p>
                          )}
                          {isProjectOfExpenseField && (
                            <p className="text-xs text-gray-600">
                              Unsure about any project of expense? Check the Abbreviations tab for details.
                            </p>
                          )}
                        </div>
                      );
                      return null;
                    })}

                    {/* Receipt Upload */}
                    <div className="space-y-2 mt-5">
                      <Label className="text-sm font-medium text-gray-700">
                        Receipt
                      </Label>

                      <div className="p-4 bg-gray-50/50 rounded-lg border">
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-3">
                            <svg
                              className="h-5 w-5 shrink-0 text-gray-400"
                              viewBox="0 0 24 24"
                              fill="none"
                              xmlns="http://www.w3.org/2000/svg"
                              aria-hidden="true"
                            >
                              <path
                                d="M8 7H16M8 12H16M8 17H12M19 3H5C3.89543 3 3 3.89543 3 5V19C3 20.1046 3.89543 21 5 21H19C20.1046 21 21 20.1046 21 19V5C21 3.89543 20.1046 3 19 3Z"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              />
                            </svg>
                            <Label
                              htmlFor={`voucher-switch-${id}`}
                              className="text-sm font-medium leading-snug text-gray-900 cursor-pointer"
                            >
                              No receipt? Create a voucher instead
                            </Label>
                          </div>
                          <Switch
                            checked={voucherModalOpenMap[id] || false}
                            className="cursor-pointer"
                            onCheckedChange={() => toggleVoucherModal(id)}
                            id={`voucher-switch-${id}`}
                          />
                        </div>

                        {!voucherModalOpenMap[id] && (
                          <div className="mt-4">
                            <Label
                              htmlFor={`receipt-${id}`}
                              className="text-sm font-medium text-gray-700"
                            >
                              Receipt{" "}
                              <span className="text-red-500 ml-0.5">*</span>
                            </Label>
                            <div className="mt-2">
                              <Input
                                id={`receipt-${id}`}
                                name="receipt"
                                type="file"
                                multiple
                                accept="image/*,application/pdf"
                                onChange={(e) => handleFileChanges(e, id)}
                                required={!voucherModalOpenMap[id]}
                                aria-invalid={
                                  errors[`receipt-${id}`] ? "true" : "false"
                                }
                                aria-describedby={
                                  errors[`receipt-${id}`]
                                    ? `receipt-${id}-error`
                                    : undefined
                                }
                                className={
                                  errors[`receipt-${id}`]
                                    ? "border-red-500 focus:border-red-500 focus:ring-red-500"
                                    : ""
                                }
                              />
                              <p className="text-xs text-gray-600 mt-1">
                                Upload receipts. Multiple files will be merged into a single PDF.
                              </p>
                              {errors[`receipt-${id}`] && (
                                <p
                                  id={`receipt-${id}-error`}
                                  className="text-red-500 text-sm mt-1"
                                  role="alert"
                                >
                                  {errors[`receipt-${id}`]}
                                </p>
                              )}

                              <div className="text-sm text-muted-foreground mt-1 flex items-center justify-between gap-2">
                                <span className="min-w-0 break-all">
                                  {receiptFiles[id] && receiptFiles[id]!.name
                                    ? receiptFiles[id]!.name
                                    : "No file chosen"}
                                </span>
                                {receiptProcessingMap[id] ? (
                                  <span className="shrink-0 text-xs text-blue-700 font-medium flex items-center gap-1">
                                    <Spinner className="w-3 h-3 animate-spin" /> Merging into PDF...
                                  </span>
                                ) : receiptFiles[id] ? (
                                  <span className="shrink-0 text-xs text-emerald-700 font-medium flex items-end">
                                    PDF Ready
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            {receiptPreviews[id] && (
                              <div className="mt-2.5">
                                <div className="p-3 bg-gray-50 rounded-md border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                                  <div className="flex items-center gap-2 min-w-0 w-full sm:w-auto">
                                    <FileText className="w-4 h-4 text-red-500 shrink-0" />
                                    <p className="text-sm text-gray-700 font-medium truncate">
                                      {receiptFiles[id]?.name || "Merged Receipt PDF"}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      onClick={() =>
                                        setPreviewPdfModal({
                                          open: true,
                                          url: receiptPreviews[id]!,
                                          title:
                                            receiptFiles[id]?.name ||
                                            "Receipt PDF Preview",
                                          pageImages:
                                            receiptPageImagesMap[id] || [],
                                        })
                                      }
                                      className="text-xs h-7 px-2.5 text-blue-600 border-blue-200 hover:bg-blue-50"
                                    >
                                      Preview & Verify PDF
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        setReceiptFiles((prev) => {
                                          const updated = { ...prev };
                                          delete updated[id];
                                          return updated;
                                        });
                                        setReceiptPreviews((prev) => {
                                          const updated = { ...prev };
                                          delete updated[id];
                                          return updated;
                                        });
                                      }}
                                      className="text-xs h-7 px-2 text-red-600 border border-red-300"
                                    >
                                      Clear
                                    </Button>
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {voucherModalOpenMap[id] && (
                        <VoucherForm
                          formData={voucherDataMap[id] || {}}
                          onInputChange={(key, value) => {
                            setVoucherDataMap((prev) => ({
                              ...prev,
                              [id]: {
                                ...prev[id],
                                [key]: value,
                              },
                            }));
                            // Sync back to expense item if voucher date changes
                            if (key === "date") {
                              setExpenseItemsData((prev) => ({
                                ...prev,
                                [id]: {
                                  ...prev[id],
                                  date: value,
                                },
                              }));
                            }
                          }}
                          userRole={userRole}
                          savedUserSignature={savedUserSignature}
                          selectedEvent={
                            selectedEvent
                              ? {
                                start_date: selectedEvent.start_date,
                                end_date: selectedEvent.end_date,
                              }
                              : undefined
                          }
                          errors={errors}
                          expenseAmount={expenseItemsData[id]?.amount}
                          itemId={id}
                          onPreviewPdf={(params) =>
                            setPreviewPdfModal({
                              open: true,
                              url: params.url,
                              title: params.title,
                              pageImages: params.pageImages,
                            })
                          }
                        />
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            <Button
              type="button"
              onClick={handleAddItem}
              variant="outline"
              className="w-full sm:w-auto"
            >
              <Plus className="h-4 w-4" />
              Add Another Expense Item
            </Button>

            {/* Expense Signature Section - Only shown when voucher is not open */}
            {(() => {
              // Only show the signature section if *none* of the vouchers are open (i.e., for the main expense form)
              const anyVoucherOpen =
                Object.values(voucherModalOpenMap).some(Boolean);
              if (!anyVoucherOpen) {
                return (
                  <div ref={creatorSigRef} className={`p-4 bg-gray-50/50 rounded-lg border space-y-4 ${creatorHighlight ? 'ring-2 ring-yellow-400 animate-pulse' : ''}`}>
                    <div className="flex items-center space-x-3">
                      <svg
                        className="h-5 w-5 text-gray-500"
                        viewBox="0 0 24 24"
                        fill="none"
                        xmlns="http://www.w3.org/2000/svg"
                      >
                        <path
                          d="M15 12C15 13.6569 13.6569 15 12 15C10.3431 15 9 13.6569 9 12C9 10.3431 10.3431 9 12 9C13.6569 9 15 10.3431 15 12Z"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M12.5 18H5C3.89543 18 3 17.1046 3 16V8C3 6.89543 3.89543 6 5 6H19C20.1046 6 21 6.89543 21 8V13"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        <path
                          d="M16 20L19 17M19 17L22 20M19 17V15"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <Label className="text-sm font-medium text-gray-900">
                        Your Signature <span className="text-red-500">*</span>
                      </Label>
                    </div>

                    {loadingSignature ? (
                      <div className="flex items-center justify-center h-32 bg-gray-50 border rounded-lg">
                        <p className="text-sm text-gray-500">
                          Loading your signature...
                        </p>
                      </div>
                    ) : (
                      <SignaturePad
                        onSave={handleExpenseSignatureSave}
                        label="Your Signature"
                        signatureUrl={formData.expense_signature_preview}
                        userSignatureUrl={savedUserSignature || undefined}
                      />
                    )}

                    {savedUserSignature &&
                      formData.expense_signature_preview !==
                      savedUserSignature && (
                        <p className="text-xs text-blue-600">
                          * You're using a new signature. This will replace your
                          saved signature when you submit.
                        </p>
                      )}
                  </div>
                );
              }
              return null;
            })()}

            {/* Primary action repeated at the end of this long form (same handler as the header button). */}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                onClick={handleSubmit}
                disabled={saving}
                variant="neutral"
                className="w-full sm:w-auto"
              >
                {saveExpenseButtonContent}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import supabase from "@/lib/supabase";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import {
  Dialog,
  DialogContent,
  DialogTrigger,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
  DialogClose,
  DialogClose as DialogCloseButton,
} from "@/components/ui/dialog";
import { Pagination, usePagination } from "@/components/pagination";
import { isExportEnabled } from "@/lib/features";
import { toast } from "sonner";
import { useOrgStore } from "@/store/useOrgStore";
import { notFound, useParams, useRouter } from "next/navigation";
import { PageLoader } from "@/components/ui/page-loader";
import { Download, Pencil, Plus, Upload, AlertTriangle, CreditCard } from "lucide-react";
import { bankDocumentFiles } from "@/lib/db";
import { Spinner } from "@/components/ui/spinner";
import { PageHeader } from "@/components/page-header";
import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";

function DocumentLink({ url }: { url: string }) {
  const [isValid, setIsValid] = useState<boolean | null>(null);

  useEffect(() => {
    if (!url) {
      setIsValid(false);
      return;
    }
    fetch(url, { method: "HEAD" })
      .then((res) => {
        setIsValid(res.ok);
      })
      .catch(() => {
        setIsValid(false);
      });
  }, [url]);

  if (isValid === null) {
    return <span className="text-muted-foreground text-xs">Checking...</span>;
  }

  return isValid ? (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="text-blue-800 border border-blue-800 rounded px-2 py-1 hover:underline hover:border-transparent transition-colors"
    >
      View
    </a>
  ) : (
    <span className="text-muted-foreground">N/A</span>
  );
}

type BankDetail = {
  id: number;
  account_holder: string;
  account_number: string;
  ifsc_code: string;
  bank_name: string;
  email: string;
  unique_id: string;
  advance_unique_id: string;
  vendor_id?: string | null;
  pan?: string | null;
  nonfc_fcra?: string | null;
  direct_payment?: boolean | null;
  document_url?: string | null;
  user_id?: string | null;
};

// Wait until the org layout has loaded the role for this organisation before
// deciding. Calling notFound() earlier shows the 404 page, which replaces the
// layout, so the role would never load.
export default function BankDetailsPage() {
  const { userRole, organization } = useOrgStore();
  const params = useParams<{ slug: string }>();

  if (!userRole || organization?.slug !== params?.slug) {
    return <PageLoader />;
  }
  if (userRole !== "owner" && userRole !== "admin") {
    notFound();
  }
  return <BankDetails />;
}

function BankDetails() {
  const [data, setData] = useState<BankDetail[]>([]);
  const [allBankDetails, setAllBankDetails] = useState<BankDetail[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<BankDetail | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [showVerifyDialog, setShowVerifyDialog] = useState(false);
  const [showColumnsModal, setShowColumnsModal] = useState(false);
  const [showFormatModal, setShowFormatModal] = useState(false);
  // const [password, setPassword] = useState("");
  const [secret, setSecret] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [documentFile, setDocumentFile] = useState<File | null>(null);
  const [documentFileName, setDocumentFileName] = useState<string>("");

  // Use pagination hook
  const pagination = usePagination(data);

  // Reset page when search changes
  useEffect(() => {
    pagination.resetPage();
  }, [search]);

  const allColumns = [
    "Account Holder",
    "Account Number",
    "IFSC Code",
    "Bank Name",
    "Email",
    "Unique ID",
    "Advance Unique ID",
    "Vendor ID",
    "PAN",
    "NONFC/FCRA",
  ];
  const [selectedColumns, setSelectedColumns] = useState<string[]>(allColumns);

  const [form, setForm] = useState<Omit<BankDetail, "id">>({
    account_holder: "",
    account_number: "",
    ifsc_code: "",
    bank_name: "",
    email: "",
    unique_id: "",
    advance_unique_id: "",
    vendor_id: "",
    pan: "",
    nonfc_fcra: "",
    document_url: "",
    user_id: "",
  });
  const [errors, setErrors] = useState<{ [key: string]: string }>({});

  async function fetchAllBankDetails() {
    const { data: allData, error } = await supabase
      .from("bank_details")
      .select("*")
      .order("id", { ascending: false });

    if (!error && allData) {
      setAllBankDetails(allData);
    }
  }

  useEffect(() => {
    fetchAllBankDetails();
  }, []);

  useEffect(() => {
    fetchBankDetails();
  }, [search]);

  // Compute matching warnings:
  // - Account Number & IFSC Code are checked together to see if both already exist for an existing record
  // - Account Name, Bank Name, Email, Unique ID are checked for duplicate matches
  const { matchingWarnings, warningsByField } = useMemo(() => {
    if (!dialogOpen) return { matchingWarnings: [], warningsByField: {} };

    const warnings: {
      field: string;
      label: string;
      message: string;
      matchedWith?: string;
    }[] = [];
    const fieldMap: Record<string, string> = {};

    const accNum = (form.account_number || "").trim().toLowerCase();
    const ifsc = (form.ifsc_code || "").trim().toLowerCase();
    const bankName = (form.bank_name || "").trim().toLowerCase();

    // 1. Check Account Number, IFSC Code, and Bank Name together
    if (accNum && ifsc) {
      const bothMatches = allBankDetails.filter((b) => {
        if (editing && b.id === editing.id) return false;
        const bAcc = (b.account_number || "").trim().toLowerCase();
        const bIfsc = (b.ifsc_code || "").trim().toLowerCase();
        const bBank = (b.bank_name || "").trim().toLowerCase();

        if (bAcc !== accNum || bIfsc !== ifsc) return false;
        if (bankName && bBank && bBank !== bankName) return false;
        return true;
      });

      if (bothMatches.length > 0) {
        const holders = Array.from(
          new Set(bothMatches.map((m) => m.account_holder?.trim()).filter(Boolean))
        );
        const matchedWith =
          holders[0] || bothMatches[0].email || bothMatches[0].unique_id || "another record";
        const msg = `Already exists in record for ${matchedWith}`;

        warnings.push({
          field: "account_number_ifsc_bank",
          label: "Account Number, IFSC Code, Bank Name",
          message: msg,
          matchedWith,
        });
        fieldMap["account_number"] = msg;
        fieldMap["ifsc_code"] = msg;
        if (bankName) {
          fieldMap["bank_name"] = msg;
        }
      } else {
        // Combination doesn't match; check if Account Number alone matches another record
        const accMatches = allBankDetails.filter((b) => {
          if (editing && b.id === editing.id) return false;
          return (b.account_number || "").trim().toLowerCase() === accNum;
        });

        if (accMatches.length > 0) {
          const holders = Array.from(
            new Set(accMatches.map((m) => m.account_holder?.trim()).filter(Boolean))
          );
          const matchedWith = holders[0] || accMatches[0].email || "another record";
          const msg = `Already exists in record for ${matchedWith}`;

          warnings.push({
            field: "account_number",
            label: "Account Number",
            message: msg,
            matchedWith,
          });
          fieldMap["account_number"] = msg;
        }
      }
    } else if (accNum) {
      // Only Account Number is entered
      const accMatches = allBankDetails.filter((b) => {
        if (editing && b.id === editing.id) return false;
        return (b.account_number || "").trim().toLowerCase() === accNum;
      });

      if (accMatches.length > 0) {
        const holders = Array.from(
          new Set(accMatches.map((m) => m.account_holder?.trim()).filter(Boolean))
        );
        const matchedWith = holders[0] || accMatches[0].email || "another record";
        const msg = `Already exists in record for ${matchedWith}`;

        warnings.push({
          field: "account_number",
          label: "Account Number",
          message: msg,
          matchedWith,
        });
        fieldMap["account_number"] = msg;
      }
    }
    // If only IFSC or Bank Name is entered without Account Number, do NOT warn alone

    // 2. Check other fields: Account Holder, Email, Unique ID, Advance Unique ID
    const singleChecks: {
      key: keyof Omit<BankDetail, "id">;
      label: string;
      value: string;
    }[] = [
      { key: "account_holder", label: "Account Name", value: form.account_holder },
      { key: "email", label: "Email", value: form.email },
      { key: "unique_id", label: "Unique ID", value: form.unique_id },
      { key: "advance_unique_id", label: "Advance Unique ID", value: form.advance_unique_id },
    ];

    for (const check of singleChecks) {
      const val = (check.value || "").trim().toLowerCase();
      if (!val) continue;
      if (check.key === "advance_unique_id" && (val === "not available" || val === "n/a")) continue;

      const matches = allBankDetails.filter((b) => {
        if (editing && b.id === editing.id) return false;
        const targetVal = ((b as any)[check.key] || "").toString().trim().toLowerCase();
        if (check.key === "advance_unique_id" && (targetVal === "not available" || targetVal === "n/a")) return false;
        return targetVal === val;
      });

      if (matches.length > 0) {
        const holders = Array.from(
          new Set(matches.map((m) => m.account_holder?.trim()).filter(Boolean))
        );

        let message = "";
        if (check.key === "account_holder") {
          message = `Already matches an existing account name (${matches.length} record${matches.length > 1 ? "s" : ""})`;
        } else if (check.key === "bank_name") {
          message = `Already matches ${matches.length} existing record${matches.length > 1 ? "s" : ""}`;
        } else {
          const matchedWith =
            holders[0] || matches[0].email || matches[0].unique_id || "another record";
          message = `Already exists in record for ${matchedWith}`;
        }

        warnings.push({
          field: check.key,
          label: check.label,
          message,
          matchedWith:
            check.key === "bank_name" || check.key === "account_holder"
              ? undefined
              : holders[0] || matches[0].email || matches[0].unique_id,
        });
        fieldMap[check.key] = message;
      }
    }

    return { matchingWarnings: warnings, warningsByField: fieldMap };
  }, [dialogOpen, form, allBankDetails, editing]);

  async function fetchBankDetails() {
    setLoading(true);
    let query = supabase
      .from("bank_details")
      .select("*", { count: "exact" })
      .order("id", { ascending: false });

    if (search) {
      query = query.or(
        `account_holder.ilike.%${search}%,email.ilike.%${search}%`
      );
    }

    // Run the query without range - get all matching results
    const { data, error } = await query;

    if (error) {
      toast.error("Failed to fetch data");
      setLoading(false);
      return;
    }

    setData(data || []);
    setLoading(false);
  }

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm((prev) => ({ ...prev, [name]: value }));

    const newErrors = { ...errors };

    switch (name) {
      case "account_holder":
        if (!value.trim()) newErrors[name] = "Account holder is required";
        else if (value.length < 2) newErrors[name] = "Minimum 2 characters";
        else if (/^\d+$/.test(value))
          newErrors[name] = "Account holder cannot be only numbers";
        else delete newErrors[name];
        break;

      case "account_number":
        if (!value.trim()) newErrors[name] = "Account number is required";
        else if (!/^[a-zA-Z0-9]+$/.test(value))
          newErrors[name] = "Only letters and digits allowed";
        else if (value.length < 9 || value.length > 18)
          newErrors[name] = "Must be 9–18 characters";
        else delete newErrors[name];
        break;

      case "ifsc_code":
        if (!value.trim()) newErrors[name] = "IFSC code is required";
        else delete newErrors[name];
        break;

      case "bank_name":
        if (!value.trim()) newErrors[name] = "Bank name is required";
        else if (value.length < 3) newErrors[name] = "Minimum 3 characters";
        else delete newErrors[name];
        break;

      case "email":
        if (!value.trim()) newErrors[name] = "Email is required";
        else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))
          newErrors[name] = "Invalid email address";
        else delete newErrors[name];
        break;

      default:
        break;
    }

    setErrors(newErrors);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const newErrors: { [key: string]: string } = {};

    if (!form.account_holder.trim())
      newErrors.account_holder = "Account holder is required";
    else if (form.account_holder.length < 2)
      newErrors.account_holder = "Minimum 2 characters";

    if (!form.account_number.trim())
      newErrors.account_number = "Account number is required";
    else if (!/^[a-zA-Z0-9]+$/.test(form.account_number))
      newErrors.account_number = "Only letters and digits allowed";
    else if (form.account_number.length < 9 || form.account_number.length > 18)
      newErrors.account_number = "Must be 9–18 characters";

    if (!form.ifsc_code.trim()) newErrors.ifsc_code = "IFSC code is required";

    if (!form.bank_name.trim()) newErrors.bank_name = "Bank name is required";
    else if (form.bank_name.length < 3)
      newErrors.bank_name = "Minimum 3 characters";

    if (!form.email.trim()) newErrors.email = "Email is required";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email))
      newErrors.email = "Invalid email address";

    setErrors(newErrors);

    if (Object.keys(newErrors).length > 0) return;

    if (editing) {
      setShowVerifyDialog(true);
    } else {
      await saveForm();
    }
  };

  const saveForm = async () => {
    setIsSubmitting(true);
    let finalDocumentUrl = form.document_url;

    let user_id = form.user_id || null;
    if (!user_id && form.email) {
      const { data: profile } = await supabase
        .from("profiles")
        .select("user_id")
        .eq("email", form.email.trim())
        .maybeSingle();
      if (profile?.user_id) {
        user_id = profile.user_id;
      }
    }

    if (documentFile) {
      const toastId = toast.loading("Uploading document...");
      const uploadResult = await bankDocumentFiles.upload(documentFile, user_id);
      toast.dismiss(toastId);
      if (!uploadResult.success) {
        toast.error(uploadResult.error || "Failed to upload document");
        setIsSubmitting(false);
        return;
      }
      finalDocumentUrl = uploadResult.url;
    }

    const payload = {
      ...form,
      document_url: finalDocumentUrl
    };
    
    // Remove user_id from payload if it exists in form to avoid schema error
    if ('user_id' in payload) {
      delete (payload as any).user_id;
    }

    let res;
    if (editing) {
      res = await supabase
        .from("bank_details")
        .update(payload)
        .eq("id", editing.id);
    } else {
      res = await supabase.from("bank_details").insert(payload);
    }

    if (res.error) {
      console.error("Database Error:", res.error);
      toast.error(res.error.message || "Failed to save data");
      setIsSubmitting(false);
      return;
    }

    toast.success("Saved successfully");
    setEditing(null);
    setForm({
      account_holder: "",
      account_number: "",
      ifsc_code: "",
      bank_name: "",
      email: "",
      unique_id: "",
      advance_unique_id: "",
      vendor_id: "",
      pan: "",
      nonfc_fcra: "",
      document_url: "",
      user_id: "",
    });
    setDocumentFile(null);
    setDocumentFileName("");
    setErrors({});
    fetchBankDetails();
    fetchAllBankDetails();
    setDialogOpen(false);
    setIsSubmitting(false);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const allowedTypes = ['application/pdf'];
    if (!allowedTypes.includes(file.type)) {
      toast.error("Only PDF files are allowed");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      toast.error("File size must be under 5MB");
      return;
    }

    setDocumentFile(file);
    setDocumentFileName(file.name);
    toast.success("Document selected successfully");
  };

  const getColumnValue = (row: BankDetail, label: string) => {
    switch (label) {
      case "Account Holder":
        return row.account_holder || "";
      case "Account Number":
        return row.account_number || "";
      case "IFSC Code":
        return row.ifsc_code || "";
      case "Bank Name":
        return row.bank_name || "";
      case "Email":
        return row.email || "";
      case "Unique ID":
        return row.unique_id || "";
      case "Advance Unique ID":
        return row.advance_unique_id || "";
      case "Vendor ID":
        return row.vendor_id || "";
      case "PAN":
        return row.pan || "";
      case "NONFC/FCRA":
        return row.nonfc_fcra || "";
      default:
        return "";
    }
  };

  const exportToCSV = () => {
    if (data.length === 0) {
      toast.error("No bank details to export");
      return;
    }

    const headers = selectedColumns;
    const rows = data.map((row) =>
      headers.map((label) => getColumnValue(row, label))
    );

    const csvRows: string[] = [];
    csvRows.push(headers.map((h) => `"${h}"`).join(","));
    csvRows.push(
      ...rows.map((row) =>
        row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")
      )
    );

    const csvContent = csvRows.join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.setAttribute("href", url);
    link.setAttribute("download", "bank_details.csv");
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportToXLSX = () => {
    if (data.length === 0) {
      toast.error("No bank details to export");
      return;
    }

    const headers = selectedColumns;
    const rows = data.map((row) =>
      headers.map((label) => getColumnValue(row, label))
    );

    const sheetData = [headers, ...rows];
    const ws = XLSX.utils.aoa_to_sheet(sheetData);
    ws["!cols"] = headers.map(() => ({ wch: 24 }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Bank Details");

    const wbout = XLSX.write(wb, { bookType: "xlsx", type: "array" });
    const blob = new Blob([wbout], { type: "application/octet-stream" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "bank_details.xlsx";
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleExportCSV = () => {
    exportToCSV();
    setShowFormatModal(false);
  };

  const handleExportXLSX = () => {
    exportToXLSX();
    setShowFormatModal(false);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bank Details"
        description="Payee bank accounts used for reimbursement and advance payouts."
        actions={
          <Button
            onClick={() => {
              fetchAllBankDetails();
              setEditing(null);
              setForm({
                account_holder: "",
                account_number: "",
                ifsc_code: "",
                bank_name: "",
                email: "",
                unique_id: "",
                advance_unique_id: "",
                vendor_id: "",
                pan: "",
                nonfc_fcra: "",
                document_url: "",
                user_id: "",
              });
              setDocumentFile(null);
              setDocumentFileName("");
              setErrors({});
              setDialogOpen(true);
            }}
          >
            <Plus className="w-4 h-4" /> Add New
          </Button>
        }
      />

      {/* Add / Edit Form Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-2xl">
          <form onSubmit={handleSubmit} className="space-y-4">
            <DialogTitle className="subsection-heading">
              {editing ? "Edit Bank Detail" : "Add New Bank Detail"}
            </DialogTitle>

            {/* Warning banner when any of Account Name, Account Number, IFSC Code, Bank Name, Email, Unique ID matches */}
            {matchingWarnings.length > 0 && (
              <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-lg text-amber-900 text-sm space-y-2">
                <div className="flex items-center gap-2 font-semibold text-amber-800">
                  <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                  <span>
                    Warning: {matchingWarnings.length} matching detail{matchingWarnings.length > 1 ? "s" : ""} found with existing bank records
                  </span>
                </div>
                <ul className="list-disc list-inside text-xs space-y-1 text-amber-800/90 pl-1">
                  {matchingWarnings.map((warn, i) => (
                    <li key={i}>
                      <span className="font-semibold">{warn.label}:</span>{" "}
                      {warn.matchedWith ? (
                        <>
                          Already exists in record for{" "}
                          <strong className="font-bold text-amber-950">
                            &quot;{warn.matchedWith}&quot;
                          </strong>
                        </>
                      ) : (
                        warn.message
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {[
                { name: "account_holder", label: "Account Holder" },
                { name: "account_number", label: "Account Number" },
                { name: "ifsc_code", label: "IFSC Code" },
                { name: "bank_name", label: "Bank Name" },
                { name: "email", label: "Email" },
                { name: "unique_id", label: "Unique ID" },
                { name: "advance_unique_id", label: "Advance Unique ID" },
                { name: "vendor_id", label: "Vendor ID" },
                { name: "pan", label: "PAN" },
                { name: "nonfc_fcra", label: "NONFC/FCRA" },
              ].map(({ name, label }) => (
                <div key={name} className="min-w-0">
                  <label htmlFor={`bank-${name}`} className="block text-sm font-medium mb-1">
                    {label}
                  </label>
                  <Input
                    id={`bank-${name}`}
                    name={name}
                    value={(form as any)[name]}
                    onChange={handleInputChange}
                    className={cn(
                      errors[name]
                        ? "border-red-500 focus-visible:ring-red-500/30 focus-visible:border-red-500"
                        : warningsByField[name]
                        ? "border-amber-400 focus-visible:ring-amber-400/30 focus-visible:border-amber-400"
                        : ""
                    )}
                  />
                  {errors[name] && (
                    <p className="text-red-600 text-xs mt-1">{errors[name]}</p>
                  )}
                </div>
              ))}

              <div className="sm:col-span-2">
                <label htmlFor="fileUpload" className="block text-sm font-medium mb-1">Bank Document <span className="text-xs text-muted-foreground font-normal">(PDF only)</span></label>
                <div className="flex items-center gap-2">
                  {/* Visually hidden but focusable, so the upload works from the keyboard */}
                  <input
                    type="file"
                    id="fileUpload"
                    accept="application/pdf"
                    className="peer sr-only"
                    onChange={handleFileUpload}
                  />
                  <label
                    htmlFor="fileUpload"
                    className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium shadow-xs transition-[color,box-shadow] hover:bg-accent hover:text-accent-foreground peer-focus-visible:border-ring peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50"
                  >
                    <Upload className="w-4 h-4" />
                    {documentFileName ? "Change Document" : "Upload Document"}
                  </label>
                </div>
                {documentFileName ? (
                  <p className="text-sm text-muted-foreground mt-1 break-all">
                    Selected: {documentFileName}
                  </p>
                ) : form.document_url ? (
                  <p className="text-sm text-muted-foreground mt-1">
                    Upload a new PDF to replace the existing document.
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground mt-1">
                    Please upload a valid PDF document.
                  </p>
                )}
              </div>
            </div>

            <DialogFooter className="pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? (
                  <>
                    <Spinner size="sm" className="mr-2" /> Saving...
                  </>
                ) : editing ? (
                  "Update"
                ) : (
                  "Save"
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={showVerifyDialog} onOpenChange={setShowVerifyDialog}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold">
              Verify Identity
            </DialogTitle>
            <DialogDescription>
              Type <strong>CONFIRM UPDATE</strong> below to proceed.
            </DialogDescription>
          </DialogHeader>
          {/* Secret String */}
          <div>
            <label htmlFor="bank-verify-secret" className="block text-sm font-medium">
              Verification String
            </label>
            <Input
              id="bank-verify-secret"
              type="text"
              placeholder='Type "CONFIRM UPDATE"'
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
              className="mt-1"
            />
          </div>

          <DialogFooter className="mt-2">
            <Button
              variant="outline"
              onClick={() => setShowVerifyDialog(false)}
            >
              Cancel
            </Button>
            <Button
              onClick={async () => {
                if (secret !== "CONFIRM UPDATE") {
                  toast.error("Verification string must be CONFIRM UPDATE.");
                  return;
                }

                await saveForm();

                // ✅ Reset
                setShowVerifyDialog(false);
                setSecret("");
              }}
            >
              Verify & Update
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Columns Selection Modal */}
      <Dialog open={showColumnsModal} onOpenChange={setShowColumnsModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Select Columns to Export</DialogTitle>
          </DialogHeader>

          <div className="space-y-3">
            <div className="grid gap-3 max-h-[300px] overflow-auto">
              {allColumns.map((col) => (
                <label key={col} className="flex cursor-pointer items-center gap-2 text-sm">
                  <Checkbox
                    checked={selectedColumns.includes(col)}
                    onCheckedChange={(checked) => {
                      if (checked) {
                        setSelectedColumns((prev) => [...prev, col]);
                      } else {
                        setSelectedColumns((prev) =>
                          prev.filter((c) => c !== col)
                        );
                      }
                    }}
                  />
                  <span>{col}</span>
                </label>
              ))}
            </div>
          </div>

          <DialogFooter className="mt-4">
            <Button
              variant="outline"
              onClick={() => setShowColumnsModal(false)}
              className="cursor-pointer"
            >
              Back
            </Button>
            <Button
              onClick={() => {
                setShowColumnsModal(false);
                setShowFormatModal(true);
              }}
              disabled={selectedColumns.length === 0}
              className="cursor-pointer"
            >
              Download
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Format chooser modal: CSV or Excel */}
      <Dialog open={showFormatModal} onOpenChange={setShowFormatModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Choose export format</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              Which format would you like to download?
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => {
                  handleExportXLSX();
                }}
                disabled={selectedColumns.length === 0}
                className="cursor-pointer"
              >
                Microsoft Excel (.xlsx)
              </Button>
              <Button
                onClick={() => {
                  handleExportCSV();
                }}
                disabled={selectedColumns.length === 0}
                className="cursor-pointer"
              >
                CSV
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Search + Export */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Input
          type="text"
          placeholder="Search by account name or email..."
          aria-label="Search bank details by account name or email"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
          }}
          className="w-full sm:w-80"
        />
        {isExportEnabled && (
          <Button
            variant="outline"
            onClick={() => setShowColumnsModal(true)}
          >
            <Download className="w-4 h-4" /> Export Bank Details
          </Button>
        )}
      </div>

      {/* Table */}
      <div className="data-table-wrap @container max-h-[70vh]">
        <Table className="w-full text-sm">
          <TableHeader className="sticky top-0 z-10">
            <TableRow>
              <TableHead className="px-4 py-3">Account Name</TableHead>
              <TableHead className="px-4 py-3">Account Number</TableHead>
              <TableHead className="px-4 py-3">IFSC Code</TableHead>
              <TableHead className="px-4 py-3">Bank Name</TableHead>
              <TableHead className="px-4 py-3">Email</TableHead>
              <TableHead className="px-4 py-3">Unique ID</TableHead>
              <TableHead className="px-4 py-3">Advance Unique ID</TableHead>
              <TableHead className="px-4 py-3">Direct Payment</TableHead>
              <TableHead className="px-4 py-3">Vendor ID</TableHead>
              <TableHead className="px-4 py-3">PAN</TableHead>
              <TableHead className="px-4 py-3">NONFC/FCRA</TableHead>
              <TableHead className="px-4 py-3 text-center">Bank Document</TableHead>
              <TableHead className="px-4 py-3 text-center">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableSkeleton colSpan={13} rows={5} />
            ) : data.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={13} className="p-0">
                  {/* Pinned to the visible width so it stays in view in this wide table */}
                  <EmptyState
                    icon={CreditCard}
                    title="No bank details found"
                    description="Try a different name or email, or add a new bank detail."
                    className="sticky left-0 w-[100cqw]"
                  />
                </TableCell>
              </TableRow>
            ) : (
              pagination.paginatedData.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="px-4 py-3">
                    {row.account_holder}
                  </TableCell>
                  <TableCell className="px-4 py-3 font-mono">
                    {row.account_number}
                  </TableCell>
                  <TableCell className="px-4 py-3">{row.ifsc_code}</TableCell>
                  <TableCell className="px-4 py-3">{row.bank_name}</TableCell>
                  <TableCell className="px-4 py-3">{row.email}</TableCell>
                  <TableCell className="px-4 py-3 font-mono">
                    {row.unique_id}
                  </TableCell>
                  <TableCell className="px-4 py-3 font-mono">
                    {row.advance_unique_id || "N/A"}
                  </TableCell>
                  <TableCell className="px-4 py-3">
                    {row.direct_payment || "Not Available"}
                  </TableCell>
                  <TableCell className="px-4 py-3">{row.vendor_id || "N/A"}</TableCell>
                  <TableCell className="px-4 py-3">{row.pan || "N/A"}</TableCell>
                  <TableCell className="px-4 py-3">{row.nonfc_fcra || "N/A"}</TableCell>
                  <TableCell className="px-4 py-3 text-center">
                    {row.document_url ? (
                      <DocumentLink url={row.document_url} />
                    ) : (
                      <span className="text-muted-foreground">N/A</span>
                    )}
                  </TableCell>
                  <TableCell className="px-4 py-3 text-center">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={`Edit bank details for ${row.account_holder}`}
                      onClick={() => {
                        fetchAllBankDetails();
                        setEditing(row);
                        setForm({
                          account_holder: row.account_holder || "",
                          account_number: row.account_number || "",
                          ifsc_code: row.ifsc_code || "",
                          bank_name: row.bank_name || "",
                          email: row.email || "",
                          unique_id: row.unique_id || "",
                          advance_unique_id: row.advance_unique_id || "",
                          vendor_id: row.vendor_id || "",
                          pan: row.pan || "",
                          nonfc_fcra: row.nonfc_fcra || "",
                          document_url: row.document_url || "",
                          user_id: row.user_id || "",
                        });
                        setDocumentFile(null);
                        setDocumentFileName("");
                        setErrors({});
                        setDialogOpen(true);
                      }}
                      className="size-8"
                    >
                      <Pencil className="w-4 h-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </div>

      {/* Pagination */}
      <Pagination
        currentPage={pagination.currentPage}
        totalPages={pagination.totalPages}
        totalItems={pagination.totalItems}
        onPageChange={pagination.setCurrentPage}
        isLoading={loading}
        itemLabel="Bank Details"
      />
    </div>
  );
}

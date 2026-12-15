// src/app/org/[slug]/settings/page.tsx
"use client";

import { useState, useEffect, useMemo } from "react";
import { notFound, useRouter } from "next/navigation";
import { useOrgStore } from "@/store/useOrgStore";
import {
  expenseTypeDetails,
  orgSettings,
  projectOfExpenseDetails,
} from "@/lib/db";
import type {
  ColumnConfig as DbColumnConfig,
  ExpenseTypeDetail,
  ProjectOfExpenseDetail,
  ExpenseTypeApproverMappingEntry,
  LocationApproverMappingEntry,
} from "@/lib/db";
import supabase from "@/lib/supabase";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider } from "@/components/ui/tooltip";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { PlusCircle, Settings2, Trash2, Plus, X, Edit, CalendarOff, Clock, Calendar } from "lucide-react";
import { format } from "date-fns";
import { StatusDurationSelector } from "@/components/StatusDurationSelector";
import { parseLeaveDuration, cleanExpiredLeaveProfiles } from "@/lib/leave-status";
import { Textarea } from "@/components/ui/textarea";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableSkeleton } from "@/components/ui/table-skeleton";
import { Pagination, usePagination } from "@/components/pagination";
import { organizations } from "@/lib/db";
import { profiles } from "@/lib/db";
import { PageHeader } from "@/components/page-header";
import {
  fetchTdsDropdownOptions,
  saveTdsDropdownOptions,
  tdsOptionFields,
  emptyTdsDropdownSettings,
  type TdsDropdownSettings,
  type TdsOptionField,
} from "@/lib/tds-options";

interface ColumnConfig {
  key: string;
  label: string;
  type:
  | "text"
  | "number"
  | "date"
  | "dropdown"
  | "radio"
  | "checkbox"
  | "textarea"
  | "file";
  visible: boolean;
  options?: string[] | { value: string; label: string }[]; // For dropdown, radio, checkbox
  required?: boolean;
}

type ApproverOption = { value: string; label: string };

function SearchableDropdown({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
}: {
  options: string[];
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  searchPlaceholder: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const filtered = options.filter((opt) =>
    opt.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <div className="space-y-2">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="h-9 w-full justify-between font-normal text-left">
            <span className="truncate">
              {value || placeholder}
            </span>
            <span className="text-muted-foreground">▾</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-[280px] p-2" align="start">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder={searchPlaceholder}
            className="h-9"
          />
          <DropdownMenuSeparator className="my-2" />
          <div className="max-h-48 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="px-2 py-1 text-xs text-muted-foreground">
                No options found
              </p>
            ) : (
              filtered.map((opt) => (
                <DropdownMenuItem
                  key={opt}
                  onSelect={(e) => {
                    e.preventDefault();
                    onChange(opt);
                    setOpen(false);
                    setQuery("");
                  }}
                  className="cursor-pointer"
                >
                  <span>{opt}</span>
                </DropdownMenuItem>
              ))
            )}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function MultiSelect({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  maxBadges = 3,
  hideBadges = false,
}: {
  options: ApproverOption[];
  value: string[];
  onChange: (next: string[]) => void;
  placeholder: string;
  searchPlaceholder: string;
  maxBadges?: number;
  hideBadges?: boolean;
}) {
  const [query, setQuery] = useState("");
  const selected = new Set(value);
  const filtered = options.filter((opt) =>
    opt.label.toLowerCase().includes(query.trim().toLowerCase())
  );

  const toggleValue = (id: string) => {
    const next = selected.has(id)
      ? value.filter((v) => v !== id)
      : [...value, id];
    onChange(next);
  };

  const getLabel = (id: string) =>
    options.find((opt) => opt.value === id)?.label || id;

  return (
    <div className="space-y-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" className="h-9 w-full justify-between">
            <span
              className={`truncate text-sm ${value.length > 0 ? "" : "text-muted-foreground"}`}
            >
              {value.length > 0
                ? `${value.length} selected`
                : placeholder || "Select users"}
            </span>
            <span className="text-muted-foreground">▾</span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-[280px] p-2">
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder={searchPlaceholder}
            className="h-9"
          />
          <DropdownMenuSeparator className="my-2" />
          <div className="max-h-48 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="px-2 py-1 text-xs text-muted-foreground">
                No matching users
              </p>
            ) : (
              filtered.map((opt) => (
                <DropdownMenuItem
                  key={opt.value}
                  onSelect={(e: Event) => e.preventDefault()}
                  className="cursor-pointer"
                  onClick={() => toggleValue(opt.value)}
                >
                  <Checkbox checked={selected.has(opt.value)} />
                  <span>{opt.label}</span>
                </DropdownMenuItem>
              ))
            )}
          </div>
        </DropdownMenuContent>
      </DropdownMenu>
      {!hideBadges && value.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {value.slice(0, maxBadges).map((id) => (
            <Badge key={id} variant="secondary" className="gap-1">
              {getLabel(id)}
              <X
                className="h-3 w-3 cursor-pointer text-muted-foreground hover:text-foreground"
                onClick={() => toggleValue(id)}
              />
            </Badge>
          ))}
          {value.length > maxBadges && (
            <Badge variant="secondary" className="gap-1">
              +{value.length - maxBadges} more
            </Badge>
          )}
        </div>
      ) : !hideBadges ? (
        <div className="text-xs text-muted-foreground">
          {/* Empty state can optionally render placeholder */}
        </div>
      ) : null}
    </div>
  );
}

interface ExpenseTypeDetailsForm {
  group: string;
  sub_group: string;
  expense_ledger: string;
  description: string;
}

interface ProjectOfExpenseDetailsForm {
  project_of_expense: string;
  project_description: string;
}

function UserDisplayNamesSection() {
  const { organization } = useOrgStore();
  const orgId = organization?.id;

  const [searchTerm, setSearchTerm] = useState("");
  const [users, setUsers] = useState<any[]>([]);
  const [selectedUser, setSelectedUser] = useState<any | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [leaveDuration, setLeaveDuration] = useState("");
  const [isSearching, setIsSearching] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [open, setOpen] = useState(false);

  const [oooUsers, setOooUsers] = useState<any[]>([]);
  const [isLoadingOoo, setIsLoadingOoo] = useState(true);

  const fetchOooUsers = async () => {
    if (!orgId) return;
    setIsLoadingOoo(true);
    try {
      const { data: orgUsers, error: orgError } = await supabase
        .from("organization_users")
        .select("user_id")
        .eq("org_id", orgId);

      if (orgError) throw orgError;

      if (!orgUsers || orgUsers.length === 0) {
        setOooUsers([]);
        return;
      }

      const userIds = orgUsers.map(u => u.user_id);

      const { data, error } = await supabase
        .from("profiles")
        .select("id, full_name, email, display_name, leave_duration, updated_at, user_id")
        .in("user_id", userIds)
        .not("display_name", "is", null);

      if (error) throw error;

      // Auto-clean any expired leave profiles from database
      const expiredIds = await cleanExpiredLeaveProfiles(data || []);

      // Only show users whose leave is currently active and within duration (start <= now <= end)
      const active = (data || []).filter(u => {
        if (expiredIds.includes(u.id) || expiredIds.includes(u.user_id)) return false;
        if (!u.display_name?.trim()) return false;
        if (!u.leave_duration?.trim()) return false;
        const parsed = parseLeaveDuration(u.leave_duration, u.updated_at);
        return !parsed.isExpired && parsed.isActive;
      });

      setOooUsers(active);
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoadingOoo(false);
    }
  };

  useEffect(() => {
    fetchOooUsers();
    // Periodically re-check so expired leave auto-removes in real-time
    const interval = setInterval(() => {
      fetchOooUsers();
    }, 10000);
    return () => clearInterval(interval);
  }, [orgId]);

  // Search effect
  useEffect(() => {
    const delayDebounceFn = setTimeout(async () => {
      if (!orgId) {
        setUsers([]);
        return;
      }
      setIsSearching(true);
      try {
        // Fetch users in this org excluding members
        const { data: orgUsers, error: orgError } = await supabase
          .from("organization_users")
          .select("user_id, role")
          .eq("org_id", orgId)
          .neq("role", "member");

        if (orgError) throw orgError;

        if (!orgUsers || orgUsers.length === 0) {
          setUsers([]);
          return;
        }

        const userIds = orgUsers.map(u => u.user_id);

        let query = supabase
          .from("profiles")
          .select("id, user_id, full_name, email, display_name, leave_duration")
          .in("user_id", userIds)
        // .limit(10);

        if (searchTerm.trim().length > 0) {
          query = query.or(`full_name.ilike.%${searchTerm}%,email.ilike.%${searchTerm}%`);
        }

        const { data: profilesData, error: profileError } = await query;

        if (profileError) throw profileError;

        const finalUsers = (profilesData || []).map(p => {
          const orgUser = orgUsers.find(u => u.user_id === p.user_id || u.user_id === p.id);
          return {
            ...p,
            role: orgUser?.role
          };
        });

        setUsers(finalUsers);
      } catch (err) {
        console.error(err);
      } finally {
        setIsSearching(false);
      }
    }, 300);

    return () => clearTimeout(delayDebounceFn);
  }, [searchTerm, orgId]);

  const handleUpdateDisplayName = async () => {
    if (!selectedUser) return;

    if (displayName === "OOO" && !leaveDuration) {
      toast.error("Please select a duration for OOO status", {
        style: {
          backgroundColor: "#fef2f2",
          borderColor: "#ef4444",
          color: "#991b1b"
        }
      });
      return;
    }

    setIsSaving(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({
          display_name: displayName || null,
          leave_duration: displayName ? (leaveDuration || null) : null,
          updated_at: new Date().toISOString()
        })
        .eq("id", selectedUser.id);
      if (error) {
        toast.error("Failed to update display name");
      } else {
        toast.success("Display name and duration updated successfully", {
          style: {
            backgroundColor: "#f3f8f6ff",
            borderColor: "#10B981",
            color: "#047857"
          }
        });
        setSelectedUser(null);
        setDisplayName("");
        setLeaveDuration("");
        setSearchTerm("");
        fetchOooUsers();
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to update display name");
    } finally {
      setIsSaving(false);
    }
  };

  const handleRemoveDisplayName = async (id: string) => {
    try {
      const { error } = await supabase
        .from("profiles")
        .update({
          display_name: null,
          leave_duration: null,
          updated_at: new Date().toISOString()
        })
        .eq("id", id);
      if (error) throw error;

      // Also trigger server-side clean
      fetch("/api/clean-expired-leaves", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [id] }),
      }).catch(() => { });

      toast.success("Display name removed");
      setOooUsers((prev: any[]) => prev.filter(u => u.id !== id));
      if (selectedUser?.id === id) {
        setDisplayName("");
        setLeaveDuration("");
        setSelectedUser((prev: any) => prev ? { ...prev, display_name: null, leave_duration: null } : null);
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to remove display name");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>User Display Names</CardTitle>
        <CardDescription>
          Search for users and update their display names, such as adding OOO (Out of Office) when they are on leave.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="grid grid-cols-1 items-start gap-4 sm:grid-cols-2 xl:grid-cols-[repeat(3,minmax(0,1fr))_auto]">
          <div className="space-y-2 min-w-0">
            <Label htmlFor="display-name-user">Select User</Label>
            <DropdownMenu open={open} onOpenChange={setOpen}>
              <DropdownMenuTrigger asChild>
                <Button id="display-name-user" variant="outline" className="w-full justify-between font-normal text-left">
                  <span className="min-w-0 truncate">
                    {selectedUser ? `${selectedUser.full_name} (${selectedUser.email})${selectedUser.role ? ` • ${selectedUser.role}` : ""}` : "Search user by name or email..."}
                  </span>
                  <span className="text-muted-foreground">▾</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-[300px] md:w-[400px] p-2" align="start">
                <Input
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                  placeholder="Search user by name or email..."
                  className="h-9"
                  autoFocus
                />
                <DropdownMenuSeparator className="my-2" />
                <div className="max-h-48 overflow-y-auto">
                  {isSearching ? (
                    <p className="px-2 py-1 text-xs text-muted-foreground">Searching...</p>
                  ) : users.length === 0 ? (
                    <p className="px-2 py-1 text-xs text-muted-foreground">
                      No users found
                    </p>
                  ) : (
                    users.map((user) => (
                      <DropdownMenuItem
                        key={user.id}
                        onSelect={(e) => {
                          e.preventDefault();
                          setSelectedUser(user);
                          setDisplayName(user.display_name || "");
                          setLeaveDuration(user.leave_duration || "");
                          setOpen(false);
                          setSearchTerm("");
                        }}
                        className="cursor-pointer"
                      >
                        <div className="flex flex-col">
                          <span className="font-medium">{user.full_name}</span>
                          <span className="text-xs text-muted-foreground">
                            {user.email}{user.role ? ` • ${user.role}` : ""}
                          </span>
                        </div>
                      </DropdownMenuItem>
                    ))
                  )}
                </div>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          <div className="space-y-2 min-w-0">
            <Label htmlFor="display-name-input">Display Name</Label>
            <Input
              id="display-name-input"
              placeholder="e.g. OOO"
              value={displayName}
              maxLength={3}
              onChange={(e) => {
                const val = e.target.value.toUpperCase();
                if (val.length > 3) return;
                if (/^[O]*$/.test(val)) {
                  setDisplayName(val);
                } else {
                  toast.warning("Only 'OOO' characters are allowed", {
                    id: "display-name-error",
                    style: {
                      backgroundColor: "#f9f6eaff",
                      borderColor: "#F59E0B",
                      color: "#92400E"
                    }
                  });
                }
              }}
              // disabled={!selectedUser}
              onKeyDown={(e) => {
                if (e.key === "Enter" && selectedUser) {
                  handleUpdateDisplayName();
                }
              }}
            />
          </div>

          <div className="space-y-2 min-w-0">
            <Label>Duration</Label>
            <StatusDurationSelector
              value={leaveDuration}
              onChange={setLeaveDuration}
            />
          </div>

          <div className="flex gap-2 sm:mt-[1.375rem]">
            <Button
              variant="outline"
              onClick={() => {
                setSelectedUser(null);
                setDisplayName("");
                setLeaveDuration("");
                setSearchTerm("");
              }}
              disabled={!selectedUser && !displayName && !leaveDuration && !searchTerm}
              className="flex-1 md:flex-none"
            >
              Clear
            </Button>
            <Button
              onClick={handleUpdateDisplayName}
              disabled={!selectedUser || isSaving}
              className="flex-1 md:flex-none"
            >
              {isSaving ? "Saving..." : "Save"}
            </Button>
          </div>
        </div>

        {oooUsers.length > 0 && (
          <div className="data-table-wrap">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User Name</TableHead>
                  <TableHead>User Email</TableHead>
                  <TableHead>Display Name</TableHead>
                  <TableHead>Duration</TableHead>
                  <TableHead className="w-[100px]">Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {oooUsers.map(user => (
                  <TableRow key={user.id}>
                    <TableCell className="font-medium">
                      {user.full_name}
                    </TableCell>
                    <TableCell>
                      {user.email}
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const parsed = parseLeaveDuration(user.leave_duration, user.updated_at);
                        const appliedTime = parsed.start || user.updated_at;
                        let formattedApplied = "";
                        let formattedUntil = "";
                        if (appliedTime) {
                          try {
                            formattedApplied = format(new Date(appliedTime), "dd MMM yyyy, hh:mm a");
                          } catch {}
                        }
                        if (parsed.end) {
                          try {
                            formattedUntil = format(new Date(parsed.end), "dd MMM yyyy, hh:mm a");
                          } catch {}
                        }

                        return user.display_name === 'OOO' ? (
                          <TooltipProvider>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Badge
                                  variant="outline"
                                  className="px-2 py-2 h-5 text-[10px] bg-orange-100 text-orange-800 border-orange-200 cursor-help flex items-center gap-1 w-fit"
                                >
                                  <CalendarOff className="w-3 h-3 text-red-600" />
                                  {user.display_name}
                                </Badge>
                              </TooltipTrigger>
                              <TooltipContent className="flex items-center gap-2">
                                <p>
                                  This approver on leave (out of office)
                                </p>
                              </TooltipContent>
                            </Tooltip>
                          </TooltipProvider>
                        ) : (
                          <Badge variant="outline">
                            {user.display_name}
                          </Badge>
                        );
                      })()}
                    </TableCell>
                    <TableCell>
                      {(() => {
                        const parsed = parseLeaveDuration(user.leave_duration, user.updated_at);
                        const appliedTime = parsed.start || user.updated_at;
                        let formattedApplied = "";
                        let formattedUntil = "";
                        if (appliedTime) {
                          try {
                            formattedApplied = format(new Date(appliedTime), "dd MMM yyyy, hh:mm a");
                          } catch {}
                        }
                        if (parsed.end) {
                          try {
                            formattedUntil = format(new Date(parsed.end), "dd MMM yyyy, hh:mm a");
                          } catch {}
                        }

                        return parsed.label ? (
                          <div className="flex flex-col gap-1.5 py-1">
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200/80 w-fit">
                              <Clock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                              <span>{parsed.label}</span>
                            </div>
                            <div className="flex flex-col gap-0.5 text-[11px] text-slate-600 pl-0.5">
                              {formattedApplied && (
                                <div className="flex items-center gap-1.5 whitespace-nowrap">
                                  <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="text-slate-500 font-medium">Applied:</span>
                                  <span className="font-semibold text-slate-700">{formattedApplied}</span>
                                </div>
                              )}
                              {formattedUntil && (
                                <div className="flex items-center gap-1.5 whitespace-nowrap">
                                  <Clock className="w-3 h-3 text-slate-400 shrink-0" />
                                  <span className="text-slate-500 font-medium">Until:</span>
                                  <span className="font-semibold text-slate-800">{formattedUntil}</span>
                                </div>
                              )}
                            </div>
                          </div>
                        ) : (
                          <span className="text-xs text-muted-foreground">-</span>
                        );
                      })()}
                    </TableCell>
                    <TableCell>
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="text-red-700 border-red-200 hover:text-red-800 hover:bg-red-50"
                          >
                            <Trash2 className="w-4 h-4 mr-2" />
                            Remove
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Remove Display Name</AlertDialogTitle>
                            <AlertDialogDescription>
                              Are you sure you want to remove the display name for this user?
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel className="cursor-pointer">Cancel</AlertDialogCancel>
                            <AlertDialogAction
                              onClick={() => handleRemoveDisplayName(user.id)}
                              className="bg-transparent border border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800 cursor-pointer"
                            >
                              Remove
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export default function SettingsPage() {
  const { userRole } = useOrgStore();
  if (userRole !== "owner" && userRole !== "admin") {
    notFound();
  }

  const { organization } = useOrgStore();
  const orgId = organization?.id!;
  const isOwner = userRole === "owner";

  const [tdsOptions, setTdsOptions] = useState<TdsDropdownSettings>(
    emptyTdsDropdownSettings
  );
  const [tdsOptionValues, setTdsOptionValues] = useState<
    Record<TdsOptionField, string>
  >({ tds_percentage: "", section: "", new_code: "" });
  const [tdsOptionDeleteTarget, setTdsOptionDeleteTarget] = useState<{
    field: TdsOptionField;
    value: string;
  } | null>(null);
  const [isSavingTdsOption, setIsSavingTdsOption] = useState(false);
  const [isDeletingTdsOption, setIsDeletingTdsOption] = useState(false);

  useEffect(() => {
    if (!orgId) return;

    const loadTdsOptions = async () => {
      const { data, error } = await fetchTdsDropdownOptions(orgId);
      if (error) {
        toast.error("Failed to load TDS dropdown options", {
          description: error.message,
        });
        return;
      }
      setTdsOptions(data || emptyTdsDropdownSettings);
    };

    void loadTdsOptions();
  }, [orgId]);

  const validateTdsOptionValue = (
    field: TdsOptionField,
    rawValue: string,
    excludeValue?: string
  ) => {
    const value = rawValue.trim();
    if (!value) {
      toast.error("Enter an option value");
      return null;
    }

    if (
      tdsOptions[field].some(
        (option) =>
          option !== excludeValue &&
          option.toLowerCase() === value.toLowerCase()
      )
    ) {
      toast.error("This option already exists");
      return null;
    }

    return value;
  };

  const handleAddTdsOption = async (field: TdsOptionField) => {
    if (!isOwner || !orgId || isSavingTdsOption || isDeletingTdsOption) return;
    const value = validateTdsOptionValue(field, tdsOptionValues[field]);
    if (!value) return;

    setIsSavingTdsOption(true);
    const updatedOptions = [...tdsOptions[field], value];
    const { error } = await saveTdsDropdownOptions(
      orgId,
      field,
      updatedOptions
    );
    setIsSavingTdsOption(false);

    if (error) {
      toast.error("Failed to add TDS dropdown option", {
        description: error.message,
      });
      return;
    }

    setTdsOptions((current) => ({ ...current, [field]: updatedOptions }));
    setTdsOptionValues((current) => ({ ...current, [field]: "" }));
    toast.success("TDS dropdown option added");
  };

  const handleDeleteTdsOption = async () => {
    if (
      !isOwner ||
      !orgId ||
      !tdsOptionDeleteTarget ||
      isSavingTdsOption ||
      isDeletingTdsOption
    ) {
      return;
    }

    const { field, value } = tdsOptionDeleteTarget;
    const updatedOptions = tdsOptions[field].filter(
      (option) => option !== value
    );
    setIsDeletingTdsOption(true);
    const { error } = await saveTdsDropdownOptions(
      orgId,
      field,
      updatedOptions
    );
    setIsDeletingTdsOption(false);

    if (error) {
      toast.error("Failed to delete TDS dropdown option", {
        description: error.message,
      });
      return;
    }

    setTdsOptions((current) => ({
      ...current,
      [field]: updatedOptions,
    }));
    setTdsOptionDeleteTarget(null);
    toast.success("TDS dropdown option deleted");
  };

  // Branding & Theming state
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [primaryColor, setPrimaryColor] = useState("#2563eb");
  const [accentColor, setAccentColor] = useState("#f43f5e");

  // Column Configuration state
  const defaultColumns: DbColumnConfig[] = [
    { key: "date", label: "Date", type: "date", visible: true, required: true },
    {
      key: "category",
      label: "Category",
      type: "dropdown",
      visible: true,
      options: [],
      required: true,
    },
    {
      key: "amount",
      label: "Amount",
      type: "number",
      visible: true,
      required: true,
    },
    {
      key: "description",
      label: "Description",
      type: "textarea",
      visible: true,
      required: true,
    },
    {
      key: "receipt",
      label: "Receipt",
      type: "file",
      visible: true,
      required: true,
    },
    {
      key: "approver",
      label: "Approver",
      type: "dropdown",
      visible: true,
      options: [],
      required: true,
    },
  ];

  const [columns, setColumns] = useState<DbColumnConfig[]>(defaultColumns);
  const [editingColumn, setEditingColumn] = useState<DbColumnConfig | null>(
    null
  );
  const [showColumnDialog, setShowColumnDialog] = useState(false);
  const [newOptions, setNewOptions] = useState<string>("");
  const [isAddingExpenseType, setIsAddingExpenseType] = useState(false);
  const [isExpenseTypeDialogOpen, setIsExpenseTypeDialogOpen] = useState(false);
  const [isEditingExpenseType, setIsEditingExpenseType] = useState(false);
  const [editingExpenseTypeId, setEditingExpenseTypeId] = useState<string | null>(
    null
  );
  const [expenseTypeRows, setExpenseTypeRows] = useState<ExpenseTypeDetail[]>([]);
  const [isLoadingExpenseTypeRows, setIsLoadingExpenseTypeRows] = useState(false);
  const [expenseTypeSearchQuery, setExpenseTypeSearchQuery] = useState("");
  const [expenseTypeDeleteTarget, setExpenseTypeDeleteTarget] =
    useState<ExpenseTypeDetail | null>(null);
  const [isDeletingExpenseType, setIsDeletingExpenseType] = useState(false);
  const [expenseTypeForm, setExpenseTypeForm] =
    useState<ExpenseTypeDetailsForm>({
      group: "",
      sub_group: "",
      expense_ledger: "",
      description: "",
    });
  const [projectOfExpenseRows, setProjectOfExpenseRows] = useState<
    ProjectOfExpenseDetail[]
  >([]);
  const [isLoadingProjectOfExpenseRows, setIsLoadingProjectOfExpenseRows] =
    useState(false);
  const [projectOfExpenseSearchQuery, setProjectOfExpenseSearchQuery] =
    useState("");
  const [projectOfExpenseDeleteTarget, setProjectOfExpenseDeleteTarget] =
    useState<ProjectOfExpenseDetail | null>(null);
  const [isDeletingProjectOfExpense, setIsDeletingProjectOfExpense] =
    useState(false);
  const [isProjectOfExpenseDialogOpen, setIsProjectOfExpenseDialogOpen] =
    useState(false);
  const [isEditingProjectOfExpense, setIsEditingProjectOfExpense] =
    useState(false);
  const [editingProjectOfExpenseId, setEditingProjectOfExpenseId] =
    useState<string | null>(null);
  const [isAddingProjectOfExpense, setIsAddingProjectOfExpense] =
    useState(false);
  const [projectOfExpenseForm, setProjectOfExpenseForm] =
    useState<ProjectOfExpenseDetailsForm>({
      project_of_expense: "",
      project_description: "",
    });

  const filteredExpenseTypeRows = useMemo(() => {
    const normalizedQuery = expenseTypeSearchQuery.trim().toLowerCase();

    if (!normalizedQuery) return expenseTypeRows;

    return expenseTypeRows.filter((row) => {
      const groupValue = row.group?.toLowerCase() || "";
      const subGroupValue = row.sub_group?.toLowerCase() || "";
      const expenseLedgerValue = row.expense_ledger?.toLowerCase() || "";
      const descriptionValue = row.description?.toLowerCase() || "";

      return (
        groupValue.includes(normalizedQuery) ||
        subGroupValue.includes(normalizedQuery) ||
        expenseLedgerValue.includes(normalizedQuery) ||
        descriptionValue.includes(normalizedQuery)
      );
    });
  }, [expenseTypeRows, expenseTypeSearchQuery]);

  const filteredProjectOfExpenseRows = useMemo(() => {
    const normalizedQuery = projectOfExpenseSearchQuery.trim().toLowerCase();

    if (!normalizedQuery) return projectOfExpenseRows;

    return projectOfExpenseRows.filter((row) => {
      const projectValue = row.project_of_expense?.toLowerCase() || "";
      const descriptionValue = row.project_description?.toLowerCase() || "";

      return (
        projectValue.includes(normalizedQuery) ||
        descriptionValue.includes(normalizedQuery)
      );
    });
  }, [projectOfExpenseRows, projectOfExpenseSearchQuery]);

  const {
    currentPage: expenseTypeCurrentPage,
    setCurrentPage: setExpenseTypeCurrentPage,
    totalPages: expenseTypeTotalPages,
    paginatedData: paginatedExpenseTypeRows,
    totalItems: totalExpenseTypeItems,
  } = usePagination(filteredExpenseTypeRows);

  const {
    currentPage: projectOfExpenseCurrentPage,
    setCurrentPage: setProjectOfExpenseCurrentPage,
    totalPages: projectOfExpenseTotalPages,
    paginatedData: paginatedProjectOfExpenseRows,
    totalItems: totalProjectOfExpenseItems,
  } = usePagination(filteredProjectOfExpenseRows);

  useEffect(() => {
    setExpenseTypeCurrentPage(1);
  }, [expenseTypeSearchQuery, setExpenseTypeCurrentPage]);

  useEffect(() => {
    setProjectOfExpenseCurrentPage(1);
  }, [projectOfExpenseSearchQuery, setProjectOfExpenseCurrentPage]);

  useEffect(() => {
    if (expenseTypeCurrentPage > expenseTypeTotalPages) {
      setExpenseTypeCurrentPage(expenseTypeTotalPages);
    }
  }, [expenseTypeCurrentPage, expenseTypeTotalPages, setExpenseTypeCurrentPage]);

  useEffect(() => {
    if (projectOfExpenseCurrentPage > projectOfExpenseTotalPages) {
      setProjectOfExpenseCurrentPage(projectOfExpenseTotalPages);
    }
  }, [
    projectOfExpenseCurrentPage,
    projectOfExpenseTotalPages,
    setProjectOfExpenseCurrentPage,
  ]);
  const [approverOptions, setApproverOptions] = useState<ApproverOption[]>([]);

  // Expense type → approver mapping (approver + second approver per expense type)
  const [expenseTypeApproverMapping, setExpenseTypeApproverMapping] = useState<
    ExpenseTypeApproverMappingEntry[]
  >([]);
  const [savingExpenseTypeMapping, setSavingExpenseTypeMapping] =
    useState(false);

  // Location of expense → approver mapping (approver + second approver per location)
  const [locationApproverMapping, setLocationApproverMapping] = useState<
    LocationApproverMappingEntry[]
  >([]);
  const [savingLocationMapping, setSavingLocationMapping] = useState(false);

  // Preview uploaded logo
  useEffect(() => {
    if (!logoFile) return;
    const url = URL.createObjectURL(logoFile);
    setLogoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  // Fetch existing settings from Supabase on mount
  useEffect(() => {
    async function fetchSettings() {
      if (!orgId) return;

      try {
        // Fetch organization settings
        const { data: settingsData, error: settingsError } =
          await orgSettings.getByOrgId(orgId);

        if (settingsError) {
          toast.error("Failed to load settings", {
            description: settingsError.message,
          });
          return;
        }

        if (settingsData) {
          // Set expense type → approver mapping
          if (
            settingsData.expense_type_approver_mapping &&
            Array.isArray(settingsData.expense_type_approver_mapping)
          ) {
            setExpenseTypeApproverMapping(
              settingsData.expense_type_approver_mapping
            );
          }

          // Set location → approver mapping
          if (
            settingsData.location_approver_mapping &&
            Array.isArray(settingsData.location_approver_mapping)
          ) {
            setLocationApproverMapping(
              settingsData.location_approver_mapping
            );
          }

          // Set branding settings
          if (settingsData.branding) {
            setPrimaryColor(settingsData.branding.primaryColor || "#2563eb");
            setAccentColor(settingsData.branding.accentColor || "#f43f5e");
            if (settingsData.branding.logoUrl) {
              setLogoPreview(settingsData.branding.logoUrl);
            }
          }

          // Set column settings
          if (
            settingsData.expense_columns &&
            settingsData.expense_columns.length > 0
          ) {
            // Process columns to ensure they have proper structure
            let processedColumns = settingsData.expense_columns.map((col) => {
              // Make sure options exist for appropriate column types
              if (
                ["dropdown", "radio", "checkbox"].includes(col.type) &&
                !col.options
              ) {
                return { ...col, options: [] };
              }
              return col;
            });

            // Ensure location column exists if not present and remove duplicates
            const hasLocationColumn = processedColumns.some(
              (col) => col.key === "location"
            );

            // Remove duplicate "Project of Expense" entries (keep only the one with key "location")
            const locationColumnIndex = processedColumns.findIndex(
              (col) => col.key === "location"
            );
            const projectExpenseIndex = processedColumns.findIndex(
              (col) => col.label === "Project of Expense" && col.key !== "location"
            );

            if (projectExpenseIndex !== -1 && locationColumnIndex !== -1) {
              // Remove the duplicate if both exist
              processedColumns.splice(projectExpenseIndex, 1);
            } else if (projectExpenseIndex !== -1 && locationColumnIndex === -1) {
              // If only the duplicate exists, rename it to location
              processedColumns[projectExpenseIndex].key = "location";
            } else if (!hasLocationColumn) {
              // If no location column exists, add it
              processedColumns.push({
                key: "location",
                label: "Project of Expense",
                type: "dropdown",
                visible: true,
                required: true,
                options: [],
              });
            }

            setColumns(processedColumns);
          } else {
            // If no columns exist, initialize with default columns plus location
            const initialColumns = [...defaultColumns];
            // Only add location if not already present
            if (!initialColumns.some((col) => col.key === "location" || col.label === "Project of Expense")) {
              initialColumns.push({
                key: "location",
                label: "Project of Expense",
                type: "dropdown",
                visible: true,
                required: true,
                options: [],
              });
            }
            setColumns(initialColumns);
          }
        }

        // Fetch organization members with appropriate roles for approvers
        const { data: membersData, error: membersError } =
          await organizations.getOrganizationMembers(orgId);

        if (membersError) {
          toast.error("Failed to load organization members", {
            description: membersError.message,
          });
          return;
        }

        if (membersData) {
          // Filter members with roles of owner, admin, or manager
          const approvers = membersData.filter((member) =>
            ["owner", "admin", "manager"].includes(member.role)
          );

          // Fetch profiles for all approvers
          const { data: profilesData, error: profilesError } =
            await profiles.getByIds(
              approvers.map((approver) => approver.user_id)
            );

          if (profilesError) {
            toast.error("Failed to load approver profiles", {
              description: profilesError.message,
            });
            return;
          }

          // Create a map of user_id to full_name
          const approverNames = new Map(
            profilesData?.map((profile) => [
              profile.user_id,
              profile.full_name || profile.email,
            ]) || []
          );

          const nextApproverOptions = approvers.map((approver) => ({
            value: approver.user_id,
            label: approverNames.get(approver.user_id) || approver.user_id,
          }));

          setApproverOptions(nextApproverOptions);

          // Update the approver column options
          setColumns((prevColumns) => {
            return prevColumns.map((col) => {
              if (col.key === "approver") {
                return {
                  ...col,
                  options: nextApproverOptions,
                };
              }
              return col;
            });
          });
        }
      } catch (error) {
        console.error("Error fetching settings:", error);
        toast.error("An unexpected error occurred");
      }
    }

    fetchSettings();
  }, [orgId]);

  useEffect(() => {
    const fetchExpenseTypeRows = async () => {
      if (!orgId) return;

      setIsLoadingExpenseTypeRows(true);
      const { data, error } = await expenseTypeDetails.getAll();

      if (error) {
        toast.error("Failed to load expense type details", {
          description: error.message,
        });
        setExpenseTypeRows([]);
      } else {
        setExpenseTypeRows(data);
      }

      setIsLoadingExpenseTypeRows(false);
    };

    fetchExpenseTypeRows();
  }, [orgId]);

  useEffect(() => {
    const fetchProjectOfExpenseRows = async () => {
      if (!orgId) return;

      setIsLoadingProjectOfExpenseRows(true);
      const { data, error } = await projectOfExpenseDetails.getAll();

      if (error) {
        toast.error("Failed to load project of expense details", {
          description: error.message,
        });
        setProjectOfExpenseRows([]);
      } else {
        setProjectOfExpenseRows(data);
      }

      setIsLoadingProjectOfExpenseRows(false);
    };

    fetchProjectOfExpenseRows();
  }, [orgId]);

  const handleSaveBranding = async () => {
    const toastId = toast.loading("Saving branding…");
    try {
      // 1) Upload logoFile to Storage if present
      let logoUrl = logoPreview;
      if (logoFile) {
        const { data: uploadData, error: uploadErr } = await supabase.storage
          .from("org-logos")
          .upload(`${orgId}/logo`, logoFile, { upsert: true });

        if (uploadErr) throw uploadErr;

        const {
          data: { publicUrl },
        } = supabase.storage.from("org-logos").getPublicUrl(uploadData.path);

        logoUrl = publicUrl;
      }

      // 2) Update branding settings
      const { error: updateErr } = await orgSettings.updateBranding(orgId, {
        logoUrl: logoUrl || undefined,
        primaryColor,
        accentColor,
      });

      if (updateErr) throw updateErr;

      toast.dismiss(toastId);
      toast.success("Branding saved!");
    } catch (e: any) {
      toast.dismiss(toastId);
      toast.error("Failed to save branding", { description: e.message });
    }
  };

  const handleSaveColumns = async () => {
    const toastId = toast.loading("Saving columns…");
    try {
      // Make a deep copy of columns to avoid reference issues
      let columnsToSave = JSON.parse(JSON.stringify(columns));

      // Remove duplicate "Project of Expense" entries
      const locationColumnIndex = columnsToSave.findIndex(
        (col: DbColumnConfig) => col.key === "location"
      );
      const duplicateProjectExpenseIndices = columnsToSave
        .map((col: DbColumnConfig, idx: number) =>
          col.label === "Project of Expense" && col.key !== "location" ? idx : -1
        )
        .filter((idx: number) => idx !== -1);

      // Remove duplicates in reverse order to avoid index shifting
      for (let i = duplicateProjectExpenseIndices.length - 1; i >= 0; i--) {
        columnsToSave.splice(duplicateProjectExpenseIndices[i], 1);
      }

      // Process columns before saving
      const processedColumns = await Promise.all(
        columnsToSave.map(async (col: DbColumnConfig) => {
          // Ensure all columns have the required properties
          if (
            !col.options &&
            ["dropdown", "radio", "checkbox"].includes(col.type)
          ) {
            col.options = [];
          }

          // Make sure options are properly formatted for approver
          if (col.key === "approver" && col.type === "dropdown") {
            const { data: membersData } =
              await organizations.getOrganizationMembers(orgId);

            if (membersData) {
              const approvers = membersData.filter((member) =>
                ["owner", "admin", "manager"].includes(member.role)
              );

              const { data: profilesData } = await profiles.getByIds(
                approvers.map((approver) => approver.user_id)
              );

              const approverNames = new Map(
                profilesData?.map((profile) => [
                  profile.user_id,
                  profile.full_name || profile.email,
                ]) || []
              );

              col.options = approvers.map((approver) => ({
                value: approver.user_id,
                label: approverNames.get(approver.user_id) || approver.user_id,
              }));
            }
          }

          return col;
        })
      );

      const { error } = await orgSettings.updateExpenseColumns(
        orgId,
        processedColumns
      );

      if (error) throw error;

      toast.dismiss(toastId);
      toast.success("Columns configuration saved!");
    } catch (e: any) {
      toast.dismiss(toastId);
      toast.error("Failed to save columns", { description: e.message });
      console.error("Error saving columns:", e);
    }
  };

  const getApproverLabel = (id: string) =>
    approverOptions.find((opt) => opt.value === id)?.label || id;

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

  const resolveIdsFromNames = (names?: string | string[]) => {
    const nameList = normalizeNames(names);
    if (!nameList.length) return [] as string[];
    const mapByLabel = new Map(
      approverOptions.map((opt) => [opt.label.toLowerCase(), opt.value])
    );
    return nameList
      .map((name) => mapByLabel.get(name.toLowerCase()))
      .filter((v): v is string => Boolean(v));
  };

  const handleSaveLocationApproverMapping = async () => {
    setSavingLocationMapping(true);
    try {
      const toSave = locationApproverMapping.filter((m) => {
        if (!m.location) return false;
        if (Array.isArray(m.location)) {
          return m.location.some((l) => l && l !== "__new__");
        }
        return m.location.trim() !== "" && m.location !== "__new__";
      });

      // Validation 1: Approver and Second Approver cannot be the same
      for (let i = 0; i < toSave.length; i++) {
        const approvers = normalizeIds(toSave[i].approver_id);
        const secondApprovers = normalizeIds(toSave[i].second_approver_id);
        const overlap = approvers.filter((id) => secondApprovers.includes(id));
        if (overlap.length > 0) {
          const names = overlap.map(getApproverLabel).join(", ");
          toast.warning(
            `"${names}" cannot be assigned as both Approver and Second Approver for the same location mapping.`
          );
          setSavingLocationMapping(false);
          return;
        }
      }

      // Validation 2: Check conflicting location + expense type across rows
      for (let i = 0; i < toSave.length; i++) {
        const locsA = normalizeIds(toSave[i].location).filter((l) => l !== "__new__");
        const typesA = normalizeIds(toSave[i].expense_type);
        for (let j = i + 1; j < toSave.length; j++) {
          const locsB = normalizeIds(toSave[j].location).filter((l) => l !== "__new__");
          const typesB = normalizeIds(toSave[j].expense_type);
          const commonLocs = locsA.filter((la) =>
            locsB.some((lb) => lb.trim().toLowerCase() === la.trim().toLowerCase())
          );
          for (const loc of commonLocs) {
            const commonTypes = typesA.filter((ta) =>
              typesB.some((tb) => tb.trim().toLowerCase() === ta.trim().toLowerCase())
            );
            if (commonTypes.length > 0) {
              toast.warning(
                `Location "${loc}" with expense type "${commonTypes[0]}" is mapped more than once. Please remove duplicate assignments.`
              );
              setSavingLocationMapping(false);
              return;
            }
            if (typesA.length === 0 && typesB.length === 0) {
              toast.warning(
                `Location "${loc}" without expense type is mapped more than once. Please remove duplicate assignments.`
              );
              setSavingLocationMapping(false);
              return;
            }
          }
        }
      }

      const { error } = await orgSettings.updateLocationApproverMapping(
        orgId,
        toSave
      );
      if (error) throw error;
      toast.success("Location → approver mapping saved!");
    } catch (e: any) {
      toast.error("Failed to save mapping", { description: e.message });
    } finally {
      setSavingLocationMapping(false);
    }
  };

  const handleSaveExpenseTypeApproverMapping = async () => {
    setSavingExpenseTypeMapping(true);
    try {
      const toSave = expenseTypeApproverMapping.filter((m) => {
        if (!m.expense_type) return false;
        if (Array.isArray(m.expense_type)) {
          return m.expense_type.length > 0 && !m.expense_type.includes("__new__");
        }
        return m.expense_type.trim() !== "" && m.expense_type !== "__new__";
      });

      // Validation: Check duplicate expense types across rows
      const seenTypes = new Map<string, number>();
      for (let i = 0; i < toSave.length; i++) {
        const types = normalizeIds(toSave[i].expense_type);
        for (const t of types) {
          const lower = t.trim().toLowerCase();
          if (seenTypes.has(lower)) {
            toast.warning(
              `Expense type "${t}" is mapped more than once. Please remove duplicate assignments.`
            );
            setSavingExpenseTypeMapping(false);
            return;
          }
          seenTypes.set(lower, i);
        }

        // Validation: Approver and Second Approver cannot be the same
        const approvers = normalizeIds(toSave[i].approver_id);
        const secondApprovers = normalizeIds(toSave[i].second_approver_id);
        const overlap = approvers.filter((id) => secondApprovers.includes(id));
        if (overlap.length > 0) {
          const names = overlap.map(getApproverLabel).join(", ");
          toast.warning(
            `"${names}" cannot be both Approver and Second Approver for the same expense type.`
          );
          setSavingExpenseTypeMapping(false);
          return;
        }
      }

      const { error } = await orgSettings.updateExpenseTypeApproverMapping(
        orgId,
        toSave
      );
      if (error) throw error;
      toast.success("Expense type → approver mapping saved!");
    } catch (e: any) {
      toast.error("Failed to save mapping", { description: e.message });
    } finally {
      setSavingExpenseTypeMapping(false);
    }
  };

  const handleAddExpenseTypeApproverMappingRow = () => {
    setExpenseTypeApproverMapping((prev) => [
      ...prev,
      {
        expense_type: ["__new__"],
        approver_id: [],
        second_approver_id: [],
        enabled: true,
        approver_enabled: true,
        second_approver_enabled: false,
      },
    ]);
  };

  const handleRemoveExpenseTypeApproverMappingRow = (index: number) => {
    setExpenseTypeApproverMapping((prev) =>
      prev.filter((_, i) => i !== index)
    );
  };

  const handleAddLocationApproverMappingRow = () => {
    setLocationApproverMapping((prev) => [
      ...prev,
      {
        location: "__new__",
        approver_id: [],
        second_approver_id: [],
        enabled: true,
        approver_enabled: true,
        second_approver_enabled: false,
      },
    ]);
  };

  const handleRemoveLocationApproverMappingRow = (index: number) => {
    setLocationApproverMapping((prev) =>
      prev.filter((_, i) => i !== index)
    );
  };

  const handleAddColumn = () => {
    // Generate a unique key for the new column
    const timestamp = new Date().getTime();
    const newKey = `custom_field_${timestamp}`;

    setEditingColumn({
      key: newKey,
      label: "",
      type: "text",
      visible: true,
      options: [],
      required: false,
    });

    setNewOptions("");
    setShowColumnDialog(true);
  };

  const handleEditColumn = (column: DbColumnConfig) => {
    // Make a deep copy to avoid reference issues
    const columnCopy = JSON.parse(JSON.stringify(column));
    setEditingColumn(columnCopy);

    // Only set newOptions for non-approver dropdown/radio/checkbox types
    if (
      ["dropdown", "radio", "checkbox"].includes(column.type) &&
      column.key !== "approver"
    ) {
      // Handle both string[] and object[] options
      if (Array.isArray(column.options)) {
        if (
          column.options.length > 0 &&
          typeof column.options[0] === "object"
        ) {
          // Handle object options
          setNewOptions(
            column.options.map((opt: any) => opt.label || opt.value).join("\n")
          );
        } else {
          // Handle string options
          setNewOptions(column.options.join("\n"));
        }
      } else {
        setNewOptions("");
      }
    } else {
      setNewOptions("");
    }

    setShowColumnDialog(true);
  };

  const handleDeleteColumn = (key: string) => {
    if (defaultColumns.some((c) => c.key === key)) {
      toast.error("Cannot delete default columns");
      return;
    }
    setColumns((prev) => prev.filter((c) => c.key !== key));
  };

  const handleSaveColumn = () => {
    if (!editingColumn) return;
    let cleanedLabel = editingColumn.label.trim().replace(/\s+/g, " ");
    const invalidChars = /[^a-zA-Z ]/; // only allow letters and spaces

    if (!cleanedLabel) {
      toast.error("Column label cannot be empty!");
      return;
    }

    if (invalidChars.test(cleanedLabel)) {
      toast.error("only allow letters and spaces!");
      return;
    }

    try {
      // Create a copy of the editing column
      const updatedColumn = { ...editingColumn, label: cleanedLabel };

      // Handle options for dropdown, radio, and checkbox types
      if (
        ["dropdown", "radio", "checkbox"].includes(updatedColumn.type) &&
        updatedColumn.key !== "approver"
      ) {
        // Convert newOptions string to array
        updatedColumn.options = newOptions
          .split("\n")
          .filter(Boolean)
          .map((o) => o.trim());
      }

      // Update the columns state
      setColumns((prevColumns) => {
        const existingColumnIndex = prevColumns.findIndex(
          (col) => col.key === updatedColumn.key
        );

        if (existingColumnIndex >= 0) {
          // Update existing column
          const updatedColumns = [...prevColumns];
          updatedColumns[existingColumnIndex] = updatedColumn;
          return updatedColumns;
        } else {
          // Add new column
          return [...prevColumns, updatedColumn];
        }
      });

      setShowColumnDialog(false);
      setEditingColumn(null);
      setNewOptions("");
    } catch (error) {
      console.error("Error saving column:", error);
      toast.error("An unexpected error occurred");
    }
  };

  const handleExpenseTypeFormChange = (
    key: keyof ExpenseTypeDetailsForm,
    value: string
  ) => {
    setExpenseTypeForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleAddExpenseTypeDetails = async () => {
    if (!orgId) return;

    if (!expenseTypeForm.group.trim()) {
      toast.error("Group is required");
      return;
    }

    if (!expenseTypeForm.sub_group.trim()) {
      toast.error("Sub-Group is required");
      return;
    }

    if (!expenseTypeForm.expense_ledger.trim()) {
      toast.error("Expense Ledger is required");
      return;
    }

    setIsAddingExpenseType(true);

    try {
      const { data, error } = isEditingExpenseType
        ? await expenseTypeDetails.update(editingExpenseTypeId!, {
          group: expenseTypeForm.group,
          sub_group: expenseTypeForm.sub_group,
          expense_ledger: expenseTypeForm.expense_ledger,
          description: expenseTypeForm.description,
        })
        : await expenseTypeDetails.create({
          group: expenseTypeForm.group,
          sub_group: expenseTypeForm.sub_group,
          expense_ledger: expenseTypeForm.expense_ledger,
          description: expenseTypeForm.description,
        });

      if (error) throw error;

      toast.success(
        isEditingExpenseType
          ? "Expense type details updated"
          : "Expense type details added"
      );

      if (data) {
        if (isEditingExpenseType) {
          setExpenseTypeRows((prev) =>
            prev.map((row) => (row.id === data.id ? data : row))
          );
        } else {
          setExpenseTypeRows((prev) =>
            [...prev, data].sort((first, second) => {
              if (first.group !== second.group) {
                return first.group.localeCompare(second.group);
              }

              if (first.sub_group !== second.sub_group) {
                return first.sub_group.localeCompare(second.sub_group);
              }

              return first.expense_ledger.localeCompare(second.expense_ledger);
            })
          );
        }
      }

      setExpenseTypeForm({
        group: "",
        sub_group: "",
        expense_ledger: "",
        description: "",
      });
      setIsEditingExpenseType(false);
      setEditingExpenseTypeId(null);
      setIsExpenseTypeDialogOpen(false);
    } catch (error: any) {
      toast.error(
        isEditingExpenseType
          ? "Failed to update expense type details"
          : "Failed to add expense type details",
        {
          description: error.message,
        }
      );
    } finally {
      setIsAddingExpenseType(false);
    }
  };

  const openAddExpenseTypeDialog = () => {
    setIsEditingExpenseType(false);
    setEditingExpenseTypeId(null);
    setExpenseTypeForm({
      group: "",
      sub_group: "",
      expense_ledger: "",
      description: "",
    });
    setIsExpenseTypeDialogOpen(true);
  };

  const openEditExpenseTypeDialog = (row: ExpenseTypeDetail) => {
    setIsEditingExpenseType(true);
    setEditingExpenseTypeId(row.id);
    setExpenseTypeForm({
      group: row.group,
      sub_group: row.sub_group,
      expense_ledger: row.expense_ledger,
      description: row.description || "",
    });
    setIsExpenseTypeDialogOpen(true);
  };

  const handleDeleteExpenseTypeDetail = async () => {
    if (!expenseTypeDeleteTarget) return;

    setIsDeletingExpenseType(true);
    try {
      const { error } = await expenseTypeDetails.delete(expenseTypeDeleteTarget.id);

      if (error) {
        toast.error("Failed to delete expense type details", {
          description: error.message,
        });
        return;
      }

      setExpenseTypeRows((prev) =>
        prev.filter((item) => item.id !== expenseTypeDeleteTarget.id)
      );
      setExpenseTypeDeleteTarget(null);
      toast.success("Expense type details deleted");
    } finally {
      setIsDeletingExpenseType(false);
    }
  };

  const handleProjectOfExpenseFormChange = (
    key: keyof ProjectOfExpenseDetailsForm,
    value: string
  ) => {
    setProjectOfExpenseForm((prev) => ({ ...prev, [key]: value }));
  };

  const handleAddProjectOfExpenseDetails = async () => {
    if (!orgId) return;

    if (!projectOfExpenseForm.project_of_expense.trim()) {
      toast.error("Project of Expense is required");
      return;
    }

    setIsAddingProjectOfExpense(true);

    try {
      const { data, error } = isEditingProjectOfExpense
        ? await projectOfExpenseDetails.update(editingProjectOfExpenseId!, {
          project_of_expense: projectOfExpenseForm.project_of_expense,
          project_description: projectOfExpenseForm.project_description,
        })
        : await projectOfExpenseDetails.create({
          project_of_expense: projectOfExpenseForm.project_of_expense,
          project_description: projectOfExpenseForm.project_description,
        });

      if (error) throw error;

      toast.success(
        isEditingProjectOfExpense
          ? "Project of expense details updated"
          : "Project of expense details added"
      );

      if (data) {
        if (isEditingProjectOfExpense) {
          setProjectOfExpenseRows((prev) =>
            prev.map((row) => (row.id === data.id ? data : row))
          );
        } else {
          setProjectOfExpenseRows((prev) =>
            [...prev, data].sort((first, second) =>
              first.project_of_expense.localeCompare(second.project_of_expense)
            )
          );
        }
      }

      setProjectOfExpenseForm({
        project_of_expense: "",
        project_description: "",
      });
      setIsEditingProjectOfExpense(false);
      setEditingProjectOfExpenseId(null);
      setIsProjectOfExpenseDialogOpen(false);
    } catch (error: any) {
      toast.error(
        isEditingProjectOfExpense
          ? "Failed to update project of expense details"
          : "Failed to add project of expense details",
        {
          description: error.message,
        }
      );
    } finally {
      setIsAddingProjectOfExpense(false);
    }
  };

  const openAddProjectOfExpenseDialog = () => {
    setIsEditingProjectOfExpense(false);
    setEditingProjectOfExpenseId(null);
    setProjectOfExpenseForm({
      project_of_expense: "",
      project_description: "",
    });
    setIsProjectOfExpenseDialogOpen(true);
  };

  const openEditProjectOfExpenseDialog = (row: ProjectOfExpenseDetail) => {
    setIsEditingProjectOfExpense(true);
    setEditingProjectOfExpenseId(row.id);
    setProjectOfExpenseForm({
      project_of_expense: row.project_of_expense,
      project_description: row.project_description || "",
    });
    setIsProjectOfExpenseDialogOpen(true);
  };

  const handleDeleteProjectOfExpenseDetail = async () => {
    if (!projectOfExpenseDeleteTarget) return;

    setIsDeletingProjectOfExpense(true);
    try {
      const { error } = await projectOfExpenseDetails.delete(
        projectOfExpenseDeleteTarget.id
      );

      if (error) {
        toast.error("Failed to delete project of expense details", {
          description: error.message,
        });
        return;
      }

      setProjectOfExpenseRows((prev) =>
        prev.filter((item) => item.id !== projectOfExpenseDeleteTarget.id)
      );
      setProjectOfExpenseDeleteTarget(null);
      toast.success("Project of expense details deleted");
    } finally {
      setIsDeletingProjectOfExpense(false);
    }
  };



  return (
    <div className="space-y-6">
      <PageHeader
        title="Organisation Settings"
        description="Configure the expense form, approver mappings, abbreviations and display names for your organisation."
      />

      {/* <Tabs defaultValue="columns" className="space-y-6">
        <TabsList>
          <TabsTrigger value="branding">Branding & Theming</TabsTrigger>
          <TabsTrigger value="columns">Expense Columns</TabsTrigger>
        </TabsList> */}

      {/* ----- Branding & Theming ----- */}
      {/* <TabsContent value="branding">
        <Card>
          <CardHeader>
            <CardTitle>Branding &amp; Theming</CardTitle>
            <CardDescription>
              Customize your organization's logo and colors
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <div className="space-y-2">
                <Label>Logo</Label>
                <Input
                  type="file"
                  accept="image/*"
                  onChange={(e) =>
                    e.target.files && setLogoFile(e.target.files[0])
                  }
                />
                {logoPreview && (
                  <img
                    src={logoPreview}
                    alt="Logo Preview"
                    className="h-16 w-auto object-contain border"
                  />
                )}
              </div>
              <div className="space-y-2">
                <Label>Primary Color</Label>
                <Input
                  type="color"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label>Accent Color</Label>
                <Input
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                />
              </div>
            </div>
            <Button onClick={handleSaveBranding}>Save Branding</Button>
          </CardContent>
        </Card>
      </TabsContent> */}

      {/* ----- Expense Columns ----- */}
      {/* <TabsContent value="columns"> */}
      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1.5">
              <CardTitle className="leading-snug">Expense Columns </CardTitle>
              <CardDescription>
                Configure columns and field types for the expense form
              </CardDescription>
            </div>
            <Button onClick={handleAddColumn} className="w-full sm:w-auto">
              <PlusCircle className="w-4 h-4" />
              Add Column
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-4">
            {columns.map((col) => (
              <div
                key={col.key}
                className="flex items-center justify-between gap-3 p-3 sm:p-4 border rounded-lg"
              >
                <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                  <Checkbox
                    aria-label={`Show ${col.label} column`}
                    checked={col.visible}
                    onCheckedChange={(v) =>
                      setColumns((prev) =>
                        prev.map((c) =>
                          c.key === col.key
                            ? { ...c, visible: v as boolean }
                            : c
                        )
                      )
                    }
                    disabled={defaultColumns.some((c) => c.key === col.key)}
                  />
                  <div>
                    <p className="font-medium">{col.label}</p>
                    <p className="text-sm text-muted-foreground">
                      Type: {col.type}
                      {col.options && Array.isArray(col.options)
                        ? ` (${col.options.length} options)`
                        : ""}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`Edit ${col.label} column`}
                    onClick={() => handleEditColumn(col)}
                  >
                    <Settings2 className="w-4 h-4" />
                  </Button>
                  {!defaultColumns.some((c) => c.key === col.key) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                      aria-label={`Delete ${col.label} column`}
                      onClick={() => handleDeleteColumn(col.key)}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="flex justify-end">
            <Button onClick={handleSaveColumns}>Save Columns</Button>
          </div>
        </CardContent>
      </Card>

      {/* Expense Type → Approver Mapping */}
      {(() => {
        const expenseTypeCol = (columns as any[]).find(
          (c: any) =>
            c.key === "expense_type" ||
            String(c.label || "").trim().toLowerCase() === "expense type"
        );
        const expenseTypeOptions: string[] = expenseTypeCol?.options
          ? Array.isArray(expenseTypeCol.options)
            ? (expenseTypeCol.options as any[]).map((o: any) =>
              typeof o === "object" ? o.value ?? o.label : String(o)
            )
            : []
          : [];

        const expenseTypeOptionsForSelect: ApproverOption[] = expenseTypeOptions.map((o) => ({
          value: o,
          label: o,
        }));

        const displayRows = expenseTypeApproverMapping.map((_, index) => index);

        const updateMappingEntry = (
          index: number,
          updates: Partial<ExpenseTypeApproverMappingEntry>
        ) => {
          setExpenseTypeApproverMapping((prev) => {
            const next = [...prev];
            const base = next[index] || {
              expense_type: [],
              approver_id: [],
              second_approver_id: [],
              enabled: true,
            };
            next[index] = {
              ...base,
              ...updates,
            };
            return next;
          });
        };

        const renderRow = (index: number) => {
          const entry = expenseTypeApproverMapping[index];
          if (!entry) return null;
          const resolvedApproverIds = normalizeIds(entry?.approver_id);
          const resolvedApproverNames = normalizeNames(entry?.approver_name);
          const selectedApproverIds =
            resolvedApproverIds.length > 0
              ? resolvedApproverIds
              : resolveIdsFromNames(resolvedApproverNames);

          const resolvedSecondApproverIds = normalizeIds(
            entry?.second_approver_id
          );
          const resolvedSecondApproverNames = normalizeNames(
            entry?.second_approver_name
          );
          const selectedSecondApproverIds =
            resolvedSecondApproverIds.length > 0
              ? resolvedSecondApproverIds
              : resolveIdsFromNames(resolvedSecondApproverNames);

          const selectedExpenseTypes = normalizeIds(entry?.expense_type).filter(
            (t) => t !== "__new__"
          );

          return (
            <div
              key={index}
              className="flex flex-col gap-4 p-4 border bg-muted/30 rounded-lg"
            >
              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
                <div className="space-y-1 min-w-0">
                  <Label className="text-xs">Expense Type</Label>
                  <MultiSelect
                    options={expenseTypeOptionsForSelect}
                    value={selectedExpenseTypes}
                    onChange={(nextIds) => {
                      const newlyAdded = nextIds.filter(
                        (t) => !selectedExpenseTypes.includes(t) && t !== "__new__"
                      );
                      const validIds: string[] = [];
                      for (const t of nextIds) {
                        if (newlyAdded.includes(t)) {
                          const conflictRow = expenseTypeApproverMapping.find(
                            (m, i) =>
                              i !== index &&
                              normalizeIds(m.expense_type).some(
                                (et) => et.trim().toLowerCase() === t.trim().toLowerCase()
                              )
                          );
                          if (conflictRow) {
                            const approverNames = [
                              ...normalizeIds(conflictRow.approver_id).map(getApproverLabel),
                              ...normalizeIds(conflictRow.second_approver_id).map(getApproverLabel),
                            ].filter(Boolean);
                            if (approverNames.length > 0) {
                              toast.warning(
                                `Approver (${approverNames.join(", ")}) is already assigned for expense type "${t}".`
                              );
                            } else {
                              toast.warning(
                                `Expense type "${t}" is already assigned in another mapping.`
                              );
                            }
                            continue;
                          }
                        }
                        validIds.push(t);
                      }
                      updateMappingEntry(index, {
                        expense_type: validIds,
                      });
                    }}
                    placeholder="Select expense types"
                    searchPlaceholder="Search expense type..."
                    hideBadges
                  />
                </div>
                <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5 min-w-0">
                    <Label className="text-xs">Approver</Label>
                    <MultiSelect
                      options={approverOptions}
                      value={selectedApproverIds}
                      onChange={(nextIds) => {
                        const newlyAdded = nextIds.filter((id) => !selectedApproverIds.includes(id));
                        const validIds: string[] = [];
                        for (const id of nextIds) {
                          if (newlyAdded.includes(id) && selectedSecondApproverIds.includes(id)) {
                            const name = getApproverLabel(id);
                            toast.warning(
                              `"${name}" is already assigned as Second Approver for this expense type.`
                            );
                            continue;
                          }
                          validIds.push(id);
                        }
                        updateMappingEntry(index, {
                          approver_id: validIds,
                          approver_name: validIds.length
                            ? validIds.map(getApproverLabel).join(", ")
                            : undefined,
                        });
                      }}
                      placeholder="Select one or more approvers"
                      searchPlaceholder="Search approver"
                      hideBadges
                    />
                    <div className="flex items-center gap-2 pt-1">
                      <Checkbox
                        id={`exp-approver-check-${index}`}
                        checked={entry?.approver_enabled !== false && entry?.enabled !== false}
                        onCheckedChange={(checked) => {
                          const isApproverOn = checked === true;
                          const isSecondOn = entry?.second_approver_enabled === true && entry?.enabled !== false;
                          updateMappingEntry(index, {
                            approver_enabled: isApproverOn,
                            enabled: isApproverOn || isSecondOn,
                          });
                        }}
                      />
                      <label htmlFor={`exp-approver-check-${index}`} className="text-xs text-muted-foreground cursor-pointer select-none">
                        Show 1st Approver on form
                      </label>
                    </div>
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <Label className="text-xs">Second Approver</Label>
                    <MultiSelect
                      options={approverOptions}
                      value={selectedSecondApproverIds}
                      onChange={(nextIds) => {
                        const newlyAdded = nextIds.filter((id) => !selectedSecondApproverIds.includes(id));
                        const validIds: string[] = [];
                        for (const id of nextIds) {
                          if (newlyAdded.includes(id) && selectedApproverIds.includes(id)) {
                            const name = getApproverLabel(id);
                            toast.warning(
                              `"${name}" is already assigned as Approver for this expense type.`
                            );
                            continue;
                          }
                          validIds.push(id);
                        }
                        updateMappingEntry(index, {
                          second_approver_id: validIds,
                          second_approver_name: validIds.length
                            ? validIds.map(getApproverLabel).join(", ")
                            : undefined,
                        });
                      }}
                      placeholder="Select one or more approvers"
                      searchPlaceholder="Search second approver"
                      hideBadges
                    />
                    <div className="flex items-center gap-2 pt-1">
                      <Checkbox
                        id={`exp-second-approver-check-${index}`}
                        checked={entry?.second_approver_enabled === true && entry?.enabled !== false}
                        onCheckedChange={(checked) => {
                          const isSecondOn = checked === true;
                          const isApproverOn = entry?.approver_enabled !== false && entry?.enabled !== false;
                          updateMappingEntry(index, {
                            second_approver_enabled: isSecondOn,
                            enabled: isApproverOn || isSecondOn,
                          });
                        }}
                      />
                      <label htmlFor={`exp-second-approver-check-${index}`} className="text-xs text-muted-foreground cursor-pointer select-none">
                        Show 2nd Approver on form
                      </label>
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 justify-self-end text-destructive hover:text-destructive hover:bg-destructive/10 lg:mt-5"
                  onClick={() =>
                    handleRemoveExpenseTypeApproverMappingRow(index)
                  }
                  title="Remove mapping"
                  aria-label="Remove mapping"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>

              {(selectedExpenseTypes.length > 0 || selectedApproverIds.length > 0 || selectedSecondApproverIds.length > 0) && (
                <div className="w-full pt-4 border-t flex flex-col gap-6">
                  {selectedExpenseTypes.length > 0 && (
                    <div className="w-full">
                      <p className="text-sm font-medium mb-2 text-foreground/80">
                        Expense Types ({selectedExpenseTypes.length}) :
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {selectedExpenseTypes.map((type) => (
                          <Badge key={type} variant="secondary" className="gap-1 font-normal bg-background border">
                            {type}
                            <button
                              type="button"
                              aria-label={`Remove expense type ${type}`}
                              className="ml-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                              onClick={() => {
                                updateMappingEntry(index, {
                                  expense_type: selectedExpenseTypes.filter((t) => t !== type),
                                });
                              }}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}

                  {(selectedApproverIds.length > 0 || selectedSecondApproverIds.length > 0) && (
                    <div className="flex flex-wrap gap-x-12 gap-y-6">
                      {selectedApproverIds.length > 0 && (
                        <div className="flex-1 min-w-[200px]">
                          <p className="text-sm font-medium mb-2 text-foreground/80">
                            Approvers ({selectedApproverIds.length}) :
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {selectedApproverIds.map((id) => (
                              <Badge key={id} variant="secondary" className="gap-1 font-normal bg-background border">
                                {getApproverLabel(id)}
                                <button
                                  type="button"
                                  aria-label={`Remove approver ${getApproverLabel(id)}`}
                                  className="ml-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                                  onClick={() => {
                                    const nextIds = selectedApproverIds.filter((t) => t !== id);
                                    updateMappingEntry(index, {
                                      approver_id: nextIds,
                                      approver_name: nextIds.length ? nextIds.map(getApproverLabel).join(", ") : undefined,
                                    });
                                  }}
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}

                      {selectedSecondApproverIds.length > 0 && (
                        <div className="flex-1 min-w-[200px]">
                          <p className="text-sm font-medium mb-2 text-foreground/80">
                            Second Approvers ({selectedSecondApproverIds.length}) :
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {selectedSecondApproverIds.map((id) => (
                              <Badge key={id} variant="secondary" className="gap-1 font-normal bg-background border">
                                {getApproverLabel(id)}
                                <button
                                  type="button"
                                  aria-label={`Remove second approver ${getApproverLabel(id)}`}
                                  className="ml-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                                  onClick={() => {
                                    const nextIds = selectedSecondApproverIds.filter((t) => t !== id);
                                    updateMappingEntry(index, {
                                      second_approver_id: nextIds,
                                      second_approver_name: nextIds.length ? nextIds.map(getApproverLabel).join(", ") : undefined,
                                    });
                                  }}
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        };

        return (
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <CardTitle className="leading-snug">Expense Type → Approver Mapping ( Without Campus Wise )</CardTitle>
                  <CardDescription>
                    Set approver and second approver for each expense type.
                    These will auto-fill on the new expense form when a user
                    selects an expense type.
                  </CardDescription>
                </div>
                <Button
                  onClick={handleAddExpenseTypeApproverMappingRow}
                  className="w-full sm:w-auto"
                >
                  <Plus className="w-4 h-4" />
                  Add Mapping
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-3">
                {displayRows.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">
                    No mappings added yet. Click &quot;Add Mapping&quot; to create a new expense type → approver mapping.
                  </p>
                ) : (
                  displayRows.map((index) => renderRow(index))
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  // type="button"
                  // variant="outline"
                  // size="sm"
                  onClick={handleAddExpenseTypeApproverMappingRow}
                >
                  <Plus className="w-4 h-4" />
                  Add Mapping
                </Button>
                <Button
                  onClick={handleSaveExpenseTypeApproverMapping}
                  disabled={savingExpenseTypeMapping}
                >
                  {savingExpenseTypeMapping ? "Saving…" : "Save Mapping"}
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      })()}

      {/* Location → Approver Mapping */}
      {(() => {
        const locationCol = columns.find((c) => c.key === "location");
        const locationOptions: string[] = locationCol?.options
          ? Array.isArray(locationCol.options)
            ? (locationCol.options as any[]).map((o: any) =>
              typeof o === "object" ? o.value ?? o.label : String(o)
            )
            : []
          : [];

        const locationOptionsForSelect: ApproverOption[] = locationOptions.map((o) => ({
          value: o,
          label: o,
        }));

        const expenseTypeCol = (columns as any[]).find(
          (c: any) =>
            c.key === "expense_type" ||
            String(c.label || "")
              .trim()
              .toLowerCase() === "expense type"
        );
        const expenseTypeOptions: string[] = expenseTypeCol?.options
          ? Array.isArray(expenseTypeCol.options)
            ? (expenseTypeCol.options as any[]).map((o: any) =>
              typeof o === "object" ? o.value ?? o.label : String(o)
            )
            : []
          : [];

        const expenseTypeOptionsForSelect: ApproverOption[] = expenseTypeOptions.map((o) => ({
          value: o,
          label: o,
        }));

        const displayRows = locationApproverMapping.map((_, index) => index);

        const updateMappingEntry = (
          index: number,
          updates: Partial<LocationApproverMappingEntry>
        ) => {
          setLocationApproverMapping((prev) => {
            const next = [...prev];
            const base = next[index] || {
              location: "",
              expense_type: [],
              approver_id: [],
              second_approver_id: [],
              enabled: true,
            };
            next[index] = {
              ...base,
              ...updates,
            };
            return next;
          });
        };

        const renderRow = (index: number) => {
          const entry = locationApproverMapping[index];
          if (!entry) return null;
          const location = entry.location;
          const resolvedApproverIds = normalizeIds(entry?.approver_id);
          const resolvedApproverNames = normalizeNames(entry?.approver_name);
          const selectedApproverIds =
            resolvedApproverIds.length > 0
              ? resolvedApproverIds
              : resolveIdsFromNames(resolvedApproverNames);

          const resolvedSecondApproverIds = normalizeIds(
            entry?.second_approver_id
          );
          const resolvedSecondApproverNames = normalizeNames(
            entry?.second_approver_name
          );
          const selectedSecondApproverIds =
            resolvedSecondApproverIds.length > 0
              ? resolvedSecondApproverIds
              : resolveIdsFromNames(resolvedSecondApproverNames);

          const selectedLocations = normalizeIds(entry?.location).filter((t) => t !== "__new__");
          const selectedExpenseTypes = normalizeIds(entry?.expense_type);

          return (
            <div
              key={index}
              className="flex flex-col gap-4 p-4 border bg-muted/30 rounded-lg"
            >
              <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_auto]">
                <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1">
                  <div className="space-y-1">
                    <Label className="text-xs">Location</Label>
                    <MultiSelect
                      options={locationOptionsForSelect}
                      value={selectedLocations}
                      onChange={(nextIds) => {
                        const newlyAdded = nextIds.filter(
                          (l) => !selectedLocations.includes(l) && l !== "__new__"
                        );
                        const validIds: string[] = [];
                        for (const loc of nextIds) {
                          if (newlyAdded.includes(loc)) {
                            // Only check conflict if expense_type is already selected in this row
                            if (selectedExpenseTypes.length > 0) {
                              let hasConflict = false;
                              for (let i = 0; i < locationApproverMapping.length; i++) {
                                if (i === index) continue;
                                const otherRow = locationApproverMapping[i];
                                const otherLocs = normalizeIds(otherRow.location).filter((l) => l !== "__new__");
                                if (otherLocs.some((l) => l.trim().toLowerCase() === loc.trim().toLowerCase())) {
                                  const otherTypes = normalizeIds(otherRow.expense_type);
                                  const matchingTypes = selectedExpenseTypes.filter((ct) =>
                                    otherTypes.some((ot) => ot.trim().toLowerCase() === ct.trim().toLowerCase())
                                  );

                                  if (matchingTypes.length > 0) {
                                    hasConflict = true;
                                    const approverNames = [
                                      ...normalizeIds(otherRow.approver_id).map(getApproverLabel),
                                      ...normalizeIds(otherRow.second_approver_id).map(getApproverLabel),
                                    ].filter(Boolean);
                                    const approverPart = approverNames.length > 0
                                      ? `Approver (${approverNames.join(", ")}) is already assigned`
                                      : `Mapping already exists`;
                                    toast.warning(
                                      `${approverPart} for location "${loc}" with expense type "${matchingTypes.join(", ")}".`
                                    );
                                    break;
                                  }
                                }
                              }
                              if (hasConflict) continue;
                            }
                          }
                          validIds.push(loc);
                        }
                        updateMappingEntry(index, { location: validIds });
                      }}
                      placeholder="Select locations"
                      searchPlaceholder="Search location..."
                      hideBadges
                    />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">
                      Expense Type (optional)
                    </Label>
                    <MultiSelect
                      options={expenseTypeOptionsForSelect}
                      value={selectedExpenseTypes}
                      onChange={(nextIds) => {
                        const newlyAdded = nextIds.filter((t) => !selectedExpenseTypes.includes(t));
                        const validIds: string[] = [];
                        for (const type of nextIds) {
                          if (newlyAdded.includes(type)) {
                            // Only check conflict if location is already selected in this row
                            if (selectedLocations.length > 0) {
                              let hasConflict = false;
                              for (const loc of selectedLocations) {
                                for (let i = 0; i < locationApproverMapping.length; i++) {
                                  if (i === index) continue;
                                  const otherRow = locationApproverMapping[i];
                                  const otherLocs = normalizeIds(otherRow.location).filter((l) => l !== "__new__");
                                  if (otherLocs.some((l) => l.trim().toLowerCase() === loc.trim().toLowerCase())) {
                                    const otherTypes = normalizeIds(otherRow.expense_type);
                                    if (otherTypes.some((ot) => ot.trim().toLowerCase() === type.trim().toLowerCase())) {
                                      hasConflict = true;
                                      const approverNames = [
                                        ...normalizeIds(otherRow.approver_id).map(getApproverLabel),
                                        ...normalizeIds(otherRow.second_approver_id).map(getApproverLabel),
                                      ].filter(Boolean);
                                      const approverPart = approverNames.length > 0
                                        ? `Approver (${approverNames.join(", ")}) is already assigned`
                                        : `Mapping already exists`;
                                      toast.warning(
                                        `${approverPart} for location "${loc}" with expense type "${type}".`
                                      );
                                      break;
                                    }
                                  }
                                }
                                if (hasConflict) break;
                              }
                              if (hasConflict) continue;
                            }
                          }
                          validIds.push(type);
                        }
                        updateMappingEntry(index, {
                          expense_type: validIds,
                        });
                      }}
                      placeholder="Select expense types"
                      searchPlaceholder="Search expense type..."
                      hideBadges
                    />
                  </div>
                </div>
                <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5 min-w-0">
                    <Label className="text-xs">Approver</Label>
                    <MultiSelect
                      options={approverOptions}
                      value={selectedApproverIds}
                      onChange={(nextIds) => {
                        const newlyAdded = nextIds.filter((id) => !selectedApproverIds.includes(id));
                        const validIds: string[] = [];
                        for (const id of nextIds) {
                          if (newlyAdded.includes(id) && selectedSecondApproverIds.includes(id)) {
                            const name = getApproverLabel(id);
                            toast.warning(
                              `"${name}" is already assigned as Second Approver for this location mapping.`
                            );
                            continue;
                          }
                          validIds.push(id);
                        }
                        updateMappingEntry(index, {
                          approver_id: validIds,
                          approver_name: validIds.length
                            ? validIds.map(getApproverLabel).join(", ")
                            : undefined,
                        });
                      }}
                      placeholder="Select one or more approvers"
                      searchPlaceholder="Search approver"
                      hideBadges
                    />
                    <div className="flex items-center gap-2 pt-1">
                      <Checkbox
                        id={`loc-approver-check-${index}`}
                        checked={entry?.approver_enabled !== false && entry?.enabled !== false}
                        onCheckedChange={(checked) => {
                          const isApproverOn = checked === true;
                          const isSecondOn = entry?.second_approver_enabled === true && entry?.enabled !== false;
                          updateMappingEntry(index, {
                            approver_enabled: isApproverOn,
                            enabled: isApproverOn || isSecondOn,
                          });
                        }}
                      />
                      <label htmlFor={`loc-approver-check-${index}`} className="text-xs text-muted-foreground cursor-pointer select-none">
                        Show 1st Approver on form
                      </label>
                    </div>
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <Label className="text-xs">Second Approver</Label>
                    <MultiSelect
                      options={approverOptions}
                      value={selectedSecondApproverIds}
                      onChange={(nextIds) => {
                        const newlyAdded = nextIds.filter((id) => !selectedSecondApproverIds.includes(id));
                        const validIds: string[] = [];
                        for (const id of nextIds) {
                          if (newlyAdded.includes(id) && selectedApproverIds.includes(id)) {
                            const name = getApproverLabel(id);
                            toast.warning(
                              `"${name}" is already assigned as Approver for this location mapping.`
                            );
                            continue;
                          }
                          validIds.push(id);
                        }
                        updateMappingEntry(index, {
                          second_approver_id: validIds,
                          second_approver_name: validIds.length
                            ? validIds.map(getApproverLabel).join(", ")
                            : undefined,
                        });
                      }}
                      placeholder="Select one or more approvers"
                      searchPlaceholder="Search second approver"
                      hideBadges
                    />
                    <div className="flex items-center gap-2 pt-1">
                      <Checkbox
                        id={`loc-second-approver-check-${index}`}
                        checked={entry?.second_approver_enabled === true && entry?.enabled !== false}
                        onCheckedChange={(checked) => {
                          const isSecondOn = checked === true;
                          const isApproverOn = entry?.approver_enabled !== false && entry?.enabled !== false;
                          updateMappingEntry(index, {
                            second_approver_enabled: isSecondOn,
                            enabled: isApproverOn || isSecondOn,
                          });
                        }}
                      />
                      <label htmlFor={`loc-second-approver-check-${index}`} className="text-xs text-muted-foreground cursor-pointer select-none">
                        Show 2nd Approver on form
                      </label>
                    </div>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 justify-self-end text-destructive hover:text-destructive hover:bg-destructive/10 lg:mt-5"
                  onClick={() => handleRemoveLocationApproverMappingRow(index)}
                  title="Remove mapping"
                  aria-label="Remove mapping"
                >
                  <Trash2 className="w-4 h-4" />
                </Button>
              </div>

              {(selectedLocations.length > 0 || selectedExpenseTypes.length > 0 || selectedApproverIds.length > 0 || selectedSecondApproverIds.length > 0) && (
                <div className="w-full pt-4 border-t flex-col gap-6">
                  {(selectedLocations.length > 0 || selectedApproverIds.length > 0 || selectedSecondApproverIds.length > 0) && (
                    <div className="flex flex-wrap gap-x-12 gap-y-6">
                      {selectedLocations.length > 0 && (
                        <div className="flex-1 min-w-[200px]">
                          <p className="text-sm font-medium mb-2 text-foreground/80">
                            Locations ({selectedLocations.length}) :
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {selectedLocations.map((loc) => (
                              <Badge key={loc} variant="secondary" className="gap-1 font-normal bg-background border">
                                {locationOptionsForSelect.find((o) => o.value === loc)?.label || loc}
                                <button
                                  type="button"
                                  aria-label={`Remove location ${loc}`}
                                  className="ml-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                                  onClick={() => {
                                    updateMappingEntry(index, {
                                      location: selectedLocations.filter((t) => t !== loc),
                                    });
                                  }}
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}

                      {selectedApproverIds.length > 0 && (
                        <div className="flex-1 min-w-[200px]">
                          <p className="text-sm font-medium mb-2 text-foreground/80">
                            Approvers ({selectedApproverIds.length}) :
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {selectedApproverIds.map((id) => (
                              <Badge key={id} variant="secondary" className="gap-1 font-normal bg-background border">
                                {getApproverLabel(id)}
                                <button
                                  type="button"
                                  aria-label={`Remove approver ${getApproverLabel(id)}`}
                                  className="ml-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                                  onClick={() => {
                                    const nextIds = selectedApproverIds.filter((t) => t !== id);
                                    updateMappingEntry(index, {
                                      approver_id: nextIds,
                                      approver_name: nextIds.length ? nextIds.map(getApproverLabel).join(", ") : undefined,
                                    });
                                  }}
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}

                      {selectedSecondApproverIds.length > 0 && (
                        <div className="flex-1 min-w-[200px]">
                          <p className="text-sm font-medium mb-2 text-foreground/80">
                            Second Approvers ({selectedSecondApproverIds.length}) :
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {selectedSecondApproverIds.map((id) => (
                              <Badge key={id} variant="secondary" className="gap-1 font-normal bg-background border">
                                {getApproverLabel(id)}
                                <button
                                  type="button"
                                  aria-label={`Remove second approver ${getApproverLabel(id)}`}
                                  className="ml-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                                  onClick={() => {
                                    const nextIds = selectedSecondApproverIds.filter((t) => t !== id);
                                    updateMappingEntry(index, {
                                      second_approver_id: nextIds,
                                      second_approver_name: nextIds.length ? nextIds.map(getApproverLabel).join(", ") : undefined,
                                    });
                                  }}
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              </Badge>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {selectedExpenseTypes.length > 0 && (
                    <div className="w-full">
                      <p className="text-sm font-medium mb-2 mt-2 text-foreground/80">
                        Expense Types ({selectedExpenseTypes.length}) :
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {selectedExpenseTypes.map((type) => (
                          <Badge key={type} variant="secondary" className="gap-1 font-normal bg-background border">
                            {type}
                            <button
                              type="button"
                              aria-label={`Remove expense type ${type}`}
                              className="ml-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
                              onClick={() => {
                                updateMappingEntry(index, {
                                  expense_type: selectedExpenseTypes.filter((t) => t !== type),
                                });
                              }}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        };

        return (
          <Card>
            <CardHeader>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 space-y-1.5">
                  <CardTitle className="leading-snug">Project of Expenses → Approver Mapping (Campus Wise)</CardTitle>
                  <CardDescription>
                    Set approver and second approver for each project of
                    expense. These will auto-fill on the new expense form
                    when a user selects a project.
                  </CardDescription>
                </div>
                <Button
                  // type="button"
                  // variant="outline"
                  // size="sm"
                  onClick={handleAddLocationApproverMappingRow}
                  className="w-full sm:w-auto"
                >
                  <Plus className="w-4 h-4" />
                  Add Mapping
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-3">
                {displayRows.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">
                    No mappings added yet. Click &quot;Add Mapping&quot; to create a new location → approver mapping.
                  </p>
                ) : (
                  displayRows.map((index) => renderRow(index))
                )}
              </div>
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  onClick={handleAddLocationApproverMappingRow}
                >
                  <Plus className="w-4 h-4" />
                  Add Mapping
                </Button>
                <Button
                  onClick={handleSaveLocationApproverMapping}
                  disabled={savingLocationMapping}
                >
                  {savingLocationMapping ? "Saving…" : "Save Mapping"}
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      })()}

      <Dialog open={showColumnDialog} onOpenChange={setShowColumnDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingColumn?.key?.startsWith("custom_field_")
                ? "Add Column"
                : "Edit Column"}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-2">
            <div className="space-y-2">
              <Label htmlFor="column-label">Column Label</Label>
              <Input
                id="column-label"
                value={editingColumn?.label || ""}
                onChange={(e) =>
                  setEditingColumn((prev) =>
                    prev
                      ? {
                        ...prev,
                        label: e.target.value,
                        key: prev.key.startsWith("custom_field_")
                          ? prev.key
                          : e.target.value
                            .toLowerCase()
                            .replace(/\s+/g, "_"),
                      }
                      : null
                  )
                }
                disabled={
                  !editingColumn?.key?.startsWith("custom_field_") &&
                  defaultColumns.some((c) => c.key === editingColumn?.key)
                }
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="column-type">Field Type</Label>
              <Select
                value={editingColumn?.type}
                onValueChange={(value: ColumnConfig["type"]) =>
                  setEditingColumn((prev) =>
                    prev ? { ...prev, type: value } : null
                  )
                }
                disabled={defaultColumns.some(
                  (c) => c.key === editingColumn?.key
                )}
              >
                <SelectTrigger id="column-type" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="text">Text</SelectItem>
                  <SelectItem value="number">Number</SelectItem>
                  <SelectItem value="date">Date</SelectItem>
                  <SelectItem value="textarea">Text Area</SelectItem>
                  <SelectItem value="dropdown">Dropdown</SelectItem>
                  <SelectItem value="radio">Radio</SelectItem>
                  <SelectItem value="checkbox">Checkbox</SelectItem>
                  {/* <SelectItem value="file">File Upload</SelectItem> */}
                </SelectContent>
              </Select>
            </div>

            {["dropdown", "radio", "checkbox"].includes(
              editingColumn?.type || ""
            ) &&
              editingColumn?.key !== "approver" && (
                <div className="space-y-2">
                  <Label htmlFor="column-options">Options (one per line)</Label>
                  <Textarea
                    id="column-options"
                    value={newOptions}
                    onChange={(e) => setNewOptions(e.target.value)}
                    placeholder="Enter options..."
                    rows={5}
                    className="max-h-48 overflow-y-auto"
                  />
                </div>
              )}

            {editingColumn?.key === "approver" && (
              <div className="text-sm text-muted-foreground p-2 bg-muted rounded-md">
                Options for this field are automatically populated with
                organization members who can approve expenses (owners,
                admins, and managers).
              </div>
            )}

            <div className="flex items-center space-x-2">
              <Checkbox
                id="column-required"
                checked={editingColumn?.required}
                onCheckedChange={(v) =>
                  setEditingColumn((prev) =>
                    prev ? { ...prev, required: v as boolean } : null
                  )
                }
              />
              <Label htmlFor="column-required">Required field</Label>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={handleSaveColumn} className="w-full sm:w-auto">
              Save Column
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1.5">
              <CardTitle className="leading-snug">Expense Type Abbreviations Details</CardTitle>
              <CardDescription>
                Add and edit Group, Sub-Group, Expense Ledger, and Description
                entries.
              </CardDescription>
            </div>
            <Button onClick={openAddExpenseTypeDialog} className="w-full sm:w-auto">
              <PlusCircle className="w-4 h-4" />
              Add
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Input
              value={expenseTypeSearchQuery}
              onChange={(e) => setExpenseTypeSearchQuery(e.target.value)}
              placeholder="Search by Group, Sub-Group, Expense Ledger / Expense Type, Description"
              aria-label="Search expense type details"
            />
          </div>

          <div className="data-table-wrap">
            <Table className="min-w-[860px] table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[18%] whitespace-normal break-words">
                    Group
                  </TableHead>
                  <TableHead className="w-[18%] whitespace-normal break-words">
                    Sub-Group
                  </TableHead>
                  <TableHead className="w-[24%] whitespace-normal break-words">
                    Expense Ledger / Expense Type
                  </TableHead>
                  <TableHead className="w-[28%] whitespace-normal break-words">
                    Expense Type Description
                  </TableHead>
                  <TableHead className="w-[12%] text-right whitespace-normal break-words">
                    Action
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoadingExpenseTypeRows ? (
                  <TableSkeleton colSpan={5} rows={5} />
                ) : filteredExpenseTypeRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="py-6 text-muted-foreground">
                      {expenseTypeRows.length === 0
                        ? "No expense type details found."
                        : "No matching expense type details found."}
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedExpenseTypeRows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-normal break-words align-top">
                        {row.group}
                      </TableCell>
                      <TableCell className="whitespace-normal break-words align-top">
                        {row.sub_group}
                      </TableCell>
                      <TableCell className="whitespace-normal break-words align-top">
                        {row.expense_ledger}
                      </TableCell>
                      <TableCell className="whitespace-normal break-words align-top">
                        {row.description || "-"}
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8"
                            aria-label={`Edit ${row.expense_ledger || "expense type details"}`}
                            onClick={() => openEditExpenseTypeDialog(row)}
                          >
                            <Edit className="w-4 h-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                            aria-label={`Delete ${row.expense_ledger || "expense type details"}`}
                            onClick={() => setExpenseTypeDeleteTarget(row)}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {!isLoadingExpenseTypeRows && filteredExpenseTypeRows.length > 0 && (
            <Pagination
              currentPage={expenseTypeCurrentPage}
              totalPages={expenseTypeTotalPages}
              totalItems={totalExpenseTypeItems}
              onPageChange={setExpenseTypeCurrentPage}
              itemLabel="Expense Type Details"
            />
          )}

          <Dialog
            open={isExpenseTypeDialogOpen}
            onOpenChange={setIsExpenseTypeDialogOpen}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>
                  {isEditingExpenseType
                    ? "Edit Expense Type Details"
                    : "Add Expense Type Details"}
                </DialogTitle>
              </DialogHeader>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 max-h-[70vh] overflow-y-auto pr-2">
                <div className="space-y-2">
                  <Label htmlFor="expense-type-group">Group</Label>
                  <Input
                    id="expense-type-group"
                    value={expenseTypeForm.group}
                    onChange={(e) =>
                      handleExpenseTypeFormChange("group", e.target.value)
                    }
                    placeholder="e.g. Operational Expenses"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="expense-type-sub-group">Sub-Group</Label>
                  <Input
                    id="expense-type-sub-group"
                    value={expenseTypeForm.sub_group}
                    onChange={(e) =>
                      handleExpenseTypeFormChange("sub_group", e.target.value)
                    }
                    placeholder="e.g. OE Utilities"
                  />
                </div>

                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="expense-type-ledger">Expense Ledger / Expense Type</Label>
                  <Input
                    id="expense-type-ledger"
                    value={expenseTypeForm.expense_ledger}
                    onChange={(e) =>
                      handleExpenseTypeFormChange(
                        "expense_ledger",
                        e.target.value
                      )
                    }
                    placeholder="e.g. OU Electricity Charges"
                  />
                </div>

                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="expense-type-description">Description</Label>
                  <Textarea
                    id="expense-type-description"
                    value={expenseTypeForm.description}
                    onChange={(e) =>
                      handleExpenseTypeFormChange("description", e.target.value)
                    }
                    placeholder="Optional description"
                    rows={3}
                  />
                </div>
              </div>

              <DialogFooter>
                <Button
                  onClick={handleAddExpenseTypeDetails}
                  disabled={isAddingExpenseType}
                >
                  {isAddingExpenseType
                    ? isEditingExpenseType
                      ? "Updating..."
                      : "Adding..."
                    : isEditingExpenseType
                      ? "Update Expense Type Details"
                      : "Add Expense Type Details"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <AlertDialog
            open={Boolean(expenseTypeDeleteTarget)}
            onOpenChange={(open) => {
              if (!open && !isDeletingExpenseType) {
                setExpenseTypeDeleteTarget(null);
              }
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete expense type details?</AlertDialogTitle>
                <AlertDialogDescription>
                  Are you sure you want to delete
                  {expenseTypeDeleteTarget?.expense_ledger
                    ? ` \"${expenseTypeDeleteTarget.expense_ledger}\"`
                    : " this record"}
                  ?
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={isDeletingExpenseType} className="cursor-pointer">
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleDeleteExpenseTypeDetail}
                  disabled={isDeletingExpenseType}
                  className="cursor-pointer"
                >
                  {isDeletingExpenseType ? "Deleting..." : "Delete"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-1.5">
              <CardTitle className="leading-snug">Project of Expense Abbreviations Details</CardTitle>
              <CardDescription>
                Add and edit Project of Expense and Description entries.
              </CardDescription>
            </div>
            <Button onClick={openAddProjectOfExpenseDialog} className="w-full sm:w-auto">
              <PlusCircle className="w-4 h-4" />
              Add
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <Input
              value={projectOfExpenseSearchQuery}
              onChange={(e) => setProjectOfExpenseSearchQuery(e.target.value)}
              placeholder="Search by Project of Expense or Description"
              aria-label="Search project of expense details"
            />
          </div>

          <div className="data-table-wrap">
            <Table className="min-w-[900px] table-fixed">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-[35%] whitespace-normal break-words">
                    Project of Expense
                  </TableHead>
                  <TableHead className="w-[55%] whitespace-normal break-words">
                    Project of Expense Description
                  </TableHead>
                  <TableHead className="w-[10%] text-right whitespace-normal break-words">
                    Action
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoadingProjectOfExpenseRows ? (
                  <TableSkeleton colSpan={3} rows={5} />
                ) : filteredProjectOfExpenseRows.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={3} className="py-6 text-muted-foreground">
                      {projectOfExpenseRows.length === 0
                        ? "No project of expense details found."
                        : "No matching project of expense details found."}
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedProjectOfExpenseRows.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell className="whitespace-normal break-words align-top">
                        {row.project_of_expense}
                      </TableCell>
                      <TableCell className="whitespace-normal break-words align-top">
                        {row.project_description || "-"}
                      </TableCell>
                      <TableCell className="align-top">
                        <div className="flex items-center justify-end gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8"
                            aria-label={`Edit ${row.project_of_expense || "project of expense details"}`}
                            onClick={() => openEditProjectOfExpenseDialog(row)}
                          >
                            <Edit className="w-4 h-4" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-8 text-destructive hover:text-destructive hover:bg-destructive/10"
                            aria-label={`Delete ${row.project_of_expense || "project of expense details"}`}
                            onClick={() => setProjectOfExpenseDeleteTarget(row)}
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>

          {!isLoadingProjectOfExpenseRows &&
            filteredProjectOfExpenseRows.length > 0 && (
              <Pagination
                currentPage={projectOfExpenseCurrentPage}
                totalPages={projectOfExpenseTotalPages}
                totalItems={totalProjectOfExpenseItems}
                onPageChange={setProjectOfExpenseCurrentPage}
                itemLabel="Project of Expense Details"
              />
            )}

          <Dialog
            open={isProjectOfExpenseDialogOpen}
            onOpenChange={setIsProjectOfExpenseDialogOpen}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>
                  {isEditingProjectOfExpense
                    ? "Edit Project of Expense Details"
                    : "Add Project of Expense Details"}
                </DialogTitle>
              </DialogHeader>

              <div className="grid gap-4 max-h-[70vh] overflow-y-auto pr-2">
                <div className="space-y-2">
                  <Label htmlFor="project-of-expense-name">Project of Expense</Label>
                  <Input
                    id="project-of-expense-name"
                    value={projectOfExpenseForm.project_of_expense}
                    onChange={(e) =>
                      handleProjectOfExpenseFormChange(
                        "project_of_expense",
                        e.target.value
                      )
                    }
                    placeholder="e.g. Corporate Office"
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="project-of-expense-description">
                    Project of Expense Description
                  </Label>
                  <Textarea
                    id="project-of-expense-description"
                    value={projectOfExpenseForm.project_description}
                    onChange={(e) =>
                      handleProjectOfExpenseFormChange("project_description", e.target.value)
                    }
                    placeholder="Optional description"
                    rows={3}
                  />
                </div>
              </div>

              <DialogFooter>
                <Button
                  onClick={handleAddProjectOfExpenseDetails}
                  disabled={isAddingProjectOfExpense}
                >
                  {isAddingProjectOfExpense
                    ? isEditingProjectOfExpense
                      ? "Updating..."
                      : "Adding..."
                    : isEditingProjectOfExpense
                      ? "Update Project of Expense Details"
                      : "Add Project of Expense Details"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          <AlertDialog
            open={Boolean(projectOfExpenseDeleteTarget)}
            onOpenChange={(open) => {
              if (!open && !isDeletingProjectOfExpense) {
                setProjectOfExpenseDeleteTarget(null);
              }
            }}
          >
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  Delete project of expense details?
                </AlertDialogTitle>
                <AlertDialogDescription>
                  Are you sure you want to delete
                  {projectOfExpenseDeleteTarget?.project_of_expense
                    ? ` "${projectOfExpenseDeleteTarget.project_of_expense}"`
                    : " this record"}
                  ?
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel
                  disabled={isDeletingProjectOfExpense}
                  className="cursor-pointer"
                >
                  Cancel
                </AlertDialogCancel>
                <AlertDialogAction
                  onClick={handleDeleteProjectOfExpenseDetail}
                  disabled={isDeletingProjectOfExpense}
                  className="cursor-pointer"
                >
                  {isDeletingProjectOfExpense ? "Deleting..." : "Delete"}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </CardContent>
      </Card>

      <UserDisplayNamesSection />
      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle>TDS Dropdown Options</CardTitle>
            <CardDescription>
              Manage the TDS percentage, section, and new code options used in finance side.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            {tdsOptionFields.map(({ field, label }) => {
              const options = [...tdsOptions[field]].sort((a, b) =>
                  field === "tds_percentage"
                    ? Number(a) - Number(b)
                    : a.localeCompare(b)
                );

              return (
                <section key={field} className="space-y-3">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <h3 className="shrink-0 font-medium sm:w-24">{label}</h3>
                    <Input
                      className="w-64 max-w-full"
                      type={field === "tds_percentage" ? "number" : "text"}
                      min={field === "tds_percentage" ? 1 : undefined}
                      max={field === "tds_percentage" ? 50 : undefined}
                      step={field === "tds_percentage" ? 1 : undefined}
                      value={tdsOptionValues[field]}
                      onChange={(event) =>
                        setTdsOptionValues((current) => ({
                          ...current,
                          [field]: event.target.value,
                        }))
                      }
                      placeholder={`Add ${label} option`}
                      aria-label={`Add ${label} option`}
                    />
                    <Button
                      type="button"
                      onClick={() => void handleAddTdsOption(field)}
                      disabled={isSavingTdsOption || isDeletingTdsOption}
                    >
                      <Plus className="size-4" />
                      Add {label}
                    </Button>
                  </div>
                  {options.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No {label} options added.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {options.map((option) => (
                        <Badge
                          key={`${field}-${option}`}
                          variant="secondary"
                          className="gap-1.5 pr-1"
                        >
                          {field === "tds_percentage" ? `${option}%` : option}
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-5 text-muted-foreground hover:text-destructive"
                            disabled={isSavingTdsOption || isDeletingTdsOption}
                            aria-label={`Delete ${label} option ${option}`}
                            onClick={() =>
                              setTdsOptionDeleteTarget({ field, value: option })
                            }
                          >
                            <span className="sr-only">
                              Delete {label} option {option}
                            </span>
                            <X className="size-3.5" />
                          </Button>
                        </Badge>
                      ))}
                    </div>
                  )}
                  {field !== "new_code" && <hr className="border-border" />}
                </section>
              );
            })}
          </CardContent>
        </Card>
      )}

      <AlertDialog
        open={Boolean(tdsOptionDeleteTarget)}
        onOpenChange={(open) => {
          if (!open && !isDeletingTdsOption) setTdsOptionDeleteTarget(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete TDS dropdown option?</AlertDialogTitle>
            <AlertDialogDescription>
              Remove{" "}
              {tdsOptionDeleteTarget?.field === "tds_percentage"
                ? `${tdsOptionDeleteTarget.value}%`
                : tdsOptionDeleteTarget?.value}{" "}
              from{" "}
              {
                tdsOptionFields.find(
                  (item) => item.field === tdsOptionDeleteTarget?.field
                )?.label
              }{" "}
              options?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              disabled={isDeletingTdsOption}
              className="cursor-pointer"
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              disabled={isDeletingTdsOption}
              className="cursor-pointer"
              onClick={(event) => {
                event.preventDefault();
                void handleDeleteTdsOption();
              }}
            >
              {isDeletingTdsOption ? "Deleting..." : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* </TabsContent> */}
      {/* </Tabs> */}
    </div>
  );
}

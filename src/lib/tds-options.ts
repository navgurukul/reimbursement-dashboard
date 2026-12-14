import supabase from "@/lib/supabase";

export type TdsOptionField = "tds_percentage" | "section" | "new_code";

export type TdsDropdownSettings = Record<TdsOptionField, string[]>;

export const emptyTdsDropdownSettings: TdsDropdownSettings = {
  tds_percentage: [],
  section: [],
  new_code: [],
};

export const tdsOptionFields: {
  field: TdsOptionField;
  label: string;
}[] = [
  { field: "tds_percentage", label: "TDS %" },
  { field: "section", label: "Section" },
  { field: "new_code", label: "New Code" },
];

export async function fetchTdsDropdownOptions(orgId: string) {
  const { data, error } = await supabase
    .from("org_settings")
    .select("tds_percentage, section, new_code")
    .eq("org_id", orgId)
    .maybeSingle();

  if (error) return { data: null, error };

  const settings = data as Partial<TdsDropdownSettings> | null;
  const options = { ...emptyTdsDropdownSettings };
  for (const { field } of tdsOptionFields) {
    const values = settings?.[field];
    if (Array.isArray(values)) {
      options[field] = values.filter(
        (value): value is string => typeof value === "string"
      );
    }
  }

  return { data: options, error: null };
}

export async function saveTdsDropdownOptions(
  orgId: string,
  field: TdsOptionField,
  values: string[]
) {
  return supabase
    .from("org_settings")
    .upsert(
      { org_id: orgId, [field]: values },
      { onConflict: "org_id", ignoreDuplicates: false }
    );
}

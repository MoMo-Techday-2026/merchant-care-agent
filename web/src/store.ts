import { useCallback, useEffect, useState } from "react";
import type { MerchantSummary } from "@mca/shared";
import { getJson } from "./api.js";

type List = { items: MerchantSummary[]; incidentOpen: boolean };
export function useMerchants() {
  const [list, setList] = useState<List>({ items: [], incidentOpen: false });
  const [error, setError] = useState("");
  const reload = useCallback(() => getJson<List>("/merchants").then(l => { setList(l); setError(""); }, (e: Error) => setError(e.message)), []);
  useEffect(() => { void reload(); }, [reload]);
  return { ...list, error, reload };
}

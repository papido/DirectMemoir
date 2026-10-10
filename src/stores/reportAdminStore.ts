import { create } from "zustand";
import { supabase } from "../services/supabase";

interface ReportAdminState {
  userId: string | null;
  isAdmin: boolean;
  checkAccess: (userId: string | null) => Promise<void>;
}

let accessRequest = 0;
export const useReportAdminStore = create<ReportAdminState>((set) => ({
  userId: null,
  isAdmin: false,
  checkAccess: async (userId) => {
    const request = ++accessRequest;
    set({ userId, isAdmin: false });
    if (!userId) return;
    try {
      const { data, error } = await supabase.rpc("get_report_admin_access");
      if (request === accessRequest) set({ isAdmin: !error && data === true });
    } catch {
      if (request === accessRequest) set({ isAdmin: false });
    }
  },
}));

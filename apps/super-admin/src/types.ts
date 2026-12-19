export interface AdminSession {
  accessToken: string;
  refreshToken: string;
  admin: { id: string; email: string };
}

export interface PlatformPricing {
  baseMonthlyMinor: number;
  addonUserMinor: number;
  addonScreenMinor: number;
  addonOutletMinor: number;
  yearlyMonthsBilled: number;
}

export interface TenantPlanUpdate {
  planTier: "free" | "base";
  billingCycle: "monthly" | "yearly";
  extraUsers: number;
  extraScreens: number;
  extraOutlets: number;
}

export interface Tenant {
  id: string;
  name: string;
  country?: string | null;
  region?: string | null;
  phone?: string | null;
  status: "active" | "pending_payment" | "payment_failed";
  createdAt: string;
  outletCount: number;
  userCount?: number;
  screenCount?: number;
  planTier?: "free" | "base";
  billingCycle?: "monthly" | "yearly";
  extraUsers?: number;
  extraScreens?: number;
  extraOutlets?: number;
  monthlyPriceMinor?: number;
  yearlyPriceMinor?: number;
  billedPriceMinor?: number;
  limits?: { maxOutlets: number; maxUsers: number; maxScreens: number };
  usage?: { outlets: number; users: number; screens: number };
}

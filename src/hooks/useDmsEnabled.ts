import { useAuth } from "@/store/auth";
import { DMS_FEATURE } from "@/lib/features";

/** Whether DMs are available to the signed-in account (see DMS_FEATURE). */
export function useDmsEnabled(): boolean {
  const { isExtensionWallet } = useAuth();
  return DMS_FEATURE && !isExtensionWallet;
}

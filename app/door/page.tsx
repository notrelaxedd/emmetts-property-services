import { DoorFlow } from "@/components/door/door-flow";
import { loadDoorReps } from "@/components/quote/services-data";
import { loadDoorOptions, type DoorServiceOption } from "@/lib/door/booking";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

// Services, prices and reps come from Supabase and change from /admin/door.
export const dynamic = "force-dynamic";

async function loadServices(): Promise<DoorServiceOption[]> {
  const db = getSupabaseAdmin();
  if (!db) return [];
  try {
    return await loadDoorOptions(db);
  } catch (e) {
    console.error("[door] services:", e instanceof Error ? e.message : e);
    return [];
  }
}

export default async function DoorPage() {
  const [services, reps] = await Promise.all([loadServices(), loadDoorReps()]);
  return <DoorFlow services={services} reps={reps} />;
}

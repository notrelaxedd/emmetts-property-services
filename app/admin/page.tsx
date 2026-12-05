import { redirect } from "next/navigation"
import { requireOwner } from "@/lib/auth/session"

export const dynamic = "force-dynamic"

type Params = { stage?: string; id?: string; add?: string }

const ID_RE = /^[0-9a-f-]{36}$/i

/** Where an old front-page link (`/admin?stage=<key>&id=<id>`) lives now that the stage row is gone. */
function oldStageHref({ stage, id, add }: Params): string | null {
  const one = typeof id === "string" && ID_RE.test(id) ? id : null
  switch (stage) {
    case "ads":
      return "/admin/ads"
    case "leads":
      return one ? `/admin/leads/${one}` : "/admin/schedule"
    case "quotes":
      return one ? `/admin/quotes/${one}` : "/admin/schedule"
    case "customers":
      if (one) return `/admin/customers/${one}`
      return add === "1" ? "/admin/customers/new" : "/admin/customers"
    case "money":
      return "/admin/money"
    case "crew":
      return "/admin/employees"
    case "fleet":
      return "/admin/fleet"
    case "autopilot":
      return "/admin/autopilot"
    default:
      return null
  }
}

/** The console opens on Jobs. Links saved from the old front page still land on the matching full page. */
export default async function AdminHomePage({ searchParams }: { searchParams: Params }) {
  await requireOwner()
  redirect(oldStageHref(searchParams) ?? "/admin/schedule")
}

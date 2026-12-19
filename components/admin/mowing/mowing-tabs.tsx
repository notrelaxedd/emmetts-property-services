import Link from "next/link"
import { cn } from "@/lib/utils"

const TABS = [
  { key: "customers", href: "/admin/mowing", label: "Customers" },
  { key: "route", href: "/admin/mowing/route", label: "Route" },
  { key: "bills", href: "/admin/mowing/bills", label: "Bills" },
  { key: "settings", href: "/admin/mowing/settings", label: "Settings" },
] as const

export type MowingTabKey = (typeof TABS)[number]["key"]

/** Customers / Route / Bills / Settings at the top of the Mowing pages. */
export function MowingTabs({ active }: { active: MowingTabKey }) {
  return (
    <nav aria-label="Mowing views" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
      {TABS.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === active ? "page" : undefined}
          className={cn(
            "inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-full border px-3.5 text-sm font-medium transition-colors",
            t.key === active ? "border-sel bg-sel text-sel-fg" : "border-ink/25 bg-white text-ink hover:bg-accent",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )
}

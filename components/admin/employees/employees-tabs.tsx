import Link from "next/link"
import { cn } from "@/lib/utils"

const TABS = [
  { key: "crew", href: "/admin/employees", label: "Crew" },
  { key: "sales", href: "/admin/employees/sales", label: "Sales reps" },
  { key: "door", href: "/admin/door", label: "Door setup" },
  { key: "flyers", href: "/admin/employees/flyers", label: "Flyer workers" },
] as const

/** Crew / Sales reps / Flyer workers switch at the top of the Employees pages. */
export function EmployeesTabs({ active }: { active: (typeof TABS)[number]["key"] }) {
  return (
    <nav aria-label="Employee type" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
      {TABS.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={t.key === active ? "page" : undefined}
          className={cn(
            "inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-sm font-medium transition-colors",
            t.key === active ? "border-sel bg-sel text-sel-fg" : "border-ink/25 bg-white text-ink hover:bg-accent",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  )
}

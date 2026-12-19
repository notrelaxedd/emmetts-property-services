import Link from "next/link"
import { cn } from "@/lib/utils"

const TABS = [
  { key: "map", href: "/admin/canvass", label: "Map" },
  { key: "walk", href: "/admin/canvass/walk", label: "Walk" },
  { key: "plan", href: "/admin/canvass/plan", label: "Plan" },
  { key: "hangers", href: "/admin/canvass/hangers", label: "Hangers" },
  { key: "insights", href: "/admin/canvass/insights", label: "Insights" },
  { key: "settings", href: "/admin/canvass/settings", label: "Settings" },
] as const

export type CanvassTabKey = (typeof TABS)[number]["key"]

/** Map / Walk / Plan / Hangers / Insights / Settings switch at the top of the Canvass pages. */
export function CanvassTabs({ active }: { active: CanvassTabKey }) {
  return (
    <nav aria-label="Canvass views" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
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

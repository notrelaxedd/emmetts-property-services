import {
  Activity,
  BadgeDollarSign,
  CalendarClock,
  CalendarDays,
  Globe,
  Inbox,
  Landmark,
  LayoutDashboard,
  MapPinned,
  Megaphone,
  Rocket,
  Snowflake,
  Sprout,
  Users,
  UserRound,
  type LucideIcon,
} from "lucide-react"

export type AdminNavItem = { href: string; label: string; icon: LucideIcon; exact?: boolean; badge?: "pending" }

/** Owner console navigation, in display order. The dashboard is where `/admin` lands. */
export const adminNav: AdminNavItem[] = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard, exact: true },
  { href: "/admin/schedule", label: "Jobs", icon: CalendarDays },
  { href: "/admin/inbox", label: "Inbox", icon: Inbox, badge: "pending" },
  { href: "/admin/ads", label: "Ads", icon: Megaphone },
  { href: "/admin/mowing", label: "Mowing", icon: Sprout },
  { href: "/admin/snow", label: "Snow", icon: Snowflake },
  { href: "/admin/map", label: "Map", icon: MapPinned },
  { href: "/admin/availability", label: "Availability", icon: CalendarClock },
  { href: "/admin/employees", label: "Employees", icon: Users },
  { href: "/admin/customers", label: "Customers", icon: UserRound },
  { href: "/admin/money", label: "Money", icon: BadgeDollarSign },
  { href: "/admin/books", label: "Books", icon: Landmark },
  { href: "/admin/website", label: "Website", icon: Globe },
  { href: "/admin/autopilot", label: "Autopilot", icon: Rocket },
  { href: "/admin/fleet", label: "Fleet", icon: Activity },
]

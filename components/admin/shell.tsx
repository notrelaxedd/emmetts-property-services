import type * as React from "react"
import { AdminBrand } from "./brand"
import { FleetPanel, type FleetSummary } from "./fleet-panel"
import { AdminMobileNav } from "./mobile-nav"
import { AdminNav } from "./nav"
import { SignOutButton } from "./sign-out-button"

/** Grass along the foot of the rail. Decorative. */
function RailGrass() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 240 90"
      preserveAspectRatio="none"
      className="pointer-events-none absolute inset-x-0 bottom-0 h-24 w-full text-brand-green opacity-[0.16]"
    >
      <path
        fill="currentColor"
        d="M0 90V62c4 8 7 16 8 28h4c0-22 4-40 12-56-3 20-3 38-1 56h5c1-14 5-26 12-36-3 12-4 24-3 36h6c0-26 6-48 17-68-5 24-6 46-4 68h5c2-12 6-22 13-30-3 10-4 20-4 30h7c-1-24 3-46 13-66-4 22-4 44-2 66h6c1-16 6-30 14-42-4 14-5 28-4 42h6c-1-28 4-52 15-74-5 26-6 50-3 74h5c2-12 7-22 14-30-3 10-4 20-4 30h7c0-20 4-38 12-54-3 18-4 36-2 54h6c2-10 6-18 12-24-2 8-3 16-3 24h6c1-18 4-32 9-44v44z"
      />
    </svg>
  )
}

/**
 * Owner console chrome: left rail on desktop, top bar + drawer on mobile. `theme-console` switches the
 * whole page (dialogs and menus too) to the black-and-green theme in app/globals.css.
 * Server component; the interactive bits (NavLink, drawer) are client islands.
 */
export function AdminShell({
  pendingCount = 0,
  fleetSummary,
  userName,
  children,
}: {
  pendingCount?: number
  fleetSummary?: FleetSummary
  userName?: string
  children: React.ReactNode
}) {
  return (
    <div className="theme-console console-plane min-h-dvh text-[0.9375rem] leading-normal text-ink-body lg:grid lg:grid-cols-[15.5rem_1fr]">
      <a
        href="#main"
        className="sr-only z-toast rounded-full bg-sel px-5 py-3 font-semibold text-sel-fg focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>

      {/* Desktop rail */}
      <aside className="console-rail sticky top-0 hidden h-dvh flex-col gap-4 overflow-y-auto border-r border-ink/10 p-3 lg:flex">
        <RailGrass />
        <div className="relative px-1 pt-1">
          <AdminBrand />
        </div>
        <div className="relative">
          <AdminNav pendingCount={pendingCount} />
        </div>
        <div className="relative mt-auto space-y-2">
          <FleetPanel fleetSummary={fleetSummary} />
          <SignOutButton name={userName} />
        </div>
      </aside>

      <div className="min-w-0">
        {/* Mobile top bar */}
        <header className="sticky top-0 z-sticky flex h-14 items-center justify-between border-b border-ink/10 bg-paper/90 px-3 backdrop-blur lg:hidden">
          <AdminBrand />
          <AdminMobileNav pendingCount={pendingCount}>
            <FleetPanel fleetSummary={fleetSummary} />
            <SignOutButton name={userName} />
          </AdminMobileNav>
        </header>

        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1400px] p-4 outline-none lg:p-6">
          {children}
        </main>
      </div>
    </div>
  )
}

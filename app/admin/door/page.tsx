import { DoorHoursEditor, DoorServicesEditor, type DoorServiceRow } from "@/components/admin/door/door-setup"
import { EmployeesTabs } from "@/components/admin/employees/employees-tabs"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { PageHeader } from "@/components/ui/page-header"
import { requireOwner } from "@/lib/auth/session"
import { loadDoorSettings } from "@/lib/door/booking"
import { check } from "@/lib/ops/types"
import { requireSupabaseAdmin } from "@/lib/supabase/admin"

export const dynamic = "force-dynamic"
export const metadata = { title: "Door setup" }

const WEEK_MS = 7 * 86_400_000

type RepDoors = { name: string; booked: number; noSale: number; noAnswer: number }

async function load() {
  const db = requireSupabaseAdmin()
  const since = new Date(Date.now() - WEEK_MS).toISOString()
  const [services, settings, reps, knocks, leads] = await Promise.all([
    db.from("services").select("id, name, door_enabled, door_prices").eq("active", true).order("sort_order", { ascending: true }),
    loadDoorSettings(db),
    db.from("sales_reps").select("id, name").is("removed_at", null).order("name"),
    db.from("door_knocks").select("sales_rep_id, outcome").gte("created_at", since),
    db.from("leads").select("sales_rep_id").eq("source", "door").not("sales_rep_id", "is", null).gte("created_at", since),
  ])
  const rows: DoorServiceRow[] = (check(services, "door setup (services)") ?? []).map((s) => ({
    id: s.id,
    name: s.name,
    doorEnabled: s.door_enabled,
    prices: s.door_prices ?? {},
  }))
  const knockRows = check(knocks, "door setup (knocks)") ?? []
  const leadRows = check(leads, "door setup (leads)") ?? []
  const doors: RepDoors[] = (check(reps, "door setup (reps)") ?? []).map((r) => ({
    name: r.name,
    booked: leadRows.filter((l) => l.sales_rep_id === r.id).length,
    noSale: knockRows.filter((k) => k.sales_rep_id === r.id && k.outcome === "no_sale").length,
    noAnswer: knockRows.filter((k) => k.sales_rep_id === r.id && k.outcome === "no_answer").length,
  }))
  return { rows, settings, doors }
}

export default async function DoorSetupPage() {
  await requireOwner()
  let data: Awaited<ReturnType<typeof load>> | null = null
  let error: string | null = null
  try {
    data = await load()
  } catch (e) {
    error = e instanceof Error ? e.message : String(e)
  }

  return (
    <div className="space-y-5">
      <PageHeader title="Employees" description="What reps can sell on eodlawns.com/door, at what price, and when they can book it." />
      <EmployeesTabs active="door" />

      {error ? (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          Couldn&apos;t load the door setup: {error}
        </p>
      ) : null}

      {data ? (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Services and prices</CardTitle>
              <CardDescription>
                The price a rep quotes, by lawn size. Leave a size blank and the rep sees &quot;Quote on site&quot;: the job is still booked and you set that price
                afterwards.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DoorServicesEditor services={data.rows} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Bookable hours</CardTitle>
              <CardDescription>
                Reps can start a job between these times. A time is offered only when nothing else is on the calendar for the whole job, so reps can&apos;t double
                book.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <DoorHoursEditor hours={data.settings.hours} slotStep={data.settings.slot_step} daysAhead={data.settings.days_ahead} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Doors in the last 7 days</CardTitle>
              <CardDescription>Every door a rep logged: booked, no sale, or no answer.</CardDescription>
            </CardHeader>
            <CardContent>
              {data.doors.length === 0 ? (
                <p className="text-sm text-ink-muted">No sales reps yet. Add them under Sales reps.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[24rem] text-sm">
                    <thead>
                      <tr className="border-b border-ink/15 text-left text-ink-muted">
                        <th scope="col" className="py-2 font-medium">
                          Rep
                        </th>
                        <th scope="col" className="py-2 text-right font-medium">
                          Booked
                        </th>
                        <th scope="col" className="py-2 text-right font-medium">
                          No sale
                        </th>
                        <th scope="col" className="py-2 text-right font-medium">
                          No answer
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.doors.map((d) => (
                        <tr key={d.name} className="border-b border-ink/10 last:border-0">
                          <th scope="row" className="py-2 text-left font-medium text-ink">
                            {d.name}
                          </th>
                          <td className="py-2 text-right tabular-nums">{d.booked}</td>
                          <td className="py-2 text-right tabular-nums">{d.noSale}</td>
                          <td className="py-2 text-right tabular-nums">{d.noAnswer}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  )
}

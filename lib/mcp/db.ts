/**
 * Small query helpers for the agent tools. Every read in lib/mcp goes through an explicit column
 * list AND a field-by-field projection in code, so a column added to a table later never leaks out.
 */
import type { Db } from "@/lib/ops/types";

/** Hard cap on rows any tool returns. */
export const MAX_ROWS = 100;

/** Raised for a database error; the tool answers with a generic error, details stay in the server log. */
export class DbError extends Error {
  constructor(where: string, detail: string) {
    super(`${where}: ${detail}`);
    this.name = "DbError";
  }
}

/** Raised for bad input the schema can't catch (unknown id, mismatched lead/customer). Shown to the agent. */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ToolInputError";
  }
}

type Res<T> = { data: T | null; error: { message: string } | null };
type AnyRes = { data: unknown; error: { message: string } | null };
/** The success branch's data type (supabase-js responses are a union of success | error). */
type Ok<R extends AnyRes> = Extract<R, { error: null }> extends never ? R["data"] : Extract<R, { error: null }>["data"];

/** Data from a supabase-js response, or a DbError. */
export function must<R extends AnyRes>(where: string, res: R): Ok<R> {
  if (res.error) throw new DbError(where, res.error.message);
  return res.data as Ok<R>;
}

/** Split ids into chunks so `.in()` filters stay well under PostgREST's URL length limit. */
export function chunks<T>(items: T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export const unique = <T,>(xs: (T | null | undefined)[]): T[] => Array.from(new Set(xs.filter((x): x is T => x != null)));

/** Rows of `table` whose `col` is in `ids`, fetched in chunks. `build` adds the select + extra filters. */
export async function selectIn<R>(
  db: Db,
  where: string,
  ids: string[],
  build: (chunk: string[]) => PromiseLike<Res<R[]>>,
): Promise<R[]> {
  const out: R[] = [];
  for (const c of chunks(unique(ids))) out.push(...(must(where, await build(c)) ?? []));
  return out;
}

/** Escape LIKE wildcards in user text. */
export const likeEscape = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export function cap<T>(rows: T[], limit = MAX_ROWS): { rows: T[]; truncated: boolean } {
  const n = Math.min(limit, MAX_ROWS);
  return { rows: rows.slice(0, n), truncated: rows.length > n };
}

// Shared browser helpers: safe HTML templating, API calls, money, toasts.

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

class Safe {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const render = (v) => {
  if (v instanceof Safe) return v.s;
  if (Array.isArray(v)) return v.map(render).join("");
  if (v == null || v === false || v === true) return "";
  return esc(v);
};
// html`...` escapes every interpolated value unless it is itself html`...`.
export const html = (strings, ...vals) => new Safe(strings.reduce((out, s, i) => out + s + (i < vals.length ? render(vals[i]) : ""), ""));
export const raw = (s) => new Safe(s);

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function api(path, { method = "GET", body, form } = {}) {
  const opts = { method, headers: {}, credentials: "same-origin" };
  if (form) opts.body = form;
  else if (body !== undefined) {
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  let res;
  try { res = await fetch("/api" + path, opts); } catch { throw new ApiError("Can't reach the server. Check your connection and try again.", 0); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || "Something went wrong. Try again.", res.status);
  return data;
}

export const money = (cents) => (cents == null ? "—" : "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
export const bytes = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB");
export const date = (s) => new Date(s.replace(" ", "T") + "Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
export const dateTime = (s) => new Date(s.replace(" ", "T") + "Z").toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
export const hours = (h) => (h < 1 ? Math.round(h * 60) + " min" : h.toFixed(1) + " h");

export function toast(message, kind = "ok") {
  let host = document.querySelector(".toasts");
  if (!host) {
    host = Object.assign(document.createElement("div"), { className: "toasts" });
    host.setAttribute("aria-live", "polite");
    document.body.append(host);
  }
  const el = Object.assign(document.createElement("div"), { className: `toast toast-${kind}`, textContent: message });
  host.append(el);
  setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 300); }, 3800);
}

// Run an async action from a button: disables it, shows failures as a toast.
export async function busy(button, fn) {
  if (button?.disabled) return;
  if (button) { button.disabled = true; button.classList.add("is-busy"); }
  try { return await fn(); }
  catch (e) { toast(e.message || "Something went wrong.", "err"); }
  finally { if (button) { button.disabled = false; button.classList.remove("is-busy"); } }
}

export const formData = (form) => Object.fromEntries(new FormData(form).entries());

export const SWATCH = {
  Graphite: "#3a3f45", Charcoal: "#2e3135", Black: "#16181a", "Carbon Black": "#1b1c1d", "Signal Orange": "#ff6a2b", Orange: "#ff7a2f",
  "Bone White": "#ebe6da", White: "#f2f2f0", "Slate Blue": "#5c7691", Blue: "#2f6fd0", Forest: "#2f5a43", Clear: "#c9d6dc",
  Sand: "#cdb892", Terracotta: "#b9623f", Sage: "#93a58a", "Light Grey": "#b4b8bb", Red: "#c23a2e",
};

// Scroll-reveal: anything with [data-reveal] fades up when it enters view.
let io;
export function reveal(root = document) {
  const els = root.querySelectorAll("[data-reveal]:not(.in)");
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) {
    els.forEach((el) => el.classList.add("in"));
    return;
  }
  io ||= new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); }
  }, { rootMargin: "0px 0px -8% 0px" });
  els.forEach((el, i) => { el.style.transitionDelay = `${Math.min(i % 6, 5) * 60}ms`; io.observe(el); });
}

export const LOGO = raw(`<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M4 22.5 16 28l12-5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M4 16.5 16 22l12-5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M16 4 4 9.5 16 15l12-5.5z" fill="var(--accent)" stroke="var(--accent)" stroke-width="2" stroke-linejoin="round"/></svg>`);

# Layerwright

A 3D-printing business in a box: storefront, instant quoting, order tracking and a
staff back office. Self-contained in this folder; it does not touch the
property-services app in the repository root.

**Brand:** Layerwright — "Parts, built a layer at a time." Graphite drafting-sheet
look, one accent colour (filament orange `#ff6a2b`), IBM Plex type.

## Run it

Needs Node 22.13 or newer. No database server to install.

```bash
cd layerwright
npm install
npm start
```

Open http://localhost:4000. Staff sign in at http://localhost:4000/admin. On the
first start the server creates the staff account and prints its password once
(or set `ADMIN_EMAIL` / `ADMIN_PASSWORD`, see `.env.example`), and fills the
catalog with eight starter parts.

```bash
npm test
```

## What customers can do

| Page | What it does |
| --- | --- |
| `/print` | **Print my file.** Upload an STL; the server measures volume, surface and size, and prices it live as you change filament, colour, layer height, infill density and pattern, walls, supports, finish, turnaround and quantity. |
| `/catalog` | Buy a part as a **design file** (download), a **finished print**, or both. Rotatable 3D preview. |
| `/design` | **Custom design** brief with attachments. Staff reply with a fixed quote; accepting it creates an order. Also handles manual quotes for files that can't be auto-priced. |
| `/cart`, `/checkout` | Cart, shipping method, address, order notes. |
| `/account` | Orders with a live progress tracker, purchased files, custom requests, past uploads. |
| `/track` | Guest tracking by order number and email. |

## What staff can do (`/admin`)

- **Dashboard:** revenue collected, money outstanding, jobs in production, open requests.
- **Orders:** board by stage (Received → In queue → Printing → Finishing → Quality check → Shipped → Delivered), record payment, add carrier and tracking, print a packing slip, download the customer's model.
- **Catalog:** add and edit parts, upload the model and a photo, set file and print prices.
- **Requests:** read briefs, send quotes, upload the finished design.
- **Files:** every upload in one place.

## Changing prices and options

Everything a customer can choose, and what it costs, is in `server/config.js`:
materials and colours, per-gram rates, machine rate, setup fee, order minimum,
quantity breaks, finishes, lead times, shipping methods, build volume.

A quote is: plastic used (shell from wall count, plus infill, plus supports) ×
material rate, plus estimated machine hours × hourly rate, plus finishing, times
the rush factor, less any quantity break, plus a per-line setup fee.

## How it is built

- `server/` — Express API, SQLite via Node's built-in driver, files on disk.
  `stl.js` reads and measures models, `pricing.js` is the quoting engine,
  `shop.js` is the customer API, `admin.js` the staff API.
- `public/` — the storefront and back office: plain HTML, CSS and JavaScript
  modules, no build step. `js/viewer.js` is the WebGL model viewer.
- `data/` — created at runtime: the database and every uploaded file. Back this
  folder up; it is the whole shop.

Things worth knowing:

- Prices are always computed on the server. The browser only sends choices.
- Uploaded and for-sale files live outside the web root under random names. A
  design file can be downloaded only by a customer with a **paid** order for it.
- The 3D preview of a for-sale part is a reduced-detail copy, not the file being
  sold. It deters casual copying; it is not DRM. Upload a photo instead if you
  want no 3D preview for a part.

## Not built yet

- **Online card payment.** Orders are placed as "awaiting payment" and staff
  record payment by hand in the back office. Connecting a processor such as
  Stripe is the next step before taking real orders.
- **Email.** No order confirmations or shipping emails are sent.
- **Password reset** and staff account management screens.
- **Sales tax** and live carrier rates (shipping is flat-rate).
- 3MF, OBJ and STEP uploads are accepted but go to a manual quote; only STL is
  measured automatically.

## Hosting

This is a long-running Node server that writes to local disk, so host it
somewhere with a persistent volume (a small VPS, Fly.io, Render, Railway). It is
not suited to serverless platforms as it stands. Put it behind HTTPS and set
`NODE_ENV=production` and `TRUST_PROXY=1`.

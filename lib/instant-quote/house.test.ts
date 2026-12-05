import { describe, expect, it } from "vitest";
import { addressKey, findHouse, pickBuildingOnParcel, pickNearestBuilding, pickParcel, pointInRing, ringAreaSqft, ringCentroid, sameAddress, type Ring } from "./house";

/** A lat/lng rectangle around a centre, sized in metres. */
function box(lat: number, lng: number, wM: number, hM: number): Ring {
  const dLat = hM / 2 / 111_320;
  const dLng = wM / 2 / (111_320 * Math.cos((lat * Math.PI) / 180));
  return [
    [lng - dLng, lat - dLat],
    [lng + dLng, lat - dLat],
    [lng + dLng, lat + dLat],
    [lng - dLng, lat + dLat],
    [lng - dLng, lat - dLat],
  ];
}

const STREET = { lat: 41.48407, lng: -81.85219 };
// South lot (the visitor's) and the lot across the street.
const southLot = box(41.48385, -81.85217, 20, 40);
const northLot = box(41.48442, -81.85228, 20, 40);
const southHouse = box(41.4838, -81.85217, 12, 10);
const southShed = box(41.48372, -81.85222, 3, 3);
const northHouse = box(41.48438, -81.85228, 12, 10);

const asFeature = (ring: Ring, attributes: Record<string, unknown> = {}) => ({ attributes, geometry: { rings: [ring] } });
function fakeFetch(parcels: unknown[], buildings: unknown[]): typeof fetch {
  return (async (url: RequestInfo | URL) => {
    const features = String(url).includes("Taxparcels") ? parcels : buildings;
    return new Response(JSON.stringify({ features }), { status: 200 });
  }) as typeof fetch;
}

describe("geometry", () => {
  it("measures a ring's middle and area", () => {
    const c = ringCentroid(southHouse);
    expect(c.lat).toBeCloseTo(41.4838, 6);
    expect(c.lng).toBeCloseTo(-81.85217, 6);
    // 12 m x 10 m = 120 m² ≈ 1,292 sq ft
    expect(ringAreaSqft(southHouse)).toBeGreaterThan(1250);
    expect(ringAreaSqft(southHouse)).toBeLessThan(1330);
  });

  it("knows inside from outside", () => {
    expect(pointInRing(41.48385, -81.85217, southLot)).toBe(true);
    expect(pointInRing(STREET.lat, STREET.lng, southLot)).toBe(false);
  });
});

describe("address matching", () => {
  it("keys on the house number and street name", () => {
    expect(addressKey("21011 W. Avalon Dr, Rocky River, OH")).toEqual({ number: "21011", street: "AVALON" });
    expect(addressKey("Avalon Dr")).toBeNull();
    expect(sameAddress("21011 avalon drive", "21011 AVALON DR, ROCKY RIVER, OH, 44116")).toBe(true);
    expect(sameAddress("21011 Avalon Dr", "21020 AVALON DR, ROCKY RIVER, OH, 44116")).toBe(false);
  });
});

describe("choosing", () => {
  const parcels = [
    { address: "21020 AVALON DR, ROCKY RIVER, OH, 44116", ring: northLot },
    { address: "21011 AVALON DR, ROCKY RIVER, OH, 44116", ring: southLot },
  ];

  it("takes the parcel with the matching address even when the point is on the street", () => {
    expect(pickParcel(parcels, STREET.lat, STREET.lng, "21011 Avalon Dr, Rocky River")?.ring).toBe(southLot);
  });

  it("falls back to the parcel the point is inside, and never guesses between neighbours", () => {
    expect(pickParcel(parcels, 41.48442, -81.85228, "no number here")?.ring).toBe(northLot);
    expect(pickParcel(parcels, STREET.lat, STREET.lng, "99999 Somewhere Else")).toBeNull();
  });

  it("picks the house on the lot, not the shed or the neighbour's", () => {
    expect(pickBuildingOnParcel([northHouse, southShed, southHouse], southLot)).toBe(southHouse);
    expect(pickBuildingOnParcel([northHouse, southShed], southLot)).toBeNull();
  });

  it("without a parcel, takes the nearest house-sized building", () => {
    expect(pickNearestBuilding([southShed, southHouse, northHouse], 41.48395, -81.85217)).toBe(southHouse);
    expect(pickNearestBuilding([southShed], STREET.lat, STREET.lng)).toBeNull();
  });
});

describe("findHouse", () => {
  const parcelFeatures = [asFeature(northLot, { par_addr_all: "21020 AVALON DR, ROCKY RIVER, OH, 44116" }), asFeature(southLot, { par_addr_all: "21011 AVALON DR, ROCKY RIVER, OH, 44116" })];

  it("centres on the roof of the matching address", async () => {
    const spot = await findHouse({ ...STREET, address: "21011 Avalon Dr, Rocky River, OH 44116" }, { fetchImpl: fakeFetch(parcelFeatures, [asFeature(northHouse), asFeature(southHouse)]) });
    expect(spot.snappedTo).toBe("building");
    expect(spot.lat).toBeCloseTo(41.4838, 5);
    expect(spot.lng).toBeCloseTo(-81.85217, 5);
    // The matching lot's outline comes back for the map, not the neighbour's.
    expect(spot.lot).toHaveLength(southLot.length);
    expect(spot.lot?.[0][1]).toBeCloseTo(southLot[0][1], 5);
  });

  it("returns the auditor's facts for the lot, and nothing about the owner", async () => {
    const record = {
      par_addr_all: "21011 AVALON DR, ROCKY RIVER, OH, 44116",
      parcel_owner: "SOMEBODY",
      parcel_lot_size: 12780,
      parcel_acreage: 0.2801,
      tax_luc_description: "1-FAMILY PLATTED LOT",
      prop_class_desc: "RESIDENTIAL",
      total_res_liv_area: 2648,
      max_res_heights: 2,
      max_age: 1926,
      garage_type: "ATTACHED",
      garage_capacity: 3,
      total_legal_front: 80.8,
    };
    const spot = await findHouse({ ...STREET, address: "21011 Avalon Dr" }, { fetchImpl: fakeFetch([asFeature(southLot, record)], [asFeature(southHouse)]) });
    expect(spot.auditor).toMatchObject({ lot_sqft: 12780, lot_acres: 0.2801, living_sqft: 2648, stories: 2, year_built: 1926, garage_type: "ATTACHED", garage_cars: 3, frontage_ft: 80.8 });
    expect(spot.auditor?.building_footprint_sqft).toBeGreaterThan(1250);
    expect(JSON.stringify(spot.auditor)).not.toContain("SOMEBODY");
  });

  it("uses the middle of the lot when no building is mapped on it", async () => {
    const spot = await findHouse({ ...STREET, address: "21011 Avalon Dr" }, { fetchImpl: fakeFetch(parcelFeatures, [asFeature(northHouse)]) });
    expect(spot.snappedTo).toBe("parcel");
    expect(spot.lat).toBeCloseTo(41.48385, 5);
  });

  it("keeps the given point when the lookups are down", async () => {
    const down = (async () => new Response("nope", { status: 503 })) as typeof fetch;
    expect(await findHouse({ ...STREET, address: "21011 Avalon Dr" }, { fetchImpl: down })).toEqual({ ...STREET, snappedTo: "none", auditor: null, lot: null });
  });
});

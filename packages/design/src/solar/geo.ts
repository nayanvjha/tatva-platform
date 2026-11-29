/**
 * SI-001 (D-SI-01): a small static table of Indian cities to latitude and longitude. The city comes
 * from the Home Project as free text (`HomeRequirements.city`); here it is matched to a point by a
 * fixed alias table. No geocoding API, no network. Latitude is north-positive, longitude is
 * east-positive, both in degrees.
 *
 * Coordinates are the standard city-centre points (WGS84), rounded to two decimals (about a
 * kilometre), which is far finer than a per-room sun estimate needs. The list starts with the main
 * metros and tier-1 cities and is meant to grow; an unknown city returns null and the caller then
 * says the solar estimate needs a known city.
 */

export interface GeoPoint {
  /** Canonical display name. */
  city: string;
  /** Degrees north. */
  lat: number;
  /** Degrees east. */
  lon: number;
}

/** Indian cities with their coordinates (WGS84, city centre). */
export const INDIAN_CITIES: readonly GeoPoint[] = [
  { city: 'Mumbai', lat: 19.08, lon: 72.88 },
  { city: 'Delhi', lat: 28.61, lon: 77.21 },
  { city: 'Bengaluru', lat: 12.97, lon: 77.59 },
  { city: 'Hyderabad', lat: 17.39, lon: 78.49 },
  { city: 'Ahmedabad', lat: 23.03, lon: 72.58 },
  { city: 'Chennai', lat: 13.08, lon: 80.27 },
  { city: 'Kolkata', lat: 22.57, lon: 88.36 },
  { city: 'Pune', lat: 18.52, lon: 73.86 },
  { city: 'Jaipur', lat: 26.91, lon: 75.79 },
  { city: 'Surat', lat: 21.17, lon: 72.83 },
  { city: 'Lucknow', lat: 26.85, lon: 80.95 },
  { city: 'Kanpur', lat: 26.45, lon: 80.33 },
  { city: 'Nagpur', lat: 21.15, lon: 79.09 },
  { city: 'Indore', lat: 22.72, lon: 75.86 },
  { city: 'Bhopal', lat: 23.26, lon: 77.41 },
  { city: 'Visakhapatnam', lat: 17.69, lon: 83.22 },
  { city: 'Patna', lat: 25.59, lon: 85.14 },
  { city: 'Vadodara', lat: 22.31, lon: 73.18 },
  { city: 'Coimbatore', lat: 11.02, lon: 76.96 },
  { city: 'Kochi', lat: 9.93, lon: 76.27 },
  { city: 'Thiruvananthapuram', lat: 8.52, lon: 76.94 },
  { city: 'Chandigarh', lat: 30.73, lon: 76.78 },
  { city: 'Guwahati', lat: 26.14, lon: 91.74 },
  { city: 'Bhubaneswar', lat: 20.3, lon: 85.82 },
  { city: 'Nashik', lat: 19.99, lon: 73.79 },
  { city: 'Rajkot', lat: 22.3, lon: 70.8 },
  { city: 'Mysuru', lat: 12.3, lon: 76.65 },
  { city: 'Mangaluru', lat: 12.91, lon: 74.86 },
  { city: 'Dehradun', lat: 30.32, lon: 78.03 },
  { city: 'Amritsar', lat: 31.63, lon: 74.87 },
];

/** Common spellings and old names that map to a canonical city above. */
const ALIASES: Readonly<Record<string, string>> = {
  bombay: 'Mumbai',
  'new delhi': 'Delhi',
  ncr: 'Delhi',
  gurugram: 'Delhi',
  gurgaon: 'Delhi',
  noida: 'Delhi',
  bangalore: 'Bengaluru',
  bengaluru: 'Bengaluru',
  hyderabad: 'Hyderabad',
  secunderabad: 'Hyderabad',
  madras: 'Chennai',
  calcutta: 'Kolkata',
  poona: 'Pune',
  trivandrum: 'Thiruvananthapuram',
  cochin: 'Kochi',
  ernakulam: 'Kochi',
  mysore: 'Mysuru',
  mangalore: 'Mangaluru',
  vizag: 'Visakhapatnam',
  baroda: 'Vadodara',
};

const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[^a-z\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const BY_NORM = new Map<string, GeoPoint>(INDIAN_CITIES.map((c) => [norm(c.city), c]));

/**
 * The coordinates for a free-text city, or null when the city is not in the table. Matching is
 * case- and punctuation-insensitive and understands common spellings and old names; a string that
 * contains a known city name (for example "Andheri, Mumbai") matches that city.
 */
export function cityGeo(city: string | null | undefined): GeoPoint | null {
  if (!city) return null;
  const n = norm(city);
  if (!n) return null;
  const alias = ALIASES[n];
  const exact = BY_NORM.get(n) ?? (alias ? (BY_NORM.get(norm(alias)) ?? null) : null);
  if (exact) return exact;
  // Fall back to a contained city or alias name, longest first so "new delhi" wins over "delhi".
  const candidates = [
    ...INDIAN_CITIES.map((c) => ({ key: norm(c.city), city: c })),
    ...Object.entries(ALIASES).map(([k, v]) => ({ key: k, city: BY_NORM.get(norm(v))! })),
  ].sort((a, b) => b.key.length - a.key.length);
  for (const { key, city: c } of candidates) {
    if (c && new RegExp(`(^|\\s)${key}(\\s|$)`).test(n)) return c;
  }
  return null;
}

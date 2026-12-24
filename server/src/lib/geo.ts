// eslint-disable-next-line @typescript-eslint/no-var-requires
const geoip = require('fast-geoip') as { lookup: (ip: string) => Promise<{ city?: string; region?: string; country?: string } | null> };

const COUNTRY = new Intl.DisplayNames(['en'], { type: 'region' });
const STATES: Record<string, string> = {
  AP: 'Andhra Pradesh', AR: 'Arunachal Pradesh', AS: 'Assam', BR: 'Bihar', CH: 'Chandigarh', CT: 'Chhattisgarh', CG: 'Chhattisgarh',
  DL: 'Delhi', GA: 'Goa', GJ: 'Gujarat', HP: 'Himachal Pradesh', HR: 'Haryana', JH: 'Jharkhand', JK: 'Jammu & Kashmir', KA: 'Karnataka',
  KL: 'Kerala', MH: 'Maharashtra', ML: 'Meghalaya', MN: 'Manipur', MP: 'Madhya Pradesh', MZ: 'Mizoram', NL: 'Nagaland', OR: 'Odisha',
  OD: 'Odisha', PB: 'Punjab', PY: 'Puducherry', RJ: 'Rajasthan', SK: 'Sikkim', TG: 'Telangana', TS: 'Telangana', TN: 'Tamil Nadu',
  TR: 'Tripura', UP: 'Uttar Pradesh', UT: 'Uttarakhand', UK: 'Uttarakhand', WB: 'West Bengal',
};

const isPrivate = (ip: string) => /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][0-9a-f]{2}:|fe80:)/i.test(ip);
const cache = new Map<string, string | null>();

/** Approximate place of an IP address ("New Delhi, Delhi, India"), or null when it is not known. */
export const locateIp = async (ip: string): Promise<string | null> => {
  if (isPrivate(ip)) return 'Local network';
  if (cache.has(ip)) return cache.get(ip)!;
  let place: string | null = null;
  try {
    const g = await geoip.lookup(ip);
    if (g?.country) {
      const region = g.country === 'IN' && g.region ? STATES[g.region] : undefined;
      place = [g.city, region !== g.city ? region : undefined, COUNTRY.of(g.country)].filter(Boolean).join(', ') || null;
    }
  } catch {
    place = null;
  }
  if (cache.size > 5000) cache.clear();
  cache.set(ip, place);
  return place;
};

/** Larger Indian cities, to name a shared position without asking an outside map service. */
const CITIES: [string, number, number][] = [
  ['New Delhi', 28.61, 77.21], ['Gurugram', 28.46, 77.03], ['Noida', 28.54, 77.39], ['Greater Noida', 28.47, 77.5], ['Ghaziabad', 28.67, 77.42], ['Faridabad', 28.41, 77.31],
  ['Sonipat', 28.99, 77.02], ['Rohtak', 28.9, 76.61], ['Panipat', 29.39, 76.97], ['Meerut', 28.98, 77.71], ['Mumbai', 19.08, 72.88], ['Navi Mumbai', 19.03, 73.03],
  ['Thane', 19.22, 72.98], ['Pune', 18.52, 73.86], ['Nagpur', 21.15, 79.09], ['Nashik', 20.0, 73.79], ['Bengaluru', 12.97, 77.59], ['Mysuru', 12.3, 76.64],
  ['Hyderabad', 17.39, 78.49], ['Chennai', 13.08, 80.27], ['Coimbatore', 11.02, 76.96], ['Madurai', 9.93, 78.12], ['Kolkata', 22.57, 88.36], ['Ahmedabad', 23.02, 72.57],
  ['Surat', 21.17, 72.83], ['Vadodara', 22.31, 73.18], ['Rajkot', 22.3, 70.8], ['Jaipur', 26.91, 75.79], ['Jodhpur', 26.24, 73.02], ['Udaipur', 24.59, 73.71],
  ['Kota', 25.21, 75.86], ['Alwar', 27.55, 76.63], ['Lucknow', 26.85, 80.95], ['Kanpur', 26.45, 80.33], ['Agra', 27.18, 78.01], ['Varanasi', 25.32, 82.97],
  ['Prayagraj', 25.44, 81.85], ['Gorakhpur', 26.76, 83.37], ['Bareilly', 28.37, 79.43], ['Dehradun', 30.32, 78.03], ['Haridwar', 29.95, 78.16], ['Chandigarh', 30.73, 76.78],
  ['Ludhiana', 30.9, 75.86], ['Amritsar', 31.63, 74.87], ['Jalandhar', 31.33, 75.58], ['Ambala', 30.38, 76.78], ['Hisar', 29.15, 75.72], ['Shimla', 31.1, 77.17],
  ['Jammu', 32.73, 74.86], ['Srinagar', 34.08, 74.8], ['Bhopal', 23.26, 77.41], ['Indore', 22.72, 75.86], ['Gwalior', 26.22, 78.18], ['Jabalpur', 23.18, 79.99],
  ['Raipur', 21.25, 81.63], ['Patna', 25.59, 85.14], ['Ranchi', 23.34, 85.31], ['Jamshedpur', 22.8, 86.2], ['Dhanbad', 23.8, 86.43], ['Bhubaneswar', 20.3, 85.82],
  ['Guwahati', 26.14, 91.74], ['Siliguri', 26.73, 88.4], ['Visakhapatnam', 17.69, 83.22], ['Vijayawada', 16.51, 80.65], ['Kochi', 9.93, 76.27],
  ['Thiruvananthapuram', 8.52, 76.94], ['Kozhikode', 11.26, 75.78], ['Mangaluru', 12.91, 74.86], ['Panaji', 15.49, 73.83], ['Aurangabad', 19.88, 75.34],
];
const km = (a: number, b: number, c: number, d: number) => {
  const r = Math.PI / 180;
  const h = Math.sin(((c - a) * r) / 2) ** 2 + Math.cos(a * r) * Math.cos(c * r) * Math.sin(((d - b) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
/** "Noida", "18 km from Jaipur", or the coordinates when no listed city is near. */
export const describePoint = (lat: number, lng: number): string => {
  let best: { name: string; d: number } | null = null;
  for (const [name, a, b] of CITIES) {
    const d = km(lat, lng, a, b);
    if (!best || d < best.d) best = { name, d };
  }
  if (best && best.d <= 9) return best.name;
  if (best && best.d <= 120) return `${Math.round(best.d)} km from ${best.name}`;
  return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
};

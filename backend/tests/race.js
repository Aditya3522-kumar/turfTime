const BASE = "http://localhost:3000";
const COUNT = Number(process.argv[2] || 50);
const stamp = Date.now();
const PASSWORD = "Pass12345";

async function api(method, path, { cookie, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: res.status, data, res };
}

function accessCookie(res) {
  const raw = res.headers.getSetCookie
    ? res.headers.getSetCookie()
    : [res.headers.get("set-cookie") || ""];
  const match = raw.join(";").match(/access_token=([^;]+)/);
  return match ? `access_token=${match[1]}` : null;
}

async function register(name, role) {
  const r = await api("POST", "/auth/register", {
    body: { name, email: `${role}${stamp}@example.com`, password: PASSWORD, role },
  });
  if (r.status !== 201) {
    console.error("Register failed:", r.status, r.data);
    process.exit(1);
  }
  return accessCookie(r.res);
}

const ownerCookie = await register("Race Owner", "owner");
const playerCookie = await register("Race Player", "player");

const turf = await api("POST", "/turfs", {
  cookie: ownerCookie,
  body: { name: `Race Turf ${stamp}`, location: "Test Road", price_per_hour: 500 },
});
const turfId = turf.data.id;

// Every booking is 60 minutes long and starts between 18:00 and 18:29 (IST),
// so ALL of them overlap with each other.
const results = await Promise.all(
  Array.from({ length: COUNT }, (_, i) => {
    const start = new Date(Date.UTC(2027, 0, 10, 12, 30 + (i % 30)));
    const end = new Date(start.getTime() + 60 * 60 * 1000);
    return api("POST", "/bookings", {
      cookie: playerCookie,
      body: {
        turf_id: turfId,
        start_time: start.toISOString(),
        end_time: end.toISOString(),
      },
    });
  })
);

const count = {};
for (const r of results) count[r.status] = (count[r.status] || 0) + 1;

const stored = await api("GET", `/bookings?turf_id=${turfId}`, { cookie: ownerCookie });
const rows = stored.data;

let pairs = 0;
for (let i = 0; i < rows.length; i++) {
  for (let j = i + 1; j < rows.length; j++) {
    const a = rows[i];
    const b = rows[j];
    if (new Date(a.start_time) < new Date(b.end_time) &&
        new Date(b.start_time) < new Date(a.end_time)) {
      pairs++;
    }
  }
}

console.log(`Fired ${COUNT} parallel requests for overlapping times on turf ${turfId}`);
console.log(`  accepted (201): ${count[201] || 0}`);
console.log(`  rejected as conflict (409): ${count[409] || 0}`);
console.log(`  other statuses:`, Object.fromEntries(Object.entries(count).filter(([s]) => s !== "201" && s !== "409")));
console.log(`Bookings stored for this turf: ${rows.length}`);
console.log(`Overlapping pairs stored in the database: ${pairs}`);
console.log(
  rows.length === 1 && pairs === 0
    ? "VERDICT: OK, exactly one booking got in"
    : "VERDICT: DOUBLE BOOKING (bad)"
);
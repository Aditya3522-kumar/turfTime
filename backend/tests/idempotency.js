const BASE = "http://localhost:3000";
const stamp = Date.now();
const PASSWORD = "Pass12345";
const MODE = process.argv[2] || "full";
let failures = 0;

async function api(method, path, { cookie, body, key } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
      ...(key ? { "Idempotency-Key": key } : {}),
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

async function register(name, role, tag) {
  const r = await api("POST", "/auth/register", {
    body: { name, email: `${tag}${stamp}@example.com`, password: PASSWORD, role },
  });
  if (r.status !== 201) {
    console.error("Register failed:", r.status, r.data);
    process.exit(1);
  }
  return accessCookie(r.res);
}

function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`PASS  ${name}`);
  } else {
    console.log(`FAIL  ${name} (expected ${expected}, got ${actual})`);
    failures++;
  }
}

// day = which day, startMinute = minutes after 18:00 IST, always 60 minutes long
function slot(day, startMinute = 0) {
  const start = new Date(Date.UTC(2027, 0, 20 + day, 12, 30 + startMinute));
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { start_time: start.toISOString(), end_time: end.toISOString() };
}

const owner = await register("Idem Owner", "owner", "idemowner");
const a = await register("Idem A", "player", "idema");
const b = await register("Idem B", "player", "idemb");

const turf = await api("POST", "/turfs", {
  cookie: owner,
  body: { name: `Idem Turf ${stamp}`, location: "Test Road", price_per_hour: 500 },
});
const turfId = turf.data.id;

const book = (cookie, s, key) =>
  api("POST", "/bookings", { cookie, key, body: { turf_id: turfId, ...s } });

if (MODE === "problem") {
  const first = await book(a, slot(0));
  const retry = await book(a, slot(0));
  console.log("First request :", first.status, JSON.stringify(first.data).slice(0, 80));
  console.log("Retry (same)  :", retry.status, JSON.stringify(retry.data));
  console.log("\nThe booking exists, but the retry says error. The user thinks it failed.");
  process.exit(0);
}

// 1. The basic retry
const k1 = `first-${stamp}`;
const first = await book(a, slot(0), k1);
check("first request with a key creates the booking", first.status, 201);

const retry = await book(a, slot(0), k1);
check("retry with the same key succeeds", retry.status, 201);
check("retry returns the SAME booking", retry.data?.id === first.data?.id, true);
check("retry is marked as a replay", retry.res.headers.get("idempotent-replay"), "true");

const different = await book(a, slot(0, 5), k1);
check("same key with a different request gives 422", different.status, 422);

const noKey = await book(a, slot(0));
check("without a key the same retry gives 409", noKey.status, 409);

// 2. Keys are private to each user
const other = await book(b, slot(1), k1);
check("another user using the same key is a separate request", other.status, 201);
check("...and gets their own booking", other.data?.id !== first.data?.id, true);

// 3. Ten identical requests at the same instant
const k2 = `parallel-${stamp}`;
const results = await Promise.all(Array.from({ length: 10 }, () => book(a, slot(2), k2)));
check(
  "10 parallel requests, one key: only 201 or 409",
  results.every((r) => r.status === 201 || r.status === 409),
  true
);
const ids = new Set(results.filter((r) => r.status === 201).map((r) => r.data.id));
check("10 parallel requests, one key: exactly one booking", ids.size, 1);

const list = await api("GET", `/bookings?turf_id=${turfId}`, { cookie: owner });
const wanted = new Date(slot(2).start_time).getTime();
const stored = list.data.filter((x) => new Date(x.start_time).getTime() === wanted);
check("the database holds exactly one booking for that slot", stored.length, 1);

// 4. A failed request must not lock the key
const k3 = `failed-${stamp}`;
const bad = await api("POST", "/bookings", {
  cookie: a,
  key: k3,
  body: { turf_id: turfId, start_time: "nonsense", end_time: "nonsense" },
});
check("an invalid request returns 400", bad.status, 400);
const good = await book(a, slot(3), k3);
check("after a failed request the same key works again", good.status, 201);

// 5. Confirming a hold
const h = await api("POST", "/holds", { cookie: a, body: { turf_id: turfId, ...slot(4) } });
const holdId = h.data?.hold_id;
const k4 = `confirm-${stamp}`;
const c1 = await api("POST", `/holds/${holdId}/confirm`, { cookie: a, key: k4 });
const c2 = await api("POST", `/holds/${holdId}/confirm`, { cookie: a, key: k4 });
check("confirm with a key creates the booking", c1.status, 201);
check(
  "confirm retry with the same key returns the same booking",
  c2.status === 201 && c2.data?.id === c1.data?.id,
  true
);
const c3 = await api("POST", `/holds/${holdId}/confirm`, { cookie: a });
check("confirm retry without a key gives 410", c3.status, 410);

// 6. Bad key format
const short = await book(a, slot(5), "abc");
check("a too-short key gives 400", short.status, 400);

console.log(failures === 0 ? "\nAll checks passed" : `\n${failures} check(s) failed`);
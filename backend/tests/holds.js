const BASE = "http://localhost:3000";
const stamp = Date.now();
const PASSWORD = "Pass12345";
const MODE = process.argv[2] || "full";
let failures = 0;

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
  const start = new Date(Date.UTC(2027, 0, 10 + day, 12, 30 + startMinute));
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { start_time: start.toISOString(), end_time: end.toISOString() };
}

const owner = await register("Hold Owner", "owner", "hownerx");
const a = await register("Player A", "player", "playera");
const b = await register("Player B", "player", "playerb");

const turf = await api("POST", "/turfs", {
  cookie: owner,
  body: { name: `Hold Turf ${stamp}`, location: "Test Road", price_per_hour: 500 },
});
const turfId = turf.data.id;

const hold = (cookie, s) =>
  api("POST", "/holds", { cookie, body: { turf_id: turfId, ...s } });

if (MODE === "expiry") {
  const wait = Number(process.argv[3] || 6);
  check("A holds the slot", (await hold(a, slot(1))).status, 201);
  check("B is blocked while the hold is alive", (await hold(b, slot(1))).status, 409);
  console.log(`Waiting ${wait} seconds for the hold to expire by itself...`);
  await new Promise((resolve) => setTimeout(resolve, wait * 1000));
  check("after expiry B can hold the same slot", (await hold(b, slot(1))).status, 201);
} else {
  // 30 parallel hold requests, all overlapping each other
  const results = await Promise.all(
    Array.from({ length: 30 }, (_, i) => hold(a, slot(0, i % 30)))
  );
  const won = results.filter((r) => r.status === 201);
  const lost = results.filter((r) => r.status === 409);
  check("30 parallel holds: exactly one wins", won.length, 1);
  check("30 parallel holds: the other 29 get 409", lost.length, 29);
  const holdId = won[0]?.data?.hold_id;

  check("B cannot hold an overlapping slot", (await hold(b, slot(0, 10))).status, 409);

  const direct = await api("POST", "/bookings", {
    cookie: b,
    body: { turf_id: turfId, ...slot(0, 10) },
  });
  check("B cannot book directly into a held slot", direct.status, 409);

  check("B can hold a different day", (await hold(b, slot(1))).status, 201);

  const confirm = await api("POST", `/holds/${holdId}/confirm`, { cookie: a });
  check("A confirms the hold and gets a booking", confirm.status, 201);

  const again = await api("POST", `/holds/${holdId}/confirm`, { cookie: a });
  check("confirming twice fails (hold is gone)", again.status, 410);

  check("slot is booked now, B still cannot hold it", (await hold(b, slot(0))).status, 409);

  const second = await hold(a, slot(2));
  check("A can hold another day", second.status, 201);

  const steal = await api("POST", `/holds/${second.data?.hold_id}/confirm`, { cookie: b });
  check("B cannot confirm A's hold", steal.status, 403);

  const release = await api("DELETE", `/holds/${second.data?.hold_id}`, { cookie: a });
  check("A releases the hold", release.status, 204);

  check("after release B can hold that slot", (await hold(b, slot(2))).status, 201);
}

console.log(failures === 0 ? "\nAll checks passed" : `\n${failures} check(s) failed`);
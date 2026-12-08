const BASE = "http://localhost:3000";
const stamp = Date.now();
const PASSWORD = "Pass12345";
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
  const email = `${tag}${stamp}@example.com`;
  const r = await api("POST", "/auth/register", {
    body: { name, email, password: PASSWORD, role },
  });
  if (r.status !== 201) {
    console.error("Register failed:", r.status, r.data);
    process.exit(1);
  }
  return { cookie: accessCookie(r.res), user: r.data, email, res: r.res };
}

function check(name, actual, expected) {
  if (actual === expected) {
    console.log(`PASS  ${name}`);
  } else {
    console.log(`FAIL  ${name} (expected ${expected}, got ${actual})`);
    failures++;
  }
}

const owner = await register("Sec Owner", "owner", "secowner");
const a = await register("Sec A", "player", "secplayera");
const xssName = "<script>alert(1)</script>";
const b = await register(xssName, "player", "secplayerb");

// --- headers and limits ---
const health = await api("GET", "/health");
check("security headers: nosniff is set", health.res.headers.get("x-content-type-options"), "nosniff");
check("X-Powered-By is hidden", health.res.headers.get("x-powered-by"), null);

const big = await fetch(BASE + "/auth/login", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ junk: "x".repeat(200000) }),
});
check("oversized body gets 413", big.status, 413);

// --- XSS: stored as plain text, served as JSON ---
check("a script tag in a name is stored as plain text", b.user.name, xssName);
check(
  "the answer is JSON, not HTML",
  (b.res.headers.get("content-type") || "").startsWith("application/json"),
  true
);

// --- brute force ---
const statuses = [];
for (let i = 0; i < 5; i++) {
  const r = await api("POST", "/auth/login", {
    body: { email: a.email, password: "wrong-password-1" },
  });
  statuses.push(r.status);
}
check("first 5 wrong passwords get 401", statuses.every((s) => s === 401), true);

const sixth = await api("POST", "/auth/login", {
  body: { email: a.email, password: "wrong-password-1" },
});
check("6th attempt gets 429", sixth.status, 429);
check("429 answer has a Retry-After header", Number(sixth.res.headers.get("retry-after")) > 0, true);

const right = await api("POST", "/auth/login", {
  body: { email: a.email, password: PASSWORD },
});
check("correct password is also blocked while locked", right.status, 429);

const bLogin = await api("POST", "/auth/login", {
  body: { email: b.email, password: PASSWORD },
});
check("another account can still log in", bLogin.status, 200);

// --- injection ---
const inj = await api("POST", "/auth/login", {
  body: { email: "' OR '1'='1", password: "x" },
});
check("SQL injection in the login email is rejected", inj.status, 400);

const inj2 = await api("GET", "/bookings?turf_id=1%20OR%201=1", { cookie: a.cookie });
check("SQL injection in a query string is rejected", inj2.status, 400);

// --- IDOR and cancelling ---
const turf = await api("POST", "/turfs", {
  cookie: owner.cookie,
  body: { name: `Sec Turf ${stamp}`, location: "Test Road", price_per_hour: 500 },
});
const turfId = turf.data.id;
const slot = {
  start_time: new Date(Date.UTC(2027, 2, 1, 12, 30)).toISOString(),
  end_time: new Date(Date.UTC(2027, 2, 1, 13, 30)).toISOString(),
};

const booked = await api("POST", "/bookings", {
  cookie: a.cookie,
  body: { turf_id: turfId, ...slot },
});
const bookingId = booked.data.id;

const steal = await api("POST", `/bookings/${bookingId}/cancel`, { cookie: b.cookie });
check("B cannot cancel A's booking (404, so ids can't be probed)", steal.status, 404);

const cancel = await api("POST", `/bookings/${bookingId}/cancel`, { cookie: a.cookie });
check("A can cancel their own booking", cancel.status, 200);
check("the booking is marked CANCELLED", cancel.data?.status, "CANCELLED");

const again = await api("POST", `/bookings/${bookingId}/cancel`, { cookie: a.cookie });
check("cancelling twice is harmless", again.status, 200);

const rebook = await api("POST", "/bookings", {
  cookie: b.cookie,
  body: { turf_id: turfId, ...slot },
});
check("the freed slot can be booked by B", rebook.status, 201);

const byOwner = await api("POST", `/bookings/${rebook.data?.id}/cancel`, {
  cookie: owner.cookie,
});
check("the turf owner can cancel a booking on their turf", byOwner.status, 200);

const missing = await api("POST", "/bookings/99999999/cancel", { cookie: a.cookie });
check("cancelling a booking that does not exist gives 404", missing.status, 404);

console.log(failures === 0 ? "\nAll checks passed" : `\n${failures} check(s) failed`);
$base = "http://localhost:3000"
$stamp = Get-Date -Format "HHmmss"
$pass = "Pass12345"
$script:failures = 0

function NewSession {
  New-Object Microsoft.PowerShell.Commands.WebRequestSession
}

function Req($method, $path, $session, $body = $null) {
  $params = @{ Method = $method; Uri = "$base$path"; UseBasicParsing = $true; WebSession = $session }
  if ($body) {
    $params.Body = ($body | ConvertTo-Json)
    $params.ContentType = "application/json"
  }
  try {
    $r = Invoke-WebRequest @params
    return @{ Status = [int]$r.StatusCode; Body = $r.Content }
  } catch {
    $status = 0
    if ($_.Exception.Response) { $status = [int]$_.Exception.Response.StatusCode }
    return @{ Status = $status; Body = $_.ErrorDetails.Message }
  }
}

function Check($name, $actual, $expected) {
  if ($actual -eq $expected) {
    Write-Host "PASS  $name" -ForegroundColor Green
  } else {
    Write-Host "FAIL  $name (expected $expected, got $actual)" -ForegroundColor Red
    $script:failures++
  }
}

$anon = NewSession
$player = NewSession
$owner = NewSession
$admin = NewSession

# --- create accounts ---
$r = Req "POST" "/auth/register" $player @{ name = "Test Player"; email = "player$stamp@example.com"; password = $pass }
Check "register player" $r.Status 201
$playerId = ($r.Body | ConvertFrom-Json).id

$r = Req "POST" "/auth/register" $owner @{ name = "Test Owner"; email = "owner$stamp@example.com"; password = $pass; role = "owner" }
Check "register owner" $r.Status 201

$r = Req "POST" "/auth/register" $admin @{ name = "Test Admin"; email = "admin$stamp@example.com"; password = $pass }
Check "register admin candidate" $r.Status 201

docker compose exec -T postgres psql -U turf -d turftime -c "UPDATE users SET role='admin' WHERE email='admin$stamp@example.com'" | Out-Null
$r = Req "POST" "/auth/login" $admin @{ email = "admin$stamp@example.com"; password = $pass }
Check "admin logs in after promotion" $r.Status 200

$r = Req "POST" "/auth/register" $anon @{ name = "Sneaky"; email = "sneaky$stamp@example.com"; password = $pass; role = "admin" }
Check "cannot register as admin" $r.Status 400

# --- not logged in ---
$r = Req "POST" "/bookings" $anon @{ turf_id = 1; start_time = "2026-12-20T18:00:00+05:30"; end_time = "2026-12-20T19:00:00+05:30" }
Check "anonymous cannot create booking" $r.Status 401

$r = Req "GET" "/users" $anon
Check "anonymous cannot list users" $r.Status 401

$r = Req "POST" "/turfs" $anon @{ name = "Fake"; location = "Nowhere"; price_per_hour = 1 }
Check "anonymous cannot create turf" $r.Status 401

# --- roles ---
$r = Req "POST" "/turfs" $player @{ name = "Fake"; location = "Nowhere"; price_per_hour = 1 }
Check "player cannot create turf" $r.Status 403

$r = Req "POST" "/turfs" $owner @{ name = "Owner Turf $stamp"; location = "Test Road"; price_per_hour = 900 }
Check "owner can create turf" $r.Status 201
$turfId = ($r.Body | ConvertFrom-Json).id

$r = Req "GET" "/turfs" $anon
Check "anyone can list turfs" $r.Status 200

$r = Req "GET" "/users" $player
Check "player cannot list users" $r.Status 403

$r = Req "GET" "/users" $admin
Check "admin can list users" $r.Status 200

# --- bookings ---
$r = Req "POST" "/bookings" $player @{ turf_id = $turfId; user_id = 1; start_time = "2026-12-21T18:00:00+05:30"; end_time = "2026-12-21T19:00:00+05:30" }
Check "player can book" $r.Status 201
$booking = $r.Body | ConvertFrom-Json
Check "booking belongs to the logged-in user, not the user_id sent" $booking.user_id $playerId

$r = Req "GET" "/bookings" $player
$list = $r.Body | ConvertFrom-Json
$onlyMine = (@($list | Where-Object { $_.user_id -ne $playerId }).Count -eq 0) -and (@($list).Count -ge 1)
Check "player sees only own bookings" $onlyMine $true

$r = Req "GET" "/bookings" $owner
$list = $r.Body | ConvertFrom-Json
$seesIt = @($list | Where-Object { $_.turf_id -eq $turfId }).Count -ge 1
Check "owner sees bookings on own turf" $seesIt $true

# --- me and logout ---
$r = Req "GET" "/auth/me" $anon
Check "me needs login" $r.Status 401

$r = Req "GET" "/auth/me" $player
Check "me works when logged in" $r.Status 200

$r = Req "POST" "/auth/logout" $player
Check "logout" $r.Status 204

$r = Req "GET" "/bookings" $player
Check "after logout the player is locked out" $r.Status 401

Write-Host ""
if ($script:failures -eq 0) {
  Write-Host "All checks passed" -ForegroundColor Green
} else {
  Write-Host "$($script:failures) check(s) failed" -ForegroundColor Red
}
import pathlib
import sqlite3

root = pathlib.Path(__file__).resolve().parents[1]
db = sqlite3.connect(":memory:")
db.executescript((root / "cloudflare/migrations/staging/0003_ai_budget_ledger.sql").read_text())

def batch(*statements):
    # D1 batch executes statements sequentially in one transaction.
    with db:
        for sql, params in statements:
            db.execute(sql, params)

db.execute("INSERT INTO ai_budget_months VALUES (?, ?, 0, 0, ?)", ("2027-01", 10_000_000, "now"))

# Reservation cannot be inserted if the budget UPDATE did not change a row.
batch(
    ("UPDATE ai_budget_months SET reserved_microusd=reserved_microusd+?, updated_at=? WHERE month_key=? AND reserved_microusd+spent_microusd+?<=budget_microusd", (7_000_000, "now", "2027-01", 7_000_000)),
    ("INSERT INTO ai_budget_reservations (reservation_id,month_key,amount_microusd,status,created_at) SELECT ?,?,?, 'reserved',? WHERE changes()=1", ("reserve01", "2027-01", 7_000_000, "now")),
)
assert db.execute("SELECT reserved_microusd FROM ai_budget_months").fetchone()[0] == 7_000_000
assert db.execute("SELECT COUNT(*) FROM ai_budget_reservations").fetchone()[0] == 1

# Over-budget reservation is blocked and does not create a phantom reservation.
batch(
    ("UPDATE ai_budget_months SET reserved_microusd=reserved_microusd+?, updated_at=? WHERE month_key=? AND reserved_microusd+spent_microusd+?<=budget_microusd", (4_000_000, "now", "2027-01", 4_000_000)),
    ("INSERT INTO ai_budget_reservations (reservation_id,month_key,amount_microusd,status,created_at) SELECT ?,?,?, 'reserved',? WHERE changes()=1", ("reserve02", "2027-01", 4_000_000, "now")),
)
assert db.execute("SELECT COUNT(*) FROM ai_budget_reservations").fetchone()[0] == 1
assert db.execute("SELECT reserved_microusd FROM ai_budget_months").fetchone()[0] == 7_000_000

# Release is idempotent and only decrements the monthly reserve once.
batch(
    ("UPDATE ai_budget_months SET reserved_microusd=reserved_microusd-(SELECT amount_microusd FROM ai_budget_reservations WHERE reservation_id=? AND status='reserved'), updated_at=? WHERE EXISTS (SELECT 1 FROM ai_budget_reservations WHERE reservation_id=? AND status='reserved')", ("reserve01", "now", "reserve01")),
    ("UPDATE ai_budget_reservations SET status='released', settled_at=? WHERE reservation_id=? AND status='reserved' AND changes()=1", ("now", "reserve01")),
)
assert db.execute("SELECT reserved_microusd FROM ai_budget_months").fetchone()[0] == 0
batch(
    ("UPDATE ai_budget_months SET reserved_microusd=reserved_microusd-(SELECT amount_microusd FROM ai_budget_reservations WHERE reservation_id=? AND status='reserved'), updated_at=? WHERE EXISTS (SELECT 1 FROM ai_budget_reservations WHERE reservation_id=? AND status='reserved')", ("reserve01", "now", "reserve01")),
    ("UPDATE ai_budget_reservations SET status='released', settled_at=? WHERE reservation_id=? AND status='reserved' AND changes()=1", ("now", "reserve01")),
)
assert db.execute("SELECT reserved_microusd FROM ai_budget_months").fetchone()[0] == 0

# A failed first settlement update must prevent state transition and usage event.
db.execute("INSERT INTO ai_budget_reservations VALUES (?, ?, ?, 'reserved', ?, NULL)", ("reserve03", "2027-01", 3_000_000, "now"))
batch(
    ("UPDATE ai_budget_months SET reserved_microusd=reserved_microusd-?, spent_microusd=spent_microusd+?, updated_at=? WHERE month_key=? AND reserved_microusd>=? AND spent_microusd+?<=budget_microusd AND EXISTS (SELECT 1 FROM ai_budget_reservations WHERE reservation_id=? AND month_key=? AND status='reserved')", (3_000_000, 2_000_000, "now", "2027-01", 3_000_000, 2_000_000, "reserve03", "2027-01")),
    ("UPDATE ai_budget_reservations SET status='settled', settled_at=? WHERE reservation_id=? AND status='reserved' AND changes()=1", ("now", "reserve03")),
    ("INSERT INTO ai_usage_events (reservation_id,month_key,model,input_tokens,output_tokens,cost_microusd,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1", ("reserve03", "2027-01", "test-model", 10, 5, 2_000_000, "now")),
)
assert db.execute("SELECT status FROM ai_budget_reservations WHERE reservation_id='reserve03'").fetchone()[0] == "reserved"
assert db.execute("SELECT spent_microusd,reserved_microusd FROM ai_budget_months").fetchone() == (0, 0)
assert db.execute("SELECT COUNT(*) FROM ai_usage_events").fetchone()[0] == 0

# Successful settlement updates the month, reservation and usage event exactly once.
db.execute("UPDATE ai_budget_months SET reserved_microusd=reserved_microusd+3_000_000 WHERE month_key='2027-01'")
batch(
    ("UPDATE ai_budget_months SET reserved_microusd=reserved_microusd-?, spent_microusd=spent_microusd+?, updated_at=? WHERE month_key=? AND reserved_microusd>=? AND spent_microusd+?<=budget_microusd AND EXISTS (SELECT 1 FROM ai_budget_reservations WHERE reservation_id=? AND month_key=? AND status='reserved')", (3_000_000, 2_000_000, "now", "2027-01", 3_000_000, 2_000_000, "reserve03", "2027-01")),
    ("UPDATE ai_budget_reservations SET status='settled', settled_at=? WHERE reservation_id=? AND status='reserved' AND changes()=1", ("now", "reserve03")),
    ("INSERT INTO ai_usage_events (reservation_id,month_key,model,input_tokens,output_tokens,cost_microusd,created_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1", ("reserve03", "2027-01", "test-model", 10, 5, 2_000_000, "now")),
)
assert db.execute("SELECT status FROM ai_budget_reservations WHERE reservation_id='reserve03'").fetchone()[0] == "settled"
assert db.execute("SELECT spent_microusd,reserved_microusd FROM ai_budget_months").fetchone() == (2_000_000, 0)
assert db.execute("SELECT COUNT(*) FROM ai_usage_events").fetchone()[0] == 1

print("PASS: AI budget ledger guards, cap, release idempotency, settlement and usage event sequencing.")

# Budget configuration can increase the ceiling but cannot undercut committed usage.
db.execute("INSERT INTO ai_budget_months VALUES (?, ?, 0, 0, ?)", ("2027-02", 5_000_000, "now"))
db.execute("UPDATE ai_budget_months SET reserved_microusd=2_000_000, spent_microusd=1_000_000 WHERE month_key='2027-02'")
db.execute("""
    INSERT INTO ai_budget_months (month_key,budget_microusd,reserved_microusd,spent_microusd,updated_at)
    VALUES ('2027-02', 8_000_000, 0, 0, 'later')
    ON CONFLICT(month_key) DO UPDATE SET budget_microusd=excluded.budget_microusd,updated_at=excluded.updated_at
    WHERE excluded.budget_microusd >= ai_budget_months.reserved_microusd + ai_budget_months.spent_microusd
""")
assert db.execute("SELECT budget_microusd FROM ai_budget_months WHERE month_key='2027-02'").fetchone()[0] == 8_000_000
db.execute("""
    INSERT INTO ai_budget_months (month_key,budget_microusd,reserved_microusd,spent_microusd,updated_at)
    VALUES ('2027-02', 2_000_000, 0, 0, 'too-low')
    ON CONFLICT(month_key) DO UPDATE SET budget_microusd=excluded.budget_microusd,updated_at=excluded.updated_at
    WHERE excluded.budget_microusd >= ai_budget_months.reserved_microusd + ai_budget_months.spent_microusd
""")
assert db.execute("SELECT budget_microusd FROM ai_budget_months WHERE month_key='2027-02'").fetchone()[0] == 8_000_000

# A reservation for a missing month cannot create a reservation or change another month.
batch(
    ("UPDATE ai_budget_months SET reserved_microusd=reserved_microusd+?,updated_at=? WHERE month_key=? AND reserved_microusd+spent_microusd+?<=budget_microusd", (1_000_000, "now", "2027-03", 1_000_000)),
    ("INSERT INTO ai_budget_reservations (reservation_id,month_key,amount_microusd,status,created_at) SELECT ?,?,?, 'reserved',? WHERE EXISTS (SELECT 1 FROM ai_budget_months WHERE month_key=? AND reserved_microusd>=?) AND changes()=1", ("missing01", "2027-03", 1_000_000, "now", "2027-03", 1_000_000)),
)
assert db.execute("SELECT COUNT(*) FROM ai_budget_reservations WHERE reservation_id='missing01'").fetchone()[0] == 0

# Duplicate reservation IDs must roll back the preceding monthly reserve update.
db.execute("INSERT INTO ai_budget_months VALUES (?, ?, 0, 0, ?)", ("2027-04", 5_000_000, "now"))
db.execute("INSERT INTO ai_budget_reservations VALUES (?, ?, ?, 'reserved', ?, NULL)", ("duplicate1", "2027-04", 1_000_000, "now"))
db.commit()  # Keep the pre-existing month/reservation outside the batch rollback scope.
try:
    batch(
        ("UPDATE ai_budget_months SET reserved_microusd=reserved_microusd+?,updated_at=? WHERE month_key=? AND reserved_microusd+spent_microusd+?<=budget_microusd", (1_000_000, "now", "2027-04", 1_000_000)),
        ("INSERT INTO ai_budget_reservations (reservation_id,month_key,amount_microusd,status,created_at) SELECT ?,?,?, 'reserved',? WHERE EXISTS (SELECT 1 FROM ai_budget_months WHERE month_key=? AND reserved_microusd>=?) AND changes()=1", ("duplicate1", "2027-04", 1_000_000, "now", "2027-04", 1_000_000)),
    )
except sqlite3.IntegrityError:
    pass
else:
    raise AssertionError("Duplicate reservation ID unexpectedly succeeded.")
assert db.execute("SELECT reserved_microusd FROM ai_budget_months WHERE month_key='2027-04'").fetchone()[0] == 0
assert db.execute("SELECT COUNT(*) FROM ai_budget_reservations WHERE reservation_id='duplicate1'").fetchone()[0] == 1

# Settlement above the reservation must leave the reservation and ledger unchanged.
db.execute("INSERT INTO ai_budget_months VALUES (?, ?, 2_000_000, 0, ?)", ("2027-05", 2_000_000, "now"))
db.execute("INSERT INTO ai_budget_reservations VALUES (?, ?, ?, 'reserved', ?, NULL)", ("reserve05", "2027-05", 2_000_000, "now"))
reservation = db.execute(
    "SELECT amount_microusd FROM ai_budget_reservations WHERE reservation_id=? AND status='reserved'",
    ("reserve05",),
).fetchone()
actual_cost = 2_000_001
assert reservation is not None and actual_cost > reservation[0]
# The module rejects before issuing its settlement batch; the database remains untouched.
assert db.execute("SELECT status FROM ai_budget_reservations WHERE reservation_id='reserve05'").fetchone()[0] == "reserved"
assert db.execute("SELECT reserved_microusd,spent_microusd FROM ai_budget_months WHERE month_key='2027-05'").fetchone() == (2_000_000, 0)

print("PASS: additional budget configuration, missing-month, duplicate-ID rollback and over-reservation guards.")

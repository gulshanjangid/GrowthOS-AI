from datetime import UTC, datetime, timedelta

from .db import audit, notify
from .detectors import make_drafts, scan

COMPANIES = [
    ("Acme Corporation", "Enterprise", True),
    ("Brightline Studio", "Growth", False),
    ("Summit Retail", "Enterprise", True),
    ("Meridian Labs", "Growth", False),
    ("Horizon Supply", "Growth", True),
    ("Vertex Solutions", "Enterprise", True),
    ("Canvas Collective", "Startup", True),
    ("Juniper & Co.", "Startup", True),
    ("Orbit Commerce", "Growth", True),
    ("Atlas Systems", "Enterprise", True),
    ("Fieldwork Goods", "Startup", True),
    ("Evergreen Partners", "Growth", True),
]
FIRST_NAMES = ["Jordan", "Morgan", "Casey", "Taylor", "Avery", "Ellis", "Cameron", "Sage", "Charlie", "Riley"]
LAST_NAMES = ["Lee", "Patel", "Morgan", "Chen", "Reed", "Brooks", "Rivera", "Nolan", "Khan", "Foster", "Singh", "Parker", "Wells"]


def seed(connection, org_id, user_id):
    today = datetime.now(UTC).date()
    customers = []
    for index, (name, segment, consent) in enumerate(COMPANIES):
        customer = connection.execute("""
            INSERT INTO customers(org_id,external_id,name,email,segment,contact_opt_in)
            VALUES (%s,%s,%s,%s,%s,%s) RETURNING id
        """, (org_id, f"C-{index+1:03}", name, f"orders{index+1}@example.test", segment, consent)).fetchone()["id"]
        customers.append(customer)
        for order_index in range(3):
            days_ago = (51 + index * 4 if index in {1, 2, 3, 6, 9, 11} else 2 + index * 2) + order_index * 24
            connection.execute("""
                INSERT INTO orders(org_id,external_id,customer_id,amount_cents,ordered_on) VALUES (%s,%s,%s,%s,%s)
            """, (org_id, f"ORD-{index:02}{order_index}", customer,
                  112500 + 39075 * index + order_index * 81025, today-timedelta(days=days_ago)))
    for period, (income, spending) in enumerate([
        ([13_600, 21_240, 16_800, 24_400, 20_140, 26_100, 20_300],
         [8_100, 10_340, 9_800, 14_400, 11_140, 17_100, 15_540]),
        ([12_900, 16_930, 14_360, 20_320, 19_150, 23_700, 18_720],
         [8_900, 9_340, 10_800, 13_400, 11_900, 15_340, 14_640]),
        ([11_840, 15_930, 12_160, 18_300, 16_870, 19_780, 18_220],
         [8_100, 8_800, 9_700, 12_200, 10_900, 12_400, 13_800]),
    ]):
        for index, (received, spent) in enumerate(zip(income, spending)):
            day = today - timedelta(days=29 + period*30 - (index*30//7 + 1))
            connection.execute("""
                INSERT INTO invoices(org_id,external_id,customer_id,amount_cents,issued_on,due_on,paid_on)
                VALUES (%s,%s,%s,%s,%s,%s,%s)
            """, (org_id, f"INV-P{period}-{index+1:02}", customers[(index+period) % len(customers)],
                  received*100, day-timedelta(days=9), day+timedelta(days=21), day))
            connection.execute("""
                INSERT INTO expenses(org_id,external_id,vendor,category,amount_cents,spent_on)
                VALUES (%s,%s,%s,%s,%s,%s)
            """, (org_id, f"EXP-{period}-{index+1:02}", ["Cloud infrastructure", "Payroll", "Studio operations"][index%3],
                  ["Operations", "People", "Marketing"][index%3], spent*100, day))
    for index, (customer_index, amount, overdue) in enumerate([(0, 12400, 18),(4, 5800, 24),(7, 2800, 5),(10, 2840, 7)]):
        due = today-timedelta(days=overdue)
        connection.execute("""
            INSERT INTO invoices(org_id,external_id,customer_id,amount_cents,issued_on,due_on)
            VALUES (%s,%s,%s,%s,%s,%s)
        """, (org_id, f"INV-{1042+index}", customers[customer_index], amount*100, due-timedelta(days=30), due))

    for index in range(236):
        stage = ["New", "Qualified", "Proposal", "Won", "Lost"][index % 5]
        created = today-timedelta(days=index % 30 if index<128 else 30 + index%30)
        contacted = max(created, today-timedelta(days=index % 6))
        connection.execute("""
            INSERT INTO leads(org_id,external_id,name,email,company,source,stage,value_cents,last_contact_at,created_at)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        """, (org_id, f"L-{index:03}", f"{FIRST_NAMES[index%10]} {LAST_NAMES[(index//10)%13]}",
              f"lead{index+1}@example.test", COMPANIES[index % len(COMPANIES)][0],
              ["Referral", "Website", "Outbound", "Event"][index%4], stage,
              140000 + index%15 * 45000, contacted if index not in {12, 19, 25} else None, created))
    connection.execute("""
        INSERT INTO leads(org_id,external_id,name,company,source,stage,value_cents,created_at)
        VALUES (%s,'L-P1','Avery Patel','Vertex Solutions','Website','Qualified',850000,now()-interval '9 days')
    """, (org_id,))
    document = connection.execute("""
        INSERT INTO documents(org_id,title,digest) VALUES (%s,'Northstar client playbook',repeat('a',64)) RETURNING id
    """, (org_id,)).fetchone()["id"]
    connection.execute("""
        INSERT INTO document_chunks(org_id,document_id,ordinal,content) VALUES (%s,%s,1,%s)
    """, (org_id, document, "Demo playbook: Reach out to customers after 45 days without a purchase. "
          "Review the draft before outreach. Enterprise customers should receive a check-in from their account lead."))
    scan(connection, org_id)
    drafts = make_drafts(connection, org_id, limit=3)
    notify(connection, org_id, "Demo workspace is ready", "Explore the sample metrics and reactivation drafts.", "overview")
    if drafts["drafts_created"]:
        notify(connection, org_id, "Reactivation drafts ready", "Review the prepared messages in Approvals.", "approvals")
    audit(connection, org_id, user_id, "demo.seeded", org_id, {"dataset": "Northstar Digital"})

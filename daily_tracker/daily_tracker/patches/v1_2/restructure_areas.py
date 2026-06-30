"""
Restructure areas and buckets to the new 4-area model:
  Entertainment  → Movies, Series, Books
  Learning       → ERPNext, Frappe, Coding
  Income         → Tuition Website, Editing, Animation (new)
  Podcasts/Videos → Tech (new), Communication (moved), General (was GK)

Buckets removed (with their items): Python, Politics, Freelancing,
  Exercise, Reading, Reward-Movies, Reward-Series, Reward-Games
Areas removed: Personal, Reward
Items in retained buckets are untouched.
"""

import frappe


def _delete_bucket(bucket_name):
    if not frappe.db.exists("Bucket", bucket_name):
        return
    frappe.db.sql("DELETE FROM `tabPick History` WHERE bucket = %s", bucket_name)
    frappe.db.sql("DELETE FROM `tabItem` WHERE bucket = %s", bucket_name)
    frappe.delete_doc("Bucket", bucket_name, ignore_permissions=True, force=True)


def execute():
    # ── 1. Create new area: Podcasts/Videos ─────────────────────────────────
    if not frappe.db.exists("Area", "Podcasts/Videos"):
        doc = frappe.new_doc("Area")
        doc.area_name = "Podcasts/Videos"
        doc.icon = "🎙"
        doc.color = "#e84393"
        doc.active = 1
        doc.display_order = 4
        doc.insert(ignore_permissions=True)

    # ── 2. Update retained buckets ───────────────────────────────────────────
    updates = {
        "bucket-coding": {
            "bucket_name": "Coding",
        },
        "bucket-video-editing": {
            "bucket_name": "Editing",
            "display_order": 2,
        },
        "bucket-communication": {
            "area": "Podcasts/Videos",
            "display_order": 2,
        },
        "bucket-gk": {
            "bucket_name": "General",
            "area": "Podcasts/Videos",
            "icon": "🌐",
            "color": "#fd79a8",
            "display_order": 3,
        },
    }
    for bname, fields in updates.items():
        if frappe.db.exists("Bucket", bname):
            frappe.db.set_value("Bucket", bname, fields)

    # ── 3. Create new buckets ────────────────────────────────────────────────
    new_buckets = [
        {
            "name": "bucket-animation",
            "bucket_name": "Animation",
            "area": "Income",
            "icon": "✨",
            "color": "#a29bfe",
            "mode": "Daily",
            "active": 1,
            "display_order": 3,
        },
        {
            "name": "bucket-tech",
            "bucket_name": "Tech",
            "area": "Podcasts/Videos",
            "icon": "💡",
            "color": "#0984e3",
            "mode": "Daily",
            "active": 1,
            "display_order": 1,
        },
    ]
    for b in new_buckets:
        if not frappe.db.exists("Bucket", b["name"]):
            doc = frappe.new_doc("Bucket")
            doc.name = b["name"]  # override hash autoname with stable fixture name
            for k, v in b.items():
                if k != "name":
                    setattr(doc, k, v)
            doc.insert(ignore_permissions=True)

    # ── 4. Delete removed buckets (items + pick history deleted first) ───────
    for bname in [
        "bucket-python",
        "bucket-politics",
        "bucket-freelancing",
        "bucket-exercise",
        "bucket-reading",
        "bucket-reward-movies",
        "bucket-reward-series",
        "bucket-reward-games",
    ]:
        _delete_bucket(bname)

    # ── 5. Delete removed areas ──────────────────────────────────────────────
    for area_name in ["Personal", "Reward"]:
        if frappe.db.exists("Area", area_name):
            frappe.delete_doc("Area", area_name, ignore_permissions=True, force=True)

    frappe.db.commit()

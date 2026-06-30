"""
Remove pre-area buckets (seeded before Area DocType existed).
Runs before fixture sync so new area-linked buckets are created cleanly.
"""

import frappe


def execute():
	# Buckets without an area assigned are from the v1.0 seed — safe to drop
	# since there are no items linked to them yet (items were also just seeded).
	old_names = frappe.db.sql_list(
		"SELECT name FROM `tabBucket` WHERE (area IS NULL OR area = '')"
	)
	for name in old_names:
		# Clear any items that might reference this bucket first
		frappe.db.set_value("Item", {"bucket": name}, "bucket", None)
		frappe.delete_doc("Bucket", name, ignore_permissions=True, force=True)

	if old_names:
		frappe.db.commit()

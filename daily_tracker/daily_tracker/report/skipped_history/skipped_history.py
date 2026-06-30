import frappe
from frappe.utils import today


def execute(filters=None):
	filters = filters or {}
	from_date = filters.get("from_date") or today()
	to_date = filters.get("to_date") or today()

	conditions = {"status": "Skipped", "date": ["between", [from_date, to_date]]}
	if filters.get("bucket"):
		conditions["bucket"] = filters["bucket"]

	data = frappe.get_all(
		"Pick History",
		filters=conditions,
		fields=["date", "bucket", "item", "name"],
		order_by="date desc",
	)

	for row in data:
		row["item_title"] = frappe.db.get_value("Item", row["item"], "title") or row["item"]

	columns = [
		{"label": "Date", "fieldname": "date", "fieldtype": "Date", "width": 110},
		{"label": "Bucket", "fieldname": "bucket", "fieldtype": "Link", "options": "Bucket", "width": 150},
		{"label": "Item", "fieldname": "item_title", "fieldtype": "Data", "width": 220},
		{"label": "Pick ID", "fieldname": "name", "fieldtype": "Data", "width": 120},
	]

	return columns, data

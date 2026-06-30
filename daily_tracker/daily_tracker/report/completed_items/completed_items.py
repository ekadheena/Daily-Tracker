import frappe


def execute(filters=None):
	filters = filters or {}
	conditions = {"status": "Completed"}
	if filters.get("bucket"):
		conditions["bucket"] = filters["bucket"]

	items = frappe.get_all(
		"Item",
		filters=conditions,
		fields=["name", "title", "bucket", "difficulty", "duration", "tags"],
		order_by="bucket asc, title asc",
	)

	for item in items:
		pick = frappe.get_all(
			"Pick History",
			filters={"item": item["name"], "status": "Completed"},
			fields=["date"],
			order_by="date desc",
			limit=1,
		)
		item["completed_on"] = pick[0]["date"] if pick else ""

	columns = [
		{"label": "Title", "fieldname": "title", "fieldtype": "Data", "width": 220},
		{"label": "Bucket", "fieldname": "bucket", "fieldtype": "Link", "options": "Bucket", "width": 150},
		{"label": "Completed On", "fieldname": "completed_on", "fieldtype": "Date", "width": 120},
		{"label": "Difficulty", "fieldname": "difficulty", "fieldtype": "Data", "width": 100},
		{"label": "Duration", "fieldname": "duration", "fieldtype": "Data", "width": 100},
		{"label": "Tags", "fieldname": "tags", "fieldtype": "Data", "width": 160},
	]

	return columns, items

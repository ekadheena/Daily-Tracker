import frappe


def execute(filters=None):
	filters = filters or {}
	conditions = {"status": "Available"}
	if filters.get("bucket"):
		conditions["bucket"] = filters["bucket"]

	data = frappe.get_all(
		"Item",
		filters=conditions,
		fields=["title", "bucket", "priority", "difficulty", "duration", "weight", "tags", "favorite"],
		order_by="bucket asc, title asc",
	)

	columns = [
		{"label": "Title", "fieldname": "title", "fieldtype": "Data", "width": 220},
		{"label": "Bucket", "fieldname": "bucket", "fieldtype": "Link", "options": "Bucket", "width": 150},
		{"label": "Priority", "fieldname": "priority", "fieldtype": "Data", "width": 90},
		{"label": "Difficulty", "fieldname": "difficulty", "fieldtype": "Data", "width": 100},
		{"label": "Duration", "fieldname": "duration", "fieldtype": "Data", "width": 100},
		{"label": "Weight", "fieldname": "weight", "fieldtype": "Int", "width": 70},
		{"label": "Tags", "fieldname": "tags", "fieldtype": "Data", "width": 160},
		{"label": "Favorite", "fieldname": "favorite", "fieldtype": "Check", "width": 70},
	]

	return columns, data

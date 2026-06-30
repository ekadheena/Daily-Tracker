import frappe


def execute(filters=None):
	filters = filters or {}
	limit = int(filters.get("limit") or 20)
	bucket_cond = "AND ph.bucket = %(bucket)s" if filters.get("bucket") else ""

	data = frappe.db.sql(
		f"""
		SELECT
			i.title AS item_title,
			ph.bucket,
			COUNT(*) AS total_picks,
			SUM(CASE WHEN ph.status = 'Completed' THEN 1 ELSE 0 END) AS completed,
			SUM(CASE WHEN ph.status = 'Skipped' THEN 1 ELSE 0 END) AS skipped,
			MAX(ph.date) AS last_picked
		FROM `tabPick History` ph
		LEFT JOIN `tabItem` i ON i.name = ph.item
		WHERE 1=1 {bucket_cond}
		GROUP BY ph.item
		ORDER BY total_picks DESC
		LIMIT %(limit)s
		""",
		{"bucket": filters.get("bucket"), "limit": limit},
		as_dict=True,
	)

	columns = [
		{"label": "Item", "fieldname": "item_title", "fieldtype": "Data", "width": 220},
		{"label": "Bucket", "fieldname": "bucket", "fieldtype": "Link", "options": "Bucket", "width": 150},
		{"label": "Total Picks", "fieldname": "total_picks", "fieldtype": "Int", "width": 100},
		{"label": "Completed", "fieldname": "completed", "fieldtype": "Int", "width": 100},
		{"label": "Skipped", "fieldname": "skipped", "fieldtype": "Int", "width": 90},
		{"label": "Last Picked", "fieldname": "last_picked", "fieldtype": "Date", "width": 110},
	]

	return columns, data

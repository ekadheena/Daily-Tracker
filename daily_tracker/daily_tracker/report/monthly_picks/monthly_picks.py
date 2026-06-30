import frappe
from frappe.utils import getdate, today


MONTHS = {
	"January": 1, "February": 2, "March": 3, "April": 4,
	"May": 5, "June": 6, "July": 7, "August": 8,
	"September": 9, "October": 10, "November": 11, "December": 12,
}


def execute(filters=None):
	filters = filters or {}
	now = getdate(today())
	month_num = MONTHS.get(filters.get("month"), now.month)
	year = int(filters.get("year") or now.year)

	from_date = f"{year}-{month_num:02d}-01"
	import calendar
	_, last_day = calendar.monthrange(year, month_num)
	to_date = f"{year}-{month_num:02d}-{last_day:02d}"

	data = frappe.db.sql(
		"""
		SELECT
			ph.date,
			ph.bucket,
			i.title AS item_title,
			ph.status,
			ph.started_time,
			ph.finished_time
		FROM `tabPick History` ph
		LEFT JOIN `tabItem` i ON i.name = ph.item
		WHERE ph.date BETWEEN %(from_date)s AND %(to_date)s
		ORDER BY ph.date DESC, ph.bucket ASC
		""",
		{"from_date": from_date, "to_date": to_date},
		as_dict=True,
	)

	columns = [
		{"label": "Date", "fieldname": "date", "fieldtype": "Date", "width": 110},
		{"label": "Bucket", "fieldname": "bucket", "fieldtype": "Link", "options": "Bucket", "width": 150},
		{"label": "Item", "fieldname": "item_title", "fieldtype": "Data", "width": 220},
		{"label": "Status", "fieldname": "status", "fieldtype": "Data", "width": 100},
		{"label": "Started", "fieldname": "started_time", "fieldtype": "Datetime", "width": 150},
		{"label": "Finished", "fieldname": "finished_time", "fieldtype": "Datetime", "width": 150},
	]

	return columns, data

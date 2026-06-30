import frappe
from frappe.model.document import Document


class PickHistory(Document):
	def before_insert(self):
		if not self.date:
			self.date = frappe.utils.today()
		if not self.area and self.bucket:
			self.area = frappe.db.get_value("Bucket", self.bucket, "area") or ""

	def validate(self):
		if self.started_time and self.finished_time:
			if self.finished_time < self.started_time:
				frappe.throw(frappe._("Finished Time cannot be before Started Time"))

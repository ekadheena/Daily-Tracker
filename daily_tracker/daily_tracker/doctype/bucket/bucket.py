import frappe
from frappe.model.document import Document


class Bucket(Document):
	def validate(self):
		if not self.icon:
			self.icon = "🎲"
		if not self.color:
			area_color = frappe.db.get_value("Area", self.area, "color")
			self.color = area_color or "#6c5ce7"
		self._check_unique_in_area()

	def _check_unique_in_area(self):
		existing = frappe.db.get_value(
			"Bucket",
			{"area": self.area, "bucket_name": self.bucket_name, "name": ["!=", self.name]},
			"name",
		)
		if existing:
			frappe.throw(
				frappe._("Bucket '{0}' already exists in Area '{1}'.").format(
					self.bucket_name, self.area
				)
			)

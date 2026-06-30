import frappe
from frappe.model.document import Document


class Area(Document):
	def validate(self):
		if not self.icon:
			self.icon = "📦"
		if not self.color:
			self.color = "#6c5ce7"

	def on_trash(self):
		linked = frappe.get_all("Bucket", filters={"area": self.name}, limit=1)
		if linked:
			frappe.throw(frappe._("Cannot delete Area that has Buckets. Remove or reassign buckets first."))

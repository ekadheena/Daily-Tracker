import frappe
from frappe import _
from frappe.model.document import Document
from frappe.utils import today


class Item(Document):
	def validate(self):
		if not self.weight or self.weight < 1:
			self.weight = 1
		if self.tags:
			self.tags = ", ".join([t.strip() for t in self.tags.split(",") if t.strip()])
		if self.is_series and not self.current_episode:
			self.current_episode = 0
		self._check_duplicate_title()

	def _check_duplicate_title(self):
		if not self.title or not self.bucket:
			return
		duplicate = frappe.db.sql(
			"""
			SELECT name FROM `tabItem`
			WHERE LOWER(title) = LOWER(%s)
			  AND bucket = %s
			  AND name != %s
			LIMIT 1
			""",
			(self.title.strip(), self.bucket, self.name or ""),
		)
		if duplicate:
			frappe.throw(
				_('"{0}" already exists in this bucket. Use a different title.').format(self.title)
			)

	def before_save(self):
		if self.has_value_changed("progress_status"):
			self.progress_updated_on = today()

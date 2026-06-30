frappe.ui.form.on("Bucket", {
	refresh(frm) {
		frm.add_custom_button(__("View Items"), () => {
			frappe.set_route("List", "Item", { bucket: frm.doc.name });
		});
		frm.add_custom_button(__("Dashboard"), () => {
			frappe.set_route("decision-engine");
		});

		if (frm.doc.color) {
			frm.page.set_indicator(frm.doc.mode, frm.doc.color);
		}
	},

	area(frm) {
		if (frm.doc.area && !frm.doc.color) {
			frappe.db.get_value("Area", frm.doc.area, "color", (r) => {
				if (r && r.color) frm.set_value("color", r.color);
			});
		}
	}
});

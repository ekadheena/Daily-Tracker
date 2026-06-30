frappe.ui.form.on("Area", {
	refresh(frm) {
		frm.add_custom_button(__("View Buckets"), () => {
			frappe.set_route("List", "Bucket", { area: frm.doc.name });
		});

		frm.add_custom_button(__("Go to Dashboard"), () => {
			frappe.set_route("decision-engine");
		}, __("Dashboard"));

		if (frm.doc.color) {
			frm.page.set_indicator(frm.doc.area_name, frm.doc.color);
		}
	}
});

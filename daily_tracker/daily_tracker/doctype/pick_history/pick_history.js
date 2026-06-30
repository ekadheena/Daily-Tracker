frappe.ui.form.on("Pick History", {
	refresh(frm) {
		const badge_colors = { Selected: "orange", Completed: "green", Skipped: "red" };
		if (badge_colors[frm.doc.status]) {
			frm.page.set_indicator(frm.doc.status, badge_colors[frm.doc.status]);
		}

		if (frm.doc.status === "Selected") {
			frm.add_custom_button(__("Mark Completed"), () => {
				frappe.call({
					method: "daily_tracker.api.do_accept",
					args: { history_name: frm.doc.name },
					callback() {
						frm.reload_doc();
						frappe.show_alert({ message: "Marked as completed!", indicator: "green" });
					}
				});
			}, __("Actions"));

			frm.add_custom_button(__("Skip"), () => {
				frappe.call({
					method: "daily_tracker.api.do_skip",
					args: { history_name: frm.doc.name, bucket: frm.doc.bucket },
					callback() {
						frm.reload_doc();
					}
				});
			}, __("Actions"));
		}
	}
});

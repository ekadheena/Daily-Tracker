next frappe.ui.form.on("Item", {
	refresh(frm) {
		frm.add_custom_button(__("Dashboard"), () => frappe.set_route("decision-engine"));

		if (frm.doc.url) {
			frm.add_custom_button(__("Open URL"), () => window.open(frm.doc.url, "_blank"), __("Actions"));
		}

		const status_colors = {
			"Pending": "gray",
			"In Progress": "orange",
			"Completed": "green",
			"Skipped": "red",
		};
		if (status_colors[frm.doc.progress_status]) {
			frm.page.set_indicator(frm.doc.progress_status, status_colors[frm.doc.progress_status]);
		}

		// Reset button for completed items
		if (frm.doc.progress_status === "Completed") {
			frm.add_custom_button(__("Reset to Pending"), () => {
				frm.set_value("progress_status", "Pending");
				if (frm.doc.is_series) frm.set_value("current_episode", 0);
				frm.save();
			}, __("Actions"));
		}

		// Series episode info
		if (frm.doc.is_series && frm.doc.total_episodes) {
			const pct = Math.round(((frm.doc.current_episode || 0) / frm.doc.total_episodes) * 100);
			frm.dashboard.set_headline_alert(
				`Episode ${frm.doc.current_episode || 0} of ${frm.doc.total_episodes} (${pct}% complete)`
			);
		}
	},

	is_series(frm) {
		frm.toggle_reqd("total_episodes", frm.doc.is_series);
		if (!frm.doc.is_series) {
			frm.set_value("current_episode", 0);
			frm.set_value("total_episodes", 0);
		}
	}
});

// Global helpers loaded on every desk page
// Kept minimal — heavy logic lives in the page JS.

frappe.provide("daily_tracker");

daily_tracker.go_to_engine = function () {
	frappe.set_route("decision-engine");
};

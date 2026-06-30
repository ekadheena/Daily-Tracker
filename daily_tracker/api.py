"""
Whitelisted API endpoints for the Decision Engine.
All business logic delegates to utils.pick_engine.
"""

import csv
import datetime
import io

import frappe
from frappe import _
from frappe.utils import getdate, now_datetime, today

from daily_tracker.utils.pick_engine import (
	complete_pick,
	get_dashboard_data,
	pick_from_area,
	pick_from_bucket,
	pick_fully_random,
	save_pick,
	skip_pick,
)


# ─── Dashboard ────────────────────────────────────────────────────────────────

@frappe.whitelist()
def get_engine_dashboard():
	"""Full hierarchical dashboard: Areas → Buckets → stats."""
	return get_dashboard_data()


# ─── Pick Modes ───────────────────────────────────────────────────────────────

@frappe.whitelist()
def do_fully_random():
	"""Mode 1 — random Area → random Bucket → random Item."""
	frappe.has_permission("Pick History", "create", throw=True)
	result = pick_fully_random()
	if not result:
		return {"success": False, "message": _("No items available across all areas today.")}
	history = save_pick(result["bucket"], result["item"]["name"])
	result["item"]["history_name"] = history
	return {"success": True, **result}


@frappe.whitelist()
def do_semi_random(area):
	"""Mode 2 — user chose Area; app picks random Bucket + Item."""
	frappe.has_permission("Pick History", "create", throw=True)
	result = pick_from_area(area)
	if not result:
		return {"success": False, "message": _("No items available in this area today.")}
	history = save_pick(result["bucket"], result["item"]["name"])
	result["item"]["history_name"] = history
	return {"success": True, **result}


@frappe.whitelist()
def do_pick(bucket):
	"""Mode 3 (Focus) — user chose Bucket; app picks random Item."""
	frappe.has_permission("Pick History", "create", throw=True)
	result = pick_from_bucket(bucket)
	if not result:
		return {"success": False, "message": _("No items available in this bucket today.")}
	history = save_pick(result["bucket"], result["item"]["name"])
	result["item"]["history_name"] = history
	return {"success": True, **result}


# ─── Post-Pick Actions ────────────────────────────────────────────────────────

@frappe.whitelist()
def do_accept(history_name):
	"""Accept (complete) the current pick."""
	frappe.has_permission("Pick History", "write", throw=True)
	complete_pick(history_name)
	return {"success": True}


@frappe.whitelist()
def do_skip(history_name, bucket):
	"""Skip and draw a fresh item from the same bucket."""
	frappe.has_permission("Pick History", "write", throw=True)
	skip_pick(history_name)

	result = pick_from_bucket(bucket)
	if not result:
		return {"success": True, "item": None, "message": _("No more items available today.")}
	new_history = save_pick(result["bucket"], result["item"]["name"])
	result["item"]["history_name"] = new_history
	return {"success": True, **result}


# ─── Search & Browse ─────────────────────────────────────────────────────────

@frappe.whitelist()
def search_items(query="", area="", bucket="", tags="", difficulty="", progress_status=""):
	filters = {"is_archived": 0}
	if bucket:
		filters["bucket"] = bucket
	elif area:
		bucket_names = frappe.get_all(
			"Bucket", filters={"area": area, "active": 1}, pluck="name"
		)
		if bucket_names:
			filters["bucket"] = ["in", bucket_names]
		else:
			return []
	if difficulty:
		filters["difficulty"] = difficulty
	if progress_status:
		filters["progress_status"] = progress_status

	or_filters = None
	if query:
		or_filters = {
			"title": ["like", f"%{query}%"],
			"description": ["like", f"%{query}%"],
			"tags": ["like", f"%{query}%"],
		}

	items = frappe.get_all(
		"Item",
		filters=filters,
		or_filters=or_filters,
		fields=[
			"name", "title", "bucket", "progress_status", "reset_strategy",
			"tags", "difficulty", "priority", "favorite", "thumbnail",
			"description", "url", "duration", "weight",
			"is_series", "current_episode", "total_episodes",
		],
		order_by="title asc",
		limit=150,
	)

	if tags:
		tag_list = [t.strip().lower() for t in tags.split(",") if t.strip()]
		items = [
			i for i in items
			if any(t in (i.get("tags") or "").lower() for t in tag_list)
		]

	return items


@frappe.whitelist()
def get_all_areas():
	return frappe.get_all(
		"Area",
		filters={"active": 1},
		fields=["name", "area_name", "icon", "color"],
		order_by="display_order asc",
	)


@frappe.whitelist()
def get_all_buckets(area=""):
	filters = {"active": 1}
	if area:
		filters["area"] = area
	return frappe.get_all(
		"Bucket",
		filters=filters,
		fields=["name", "bucket_name", "icon", "color", "area", "mode"],
		order_by="display_order asc, bucket_name asc",
	)


# ─── Import ───────────────────────────────────────────────────────────────────

@frappe.whitelist()
def quick_add_item(bucket, title, reset_strategy="Never Reset"):
	"""Create an Item with only a title — bucket and area are inferred from context."""
	frappe.has_permission("Item", "create", throw=True)
	title = (title or "").strip()
	if not title:
		frappe.throw(_("Title is required"))

	# Case-insensitive duplicate check within the same bucket
	duplicate = frappe.db.sql(
		"SELECT name FROM `tabItem` WHERE LOWER(title) = LOWER(%s) AND bucket = %s LIMIT 1",
		(title, bucket),
	)
	if duplicate:
		frappe.throw(_('"{0}" already exists in this bucket').format(title))

	doc = frappe.new_doc("Item")
	doc.title = title
	doc.bucket = bucket
	doc.reset_strategy = reset_strategy if reset_strategy in (
		"Never Reset", "Weekly Carry Forward", "Monthly Carry Forward", "Repeat Forever"
	) else "Never Reset"
	doc.progress_status = "Pending"
	doc.weight = 1
	doc.insert(ignore_permissions=True)
	frappe.db.commit()
	return {"name": doc.name, "title": doc.title}


@frappe.whitelist()
def import_items_csv(bucket, csv_data):
	"""Bulk import from CSV. Columns: title,description,url,duration,difficulty,tags,weight,reset_strategy."""
	frappe.has_permission("Item", "create", throw=True)
	reader = csv.DictReader(io.StringIO(csv_data))
	created, errors = 0, []

	for i, row in enumerate(reader, start=2):
		title = (row.get("title") or "").strip()
		if not title:
			errors.append(f"Row {i}: title is required")
			continue
		try:
			doc = frappe.new_doc("Item")
			doc.title = title
			doc.bucket = bucket
			doc.description = (row.get("description") or "").strip()
			doc.url = (row.get("url") or "").strip()
			doc.duration = (row.get("duration") or "").strip()
			raw_diff = (row.get("difficulty") or "").strip().capitalize()
			doc.difficulty = raw_diff if raw_diff in ("Easy", "Medium", "Hard") else ""
			doc.tags = (row.get("tags") or "").strip()
			doc.weight = max(1, int(row.get("weight") or 1))
			raw_rs = (row.get("reset_strategy") or "Never Reset").strip()
			valid_rs = ("Never Reset", "Weekly Carry Forward", "Monthly Carry Forward", "Repeat Forever")
			doc.reset_strategy = raw_rs if raw_rs in valid_rs else "Never Reset"
			doc.progress_status = "Pending"
			doc.insert(ignore_permissions=True)
			created += 1
		except Exception as e:
			errors.append(f"Row {i} ({title}): {e}")

	frappe.db.commit()
	return {"created": created, "errors": errors}


# ─── Timetable ────────────────────────────────────────────────────────────────

@frappe.whitelist()
def get_today_log():
	"""Return all Daily Log Entries for today (used by the Today panel)."""
	entries = frappe.get_all(
		"Daily Log Entry",
		filters={"date": today()},
		fields=["name", "date", "category", "title", "status"],
		order_by="sort_order asc, creation asc",
	)
	return entries


@frappe.whitelist()
def get_week_log(week_start):
	"""Return all Daily Log Entries for the 7-day window starting on week_start,
	plus the current done-streak (consecutive days with at least one Done entry)."""
	start = getdate(week_start)
	end = start + datetime.timedelta(days=6)

	entries = frappe.get_all(
		"Daily Log Entry",
		filters={"date": ["between", [str(start), str(end)]]},
		fields=["name", "date", "category", "title", "status", "sort_order", "notes"],
		order_by="date asc, sort_order asc, creation asc",
	)

	# Compute streak: walk backwards from today counting consecutive days with Done entries
	today_date = getdate(today())
	streak = 0
	check = today_date
	while True:
		has_done = frappe.db.count(
			"Daily Log Entry", {"date": str(check), "status": "Done"}
		)
		if has_done:
			streak += 1
			check -= datetime.timedelta(days=1)
		else:
			break

	return {"entries": entries, "streak": streak}


@frappe.whitelist()
def add_log_entry(date, category, title):
	"""Create a new Daily Log Entry."""
	frappe.has_permission("Daily Log Entry", "create", throw=True)
	title = (title or "").strip()
	if not title:
		frappe.throw(_("Title is required"))
	doc = frappe.new_doc("Daily Log Entry")
	doc.date = date
	doc.category = category if category in ("Task", "Movie", "Series", "Book", "Other") else "Task"
	doc.title = title
	doc.status = "Planned"
	doc.insert(ignore_permissions=True)
	frappe.db.commit()
	return {
		"name": doc.name,
		"date": str(doc.date),
		"category": doc.category,
		"title": doc.title,
		"status": doc.status,
	}


@frappe.whitelist()
def toggle_log_entry(name, done):
	"""Toggle a log entry between Done and Planned."""
	frappe.has_permission("Daily Log Entry", "write", throw=True)
	is_done = frappe.parse_json(done) if isinstance(done, str) else bool(done)
	updates = {"status": "Done" if is_done else "Planned"}
	if is_done:
		updates["completed_at"] = now_datetime()
	else:
		updates["completed_at"] = None
	frappe.db.set_value("Daily Log Entry", name, updates)
	frappe.db.commit()
	return {"status": updates["status"]}


@frappe.whitelist()
def delete_log_entry(name):
	"""Delete a Daily Log Entry."""
	frappe.has_permission("Daily Log Entry", "delete", throw=True)
	frappe.delete_doc("Daily Log Entry", name, ignore_permissions=True)
	frappe.db.commit()
	return {"success": True}


@frappe.whitelist()
def get_item(name):
	"""Return a full Item document as a dict."""
	doc = frappe.get_doc("Item", name)
	frappe.has_permission("Item", "read", doc=doc, throw=True)
	return doc.as_dict()


@frappe.whitelist()
def save_item(name, data):
	"""Update an Item document. Accepts a JSON-serialisable dict of fields."""
	import json as _json
	if isinstance(data, str):
		data = _json.loads(data)
	doc = frappe.get_doc("Item", name)
	frappe.has_permission("Item", "write", doc=doc, throw=True)
	allowed = {
		"title", "description", "url", "tags", "duration",
		"difficulty", "weight", "priority", "reset_strategy",
		"progress_status", "is_series", "total_episodes", "notes",
		"favorite", "is_archived",
	}
	for field, value in data.items():
		if field in allowed:
			setattr(doc, field, value)
	doc.save(ignore_permissions=True)
	frappe.db.commit()
	return doc.as_dict()


# ─── Notes ────────────────────────────────────────────────────────────────────

@frappe.whitelist()
def get_notes(category="", search=""):
	"""Return a list of Daily Note docs, optionally filtered."""
	filters = {}
	if category:
		filters["category"] = category
	or_filters = None
	if search:
		or_filters = {
			"title": ["like", f"%{search}%"],
			"tags":  ["like", f"%{search}%"],
		}
	return frappe.get_all(
		"Daily Note",
		filters=filters,
		or_filters=or_filters,
		fields=["name", "title", "category", "note_date", "tags", "content"],
		order_by="note_date desc, modified desc",
		limit=200,
	)


@frappe.whitelist()
def get_note(name):
	"""Return a single Daily Note doc."""
	doc = frappe.get_doc("Daily Note", name)
	frappe.has_permission("Daily Note", "read", doc=doc, throw=True)
	return doc.as_dict()


@frappe.whitelist()
def save_note(data):
	"""Create or update a Daily Note. Pass name=None to create."""
	import json as _json
	if isinstance(data, str):
		data = _json.loads(data)
	name = data.get("name")
	if name:
		doc = frappe.get_doc("Daily Note", name)
		frappe.has_permission("Daily Note", "write", doc=doc, throw=True)
		for field in ("title", "category", "note_date", "tags", "content"):
			if field in data:
				setattr(doc, field, data[field])
		doc.save(ignore_permissions=True)
	else:
		doc = frappe.new_doc("Daily Note")
		doc.title     = (data.get("title") or "Untitled").strip()
		doc.category  = data.get("category") or "General"
		doc.note_date = data.get("note_date") or today()
		doc.tags      = (data.get("tags") or "").strip()
		doc.content   = data.get("content") or ""
		doc.insert(ignore_permissions=True)
	frappe.db.commit()
	return doc.as_dict()


@frappe.whitelist()
def delete_note(name):
	"""Delete a Daily Note."""
	frappe.has_permission("Daily Note", "delete", throw=True)
	frappe.delete_doc("Daily Note", name, ignore_permissions=True)
	frappe.db.commit()
	return {"success": True}


@frappe.whitelist()
def add_item_to_day(item_name, date):
	"""Add a *specific* item to a day's Daily Log Entries without the random pick engine."""
	frappe.has_permission("Daily Log Entry", "create", throw=True)
	item = frappe.get_doc("Item", item_name)
	frappe.has_permission("Item", "read", doc=item, throw=True)

	bucket_name_lc = (frappe.db.get_value("Bucket", item.bucket, "bucket_name") or "").lower()
	if "movie" in bucket_name_lc:
		category = "Movie"
	elif "series" in bucket_name_lc or "short" in bucket_name_lc:
		category = "Series"
	elif "book" in bucket_name_lc or "read" in bucket_name_lc:
		category = "Book"
	else:
		category = "Task"

	doc = frappe.new_doc("Daily Log Entry")
	doc.date = date
	doc.category = category
	doc.title = item.title
	doc.status = "Planned"
	doc.insert(ignore_permissions=True)
	frappe.db.commit()

	return {
		"name": doc.name,
		"date": str(doc.date),
		"category": doc.category,
		"title": doc.title,
		"status": doc.status,
	}


@frappe.whitelist()
def plan_item_for_day(bucket, date):
	"""Pick a random eligible item from a bucket and plan it as a Daily Log Entry for *date*."""
	from daily_tracker.utils.pick_engine import pick_item

	item = pick_item(bucket)
	if not item:
		return {"success": False, "message": _("No eligible items in this bucket.")}

	# Derive a sensible category from the bucket display name
	bucket_name_lc = (frappe.db.get_value("Bucket", bucket, "bucket_name") or "").lower()
	if "movie" in bucket_name_lc:
		category = "Movie"
	elif "series" in bucket_name_lc or "short" in bucket_name_lc:
		category = "Series"
	elif "book" in bucket_name_lc or "read" in bucket_name_lc:
		category = "Book"
	else:
		category = "Task"

	doc = frappe.new_doc("Daily Log Entry")
	doc.date = date
	doc.category = category
	doc.title = item["title"]
	doc.status = "Planned"
	doc.insert(ignore_permissions=True)
	frappe.db.commit()

	return {
		"success": True,
		"entry": {
			"name": doc.name,
			"date": str(doc.date),
			"category": doc.category,
			"title": doc.title,
			"status": doc.status,
		},
	}

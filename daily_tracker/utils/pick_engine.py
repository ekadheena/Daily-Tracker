"""
Core decision engine — all business logic lives here.
"""

import datetime
import random

import frappe
from frappe.utils import getdate, now_datetime, today


# ─── Eligibility ──────────────────────────────────────────────────────────────

def _week_start():
	"""Monday of the current week as a date object."""
	d = getdate(today())
	return d - datetime.timedelta(days=d.weekday())


def _month_start():
	"""First day of the current month as a date object."""
	return getdate(today()).replace(day=1)


def _is_eligible(item):
	"""Return True if an item can be picked right now."""
	if item.get("is_archived"):
		return False

	ps = item.get("progress_status") or "Pending"
	rs = item.get("reset_strategy") or "Never Reset"
	updated = item.get("progress_updated_on")

	if ps in ("Pending", "In Progress", "Skipped"):
		return True

	if ps == "Completed":
		if rs == "Never Reset":
			return False
		if rs == "Repeat Forever":
			return True
		if rs == "Weekly Carry Forward":
			if not updated:
				return True
			return getdate(updated) < _week_start()
		if rs == "Monthly Carry Forward":
			if not updated:
				return True
			return getdate(updated) < _month_start()

	return True


def _compute_weight(item):
	w = max(1, item.get("weight") or 1)
	if item.get("favorite"):
		w *= 2
	if item.get("priority") == "High":
		w *= 2
	elif item.get("priority") == "Low":
		w = max(1, w // 2)
	if item.get("progress_status") == "In Progress":
		w = int(w * 1.5)  # prioritise items already started
	return w


# ─── Item Selection ───────────────────────────────────────────────────────────

_ITEM_FIELDS = [
	"name", "title", "bucket", "progress_status", "reset_strategy",
	"progress_updated_on", "weight", "priority", "favorite",
	"thumbnail", "description", "url", "duration", "difficulty", "tags",
	"is_series", "total_episodes", "current_episode", "last_watched_date",
	"is_archived",
]


def get_eligible_items(bucket_name):
	"""Items in *bucket_name* that can be picked today."""
	today_date = today()

	excluded = frappe.get_all(
		"Pick History",
		filters={
			"bucket": bucket_name,
			"date": today_date,
			"status": ["in", ["Selected", "Skipped"]],
		},
		pluck="item",
	)

	filters = {"bucket": bucket_name, "is_archived": 0}
	if excluded:
		filters["name"] = ["not in", excluded]

	items = frappe.get_all("Item", filters=filters, fields=_ITEM_FIELDS)
	return [i for i in items if _is_eligible(i)]


def pick_item(bucket_name):
	"""Weighted-random pick from one bucket. Returns item dict or None."""
	items = get_eligible_items(bucket_name)
	if not items:
		return None
	weights = [_compute_weight(i) for i in items]
	return random.choices(items, weights=weights, k=1)[0]


# ─── Hierarchical Selection ───────────────────────────────────────────────────

def _area_name(area_id):
	return frappe.db.get_value("Area", area_id, "area_name") or area_id


def _bucket_meta(bucket_id):
	return frappe.db.get_value(
		"Bucket", bucket_id, ["bucket_name", "icon", "color", "area"], as_dict=True
	) or {}


def pick_from_bucket(bucket_name):
	"""Focus mode: random item from one bucket."""
	item = pick_item(bucket_name)
	if not item:
		return None
	bm = _bucket_meta(bucket_name)
	return {
		"area": bm.get("area", ""),
		"area_name": _area_name(bm.get("area", "")),
		"bucket": bucket_name,
		"bucket_name": bm.get("bucket_name", ""),
		"bucket_icon": bm.get("icon", "🎲"),
		"item": item,
	}


def pick_from_area(area_name):
	"""Semi-random: random bucket (with eligible items) within area → random item."""
	buckets = frappe.get_all(
		"Bucket",
		filters={"area": area_name, "active": 1},
		fields=["name", "bucket_name", "icon", "color"],
	)
	random.shuffle(buckets)

	for b in buckets:
		item = pick_item(b["name"])
		if item:
			return {
				"area": area_name,
				"area_name": _area_name(area_name),
				"bucket": b["name"],
				"bucket_name": b["bucket_name"],
				"bucket_icon": b["icon"] or "🎲",
				"item": item,
			}
	return None


def pick_fully_random():
	"""Fully random: random area → random bucket → random item."""
	areas = frappe.get_all(
		"Area",
		filters={"active": 1},
		fields=["name"],
		order_by="display_order asc",
	)
	random.shuffle(areas)

	for a in areas:
		result = pick_from_area(a["name"])
		if result:
			return result
	return None


# ─── Persistence ─────────────────────────────────────────────────────────────

def save_pick(bucket_name, item_name, status="Selected"):
	"""Insert a Pick History record and return its name."""
	area = frappe.db.get_value("Bucket", bucket_name, "area") or ""
	doc = frappe.new_doc("Pick History")
	doc.date = today()
	doc.area = area
	doc.bucket = bucket_name
	doc.item = item_name
	doc.status = status
	if status == "Selected":
		doc.started_time = now_datetime()
	doc.insert(ignore_permissions=True)
	frappe.db.commit()
	return doc.name


def complete_pick(history_name):
	"""Mark a pick Completed and advance the item's learning cycle."""
	doc = frappe.get_doc("Pick History", history_name)
	doc.status = "Completed"
	doc.finished_time = now_datetime()
	doc.save(ignore_permissions=True)
	_advance_item(doc.item)
	frappe.db.commit()


def skip_pick(history_name):
	"""Mark a pick Skipped (item excluded for rest of today)."""
	doc = frappe.get_doc("Pick History", history_name)
	doc.status = "Skipped"
	doc.save(ignore_permissions=True)
	frappe.db.commit()


def _advance_item(item_name):
	"""Update item progress after a successful completion."""
	item = frappe.get_doc("Item", item_name)
	rs = item.reset_strategy or "Never Reset"

	if item.is_series:
		new_ep = (item.current_episode or 0) + 1
		updates = {"current_episode": new_ep, "last_watched_date": today()}

		total = item.total_episodes or 0
		if total and new_ep >= total:
			if rs == "Repeat Forever":
				updates.update({"current_episode": 1, "progress_status": "Pending",
								"progress_updated_on": today()})
			else:
				updates.update({"progress_status": "Completed", "progress_updated_on": today()})
		# If no total set (ongoing), just increment episode — stays In Progress
		elif item.progress_status != "In Progress":
			updates["progress_status"] = "In Progress"

		frappe.db.set_value("Item", item_name, updates)
	else:
		if rs == "Repeat Forever":
			frappe.db.set_value("Item", item_name, {
				"progress_status": "Pending",
				"progress_updated_on": today(),
			})
		else:
			frappe.db.set_value("Item", item_name, {
				"progress_status": "Completed",
				"progress_updated_on": today(),
			})


# ─── Dashboard Data ───────────────────────────────────────────────────────────

def get_bucket_stats(bucket_name):
	eligible = get_eligible_items(bucket_name)
	total = frappe.db.count("Item", {"bucket": bucket_name, "is_archived": 0})
	completed_today = frappe.db.count(
		"Pick History",
		{"bucket": bucket_name, "date": today(), "status": "Completed"},
	)
	return {
		"remaining": len(eligible),
		"total": total,
		"completed_today": completed_today,
	}


def get_today_pick(bucket_name):
	"""Current active (Selected) pick for a bucket today, or None."""
	rows = frappe.get_all(
		"Pick History",
		filters={"bucket": bucket_name, "date": today(), "status": "Selected"},
		fields=["name", "item", "status", "started_time"],
		order_by="creation desc",
		limit=1,
	)
	if not rows:
		return None
	row = rows[0]
	item = frappe.db.get_value(
		"Item", row["item"],
		["title", "thumbnail", "description", "url", "is_series",
		 "current_episode", "total_episodes"],
		as_dict=True,
	) or {}
	return {
		"history": row["name"],
		"item_name": row["item"],
		"title": item.get("title", ""),
		"thumbnail": item.get("thumbnail"),
		"description": item.get("description"),
		"url": item.get("url"),
		"is_series": item.get("is_series"),
		"current_episode": item.get("current_episode"),
		"total_episodes": item.get("total_episodes"),
	}


def get_dashboard_data():
	"""Full hierarchical payload: Areas → Buckets → stats."""
	areas = frappe.get_all(
		"Area",
		filters={"active": 1},
		fields=["name", "area_name", "icon", "color", "description", "display_order"],
		order_by="display_order asc, area_name asc",
	)

	result = []
	for a in areas:
		buckets = frappe.get_all(
			"Bucket",
			filters={"area": a["name"], "active": 1},
			fields=["name", "bucket_name", "icon", "color", "mode", "display_order"],
			order_by="display_order asc, bucket_name asc",
		)

		area_buckets = []
		total_remaining = 0
		for b in buckets:
			stats = get_bucket_stats(b["name"])
			today_pick = get_today_pick(b["name"])
			area_buckets.append({
				"bucket": b["name"],
				"bucket_name": b["bucket_name"],
				"icon": b["icon"] or "🎲",
				"color": b["color"] or a["color"] or "#6c5ce7",
				"mode": b["mode"],
				"remaining": stats["remaining"],
				"total": stats["total"],
				"completed_today": stats["completed_today"],
				"today_pick": today_pick,
			})
			total_remaining += stats["remaining"]

		result.append({
			"area": a["name"],
			"area_name": a["area_name"],
			"icon": a["icon"] or "📦",
			"color": a["color"] or "#6c5ce7",
			"description": a.get("description"),
			"bucket_count": len(buckets),
			"total_remaining": total_remaining,
			"buckets": area_buckets,
		})

	return result

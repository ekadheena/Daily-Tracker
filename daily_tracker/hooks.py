app_name = "daily_tracker"
app_title = "Daily Tracker"
app_publisher = "Adheena E K"
app_description = "Daily Decision Engine — beat decision fatigue with hierarchical random picks"
app_email = "ekadheena04@gmail.com"
app_license = "mit"

# Apps
# ------------------

add_to_apps_screen = [
	{
		"name": "daily_tracker",
		"logo": "/assets/daily_tracker/images/logo.png",
		"title": "Decision Engine",
		"route": "/decision-engine",
	}
]

# Includes in <head>
# ------------------

app_include_css = "/assets/daily_tracker/css/decision_engine.css"

# Fixtures
# --------

fixtures = [
	{
		"doctype": "Area",
		"filters": [["area_name", "in", [
			"Entertainment", "Learning", "Income", "Podcasts/Videos"
		]]]
	},
	{
		"doctype": "Bucket",
		"filters": [["name", "in", [
			"bucket-movies", "bucket-series", "bucket-books",
			"bucket-erpnext", "bucket-frappe", "bucket-coding",
			"bucket-tuition-website", "bucket-video-editing", "bucket-animation",
			"bucket-tech", "bucket-communication", "bucket-gk"
		]]]
	}
]

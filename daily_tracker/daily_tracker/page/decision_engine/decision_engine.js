frappe.pages["decision-engine"].on_page_load = function (wrapper) {
	frappe.ui.make_app_page({
		parent: wrapper,
		title: "Decision Engine",
		single_column: true,
	});
	wrapper.de_instance = new DecisionEngine(wrapper.page, wrapper);
};

frappe.pages["decision-engine"].on_page_show = function (wrapper) {
	// Re-fetch every time the user navigates back so deletions are reflected immediately
	if (wrapper.de_instance) {
		wrapper.de_instance.refresh();
	}
};

/* ═══════════════════════════════════════════════════════════════════════════
   Decision Engine — hierarchical decision tool
   ═══════════════════════════════════════════════════════════════════════════ */
class DecisionEngine {
	constructor(page, wrapper) {
		this.page = page;
		this.wrapper = wrapper;
		this.data = [];
		this.mode = localStorage.getItem("de_mode") || "fully_random";
		this._init();
	}

	_init() {
		this._inject_styles();
		this._build_toolbar();
		this._build_shell();
		this.refresh();
	}

	// ── Toolbar ──────────────────────────────────────────────────────────────

	_build_toolbar() {
		this.page.add_inner_button(__("Refresh"), () => this.refresh());

		this.page.add_menu_item(__("Add Area"), () => frappe.new_doc("Area"));
		this.page.add_menu_item(__("Add Bucket"), () => frappe.new_doc("Bucket"));
		this.page.add_menu_item(__("Add Item"), () => frappe.new_doc("Item"));
		this.page.add_menu_item(__("Import Items (CSV)"), () => this._show_import_dialog());
		this.page.add_menu_item(__("Search Items"), () => this._show_search_dialog());
		this.page.add_menu_item(__("Today's History"), () =>
			frappe.set_route("List", "Pick History", { date: frappe.datetime.get_today() })
		);
		this.page.add_menu_item(__("📝 My Notes"), () =>
			frappe.set_route("page", "daily-notes")
		);
	}

	// ── Shell ─────────────────────────────────────────────────────────────────

	_build_shell() {
		this.$root = $(`
			<div class="de-root">
				<div class="de-header">
					<div class="de-greeting">
						<span class="de-greeting-text"></span>
						<span class="de-date"></span>
					</div>
					<div class="de-subtitle">Daily Decision Engine</div>
				</div>

				<div class="de-mode-bar">
					<button class="de-mode-btn" data-mode="fully_random">
						<span class="de-mode-icon">🎲</span>
						<span class="de-mode-label">Fully Random</span>
					</button>
					<button class="de-mode-btn" data-mode="semi_random">
						<span class="de-mode-icon">🔀</span>
						<span class="de-mode-label">Semi Random</span>
					</button>
					<button class="de-mode-btn" data-mode="focus">
						<span class="de-mode-icon">🎯</span>
						<span class="de-mode-label">Focus</span>
					</button>
					<button class="de-mode-btn" data-mode="timetable">
						<span class="de-mode-icon">📅</span>
						<span class="de-mode-label">Timetable</span>
					</button>
				</div>

				<div class="de-content"></div>

				<div class="de-empty hidden">
					<div class="de-empty-icon">🗂</div>
					<div class="de-empty-title">No active areas yet</div>
					<div class="de-empty-sub">Add an Area and then add Buckets and Items to begin.</div>
					<button class="de-btn de-btn-primary de-add-area-btn">+ Add Area</button>
				</div>

				<div class="de-today-panel hidden">
					<div class="de-tp-header">
						<span class="de-tp-heading">📝 Today</span>
						<button class="de-tp-tt-link de-btn de-btn-ghost">Open Timetable →</button>
					</div>
					<div class="de-tp-add-row">
						<button class="de-tp-cat-btn" data-cat="Task" title="Click to change category">✅</button>
						<input class="de-tp-input" placeholder="Add a one-off task for today…" autocomplete="off" />
					</div>
					<div class="de-tp-list"></div>
				</div>
			</div>
		`).appendTo(this.wrapper.page.main);

		this.$content = this.$root.find(".de-content");
		this.$empty = this.$root.find(".de-empty");
		this.$todayPanel = this.$root.find(".de-today-panel");

		this._set_greeting();

		this.$root.find(".de-mode-btn").on("click", (e) => {
			const mode = $(e.currentTarget).data("mode");
			this._set_mode(mode);
		});

		this.$root.find(".de-add-area-btn").on("click", () => frappe.new_doc("Area"));

		// Today panel — static event bindings (content events are re-bound on each fetch)
		this.$todayPanel.find(".de-tp-tt-link").on("click", () => this._set_mode("timetable"));

		// Category cycling button
		const CATS = ["Task", "Movie", "Series", "Book", "Other"];
		const CAT_ICONS = { Task: "✅", Movie: "🎬", Series: "📺", Book: "📚", Other: "📌" };
		this.$todayPanel.find(".de-tp-cat-btn").on("click", (e) => {
			const $b = $(e.currentTarget);
			const cur = CATS.indexOf($b.data("cat"));
			const next = CATS[(cur + 1) % CATS.length];
			$b.data("cat", next).text(CAT_ICONS[next]).attr("title", next);
		});

		// Submit on Enter
		this.$todayPanel.find(".de-tp-input").on("keydown", (e) => {
			if (e.key !== "Enter") return;
			const $input = $(e.currentTarget);
			const title = $input.val().trim();
			if (!title) return;
			const cat = this.$todayPanel.find(".de-tp-cat-btn").data("cat") || "Task";
			$input.prop("disabled", true);
			frappe.call({
				method: "daily_tracker.api.add_log_entry",
				args: { date: frappe.datetime.get_today(), category: cat, title },
				callback: (r) => {
					$input.val("").prop("disabled", false).focus();
					const entry = r.message;
					this.$todayPanel.find(".de-tp-list").prepend(this._tp_entry_html(entry));
					this._tp_rebind();
					this._tp_update_heading();
				},
			});
		});
	}

	_set_greeting() {
		const h = new Date().getHours();
		const g = h < 12 ? "Good Morning ☀️" : h < 17 ? "Good Afternoon 🌤" : "Good Evening 🌙";
		this.$root.find(".de-greeting-text").text(g);
		this.$root.find(".de-date").text(frappe.datetime.str_to_user(frappe.datetime.get_today()));
	}

	_set_mode(mode) {
		this.mode = mode;
		localStorage.setItem("de_mode", mode);
		this.$root.find(".de-mode-btn").removeClass("active");
		this.$root.find(`.de-mode-btn[data-mode="${mode}"]`).addClass("active");
		this.refresh();
	}

	// ── Data ──────────────────────────────────────────────────────────────────

	refresh() {
		if (this.mode === "timetable") {
			this.$todayPanel.addClass("hidden");
			if (!this._tw_start) this._tw_start = this._get_monday(new Date());
			// Keep dashboard data fresh so the day-add modal has bucket data ready
			if (!this.data || !this.data.length) {
				frappe.call({
					method: "daily_tracker.api.get_engine_dashboard",
					callback: (r) => { this.data = r.message || []; },
				});
			}
			this._fetch_timetable();
			return;
		}
		this.$todayPanel.removeClass("hidden");
		this._fetch_today_panel();          // parallel — no need to wait for dashboard
		this._render_skeleton();
		frappe.call({
			method: "daily_tracker.api.get_engine_dashboard",
			callback: (r) => {
				this.data = r.message || [];
				this._render_view();
			},
		});
	}

	_render_skeleton() {
		this.$content.html(`
			<div class="de-skeleton-wrap">
				${[...Array(3)].map(() => `
					<div class="de-area-skel">
						<div class="de-skel de-skel-header"></div>
						<div class="de-skel-cards">
							${[...Array(3)].map(() => `<div class="de-skel de-skel-card"></div>`).join("")}
						</div>
					</div>
				`).join("")}
			</div>
		`);
	}

	// ── Mode Dispatch ─────────────────────────────────────────────────────────

	_render_view() {
		// Highlight active mode tab
		this.$root.find(".de-mode-btn").removeClass("active");
		this.$root.find(`.de-mode-btn[data-mode="${this.mode}"]`).addClass("active");

		if (!this.data.length) {
			this.$content.empty();
			this.$empty.removeClass("hidden");
			return;
		}
		this.$empty.addClass("hidden");

		if (this.mode === "fully_random") this._render_fully_random();
		else if (this.mode === "semi_random") this._render_semi_random();
		else if (this.mode === "focus") this._render_focus();
		else this._render_timetable_view();
	}

	// ── View: Fully Random ────────────────────────────────────────────────────

	_render_fully_random() {
		const total_items = this.data.reduce((s, a) => s + a.total_remaining, 0);
		const area_list = this.data.map((a) => `${a.icon} ${a.area_name}`).join("  ·  ");

		const today_picks = this._collect_today_picks();

		this.$content.html(`
			<div class="de-fr-view">
				<div class="de-fr-hero">
					<div class="de-fr-orb">🎲</div>
					<h2 class="de-fr-headline">Let the engine decide.</h2>
					<p class="de-fr-sub">${total_items} decisions waiting across ${this.data.length} areas.</p>
					<p class="de-fr-areas">${area_list}</p>
					<button class="de-btn de-btn-primary de-btn-xl de-fr-decide-btn">
						🎲 &nbsp;Decide Everything
					</button>
				</div>
				${today_picks ? `<div class="de-today-wrap">
					<div class="de-section-label">Today's Picks</div>
					<div class="de-today-list">${today_picks}</div>
				</div>` : ""}
			</div>
		`);

		this.$content.find(".de-fr-decide-btn").on("click", () => this._do_fully_random());
	}

	_collect_today_picks() {
		const picks = [];
		this.data.forEach((a) => {
			a.buckets.forEach((b) => {
				if (b.today_pick) {
					picks.push(`
						<div class="de-today-card" style="--card-color:${b.color};">
							<span class="de-today-area">${a.icon} ${a.area_name}</span>
							<span class="de-today-bucket">${b.icon} ${b.bucket_name}</span>
							<span class="de-today-item">${frappe.utils.escape_html(b.today_pick.title)}</span>
						</div>
					`);
				}
			});
		});
		return picks.join("");
	}

	// ── View: Semi Random ─────────────────────────────────────────────────────

	_render_semi_random() {
		const all_buckets = this.data.flatMap((a) =>
			a.buckets.map((b) => ({ ...b, area_icon: a.icon, area_name: a.area_name, area_color: a.color }))
		);

		const cards_html = all_buckets.map((b) => {
			const rgb = this._hex_to_rgb(b.color);
			const rem = b.remaining || 0;
			const exhausted = rem === 0;
			return `
				<div class="de-sr-card" style="--card-color:${b.color};--card-rgb:${rgb};">
					<div class="de-sr-card-glow"></div>
					<div class="de-sr-icon">${b.icon || "📦"}</div>
					<div class="de-sr-name">${frappe.utils.escape_html(b.bucket_name)}</div>
					<div class="de-sr-stats">
						<span class="de-sr-area-tag">${b.area_icon} ${frappe.utils.escape_html(b.area_name)}</span>
						· ${rem} left
					</div>
					<div class="de-sr-actions">
						<button class="de-btn de-btn-primary de-sr-pick-btn"
							data-bucket="${b.bucket}" data-color="${b.color}"
							${exhausted ? "disabled" : ""}>
							🎲 Pick
						</button>
						<button class="de-btn de-btn-ghost de-sr-browse-btn"
							data-bucket="${b.bucket}"
							data-bucket-name="${frappe.utils.escape_html(b.bucket_name)}"
							data-bucket-icon="${b.icon || "📦"}"
							data-color="${b.color}">
							📋 Browse
						</button>
					</div>
				</div>
			`;
		}).join("");

		this.$content.html(`
			<div class="de-sr-view">
				<p class="de-sr-hint">Choose a bucket — then pick randomly or browse to select a specific item.</p>
				<div class="de-sr-grid">${cards_html}</div>
			</div>
		`);

		this.$content.find(".de-sr-pick-btn").on("click", (e) => {
			const $btn = $(e.currentTarget);
			this._do_focus_pick($btn.data("bucket"), $btn.data("color"));
		});

		this.$content.find(".de-sr-browse-btn").on("click", (e) => {
			const $btn = $(e.currentTarget);
			this._render_item_list(
				$btn.data("bucket"),
				$btn.data("bucket-name"),
				$btn.data("bucket-icon"),
				$btn.data("color")
			);
		});
	}

	// ── View: Focus ───────────────────────────────────────────────────────────

	_render_focus() {
		const sections = this.data.map((a) => this._area_section_focus(a)).join("");
		this.$content.html(`<div class="de-focus-view">${sections}</div>`);

		this.$content.find(".de-focus-pick-btn").on("click", (e) => {
			const $btn = $(e.currentTarget);
			this._do_focus_pick($btn.data("bucket"), $btn.data("color"));
		});

		this.$content.find(".de-focus-view-items").on("click", (e) => {
			e.stopPropagation();
			const $b = $(e.currentTarget);
			this._render_item_list(
				$b.data("bucket"),
				$b.data("bucket-name"),
				$b.data("bucket-icon"),
				$b.data("color")
			);
		});

		// Per-bucket quick add — open title-only dialog
		this.$content.find(".de-inline-add-btn").on("click", (e) => {
			e.stopPropagation();
			const $btn = $(e.currentTarget);
			this._show_bucket_quick_add(
				$btn.data("bucket"),
				$btn.data("bucket-name"),
				$btn.data("area-icon"),
				$btn.data("color")
			);
		});
	}

	_area_section_focus(a) {
		const rgb = this._hex_to_rgb(a.color);
		const bucket_cards = a.buckets.map((b) => this._bucket_card_focus(b, a.color)).join("");
		return `
			<div class="de-focus-area" style="--area-color:${a.color};--area-rgb:${rgb};">
				<div class="de-focus-area-header">
					<span class="de-focus-area-icon">${a.icon}</span>
					<span class="de-focus-area-name">${frappe.utils.escape_html(a.area_name)}</span>
					<span class="de-focus-area-count">${a.total_remaining} left</span>
				</div>
				<div class="de-focus-bucket-row">${bucket_cards}</div>
			</div>
		`;
	}

	_bucket_card_focus(b, area_color) {
		const color = b.color || area_color;
		const rgb = this._hex_to_rgb(color);
		const exhausted = b.remaining === 0 && !b.today_pick;
		const pick_preview = b.today_pick
			? `<div class="de-focus-pick-preview">
					<div class="de-pick-label">Today</div>
					<div class="de-pick-val">${frappe.utils.escape_html(b.today_pick.title)}</div>
					${b.today_pick.is_series ? `<div class="de-pick-ep">Ep ${b.today_pick.current_episode}</div>` : ""}
				</div>`
			: "";
		return `
			<div class="de-focus-card" data-bucket="${b.bucket}" data-bucket-name="${frappe.utils.escape_html(b.bucket_name)}"
				 style="--card-color:${color};--card-rgb:${rgb};">
				<div class="de-focus-card-glow"></div>
				<div class="de-focus-card-top">
					<span class="de-focus-card-icon">${b.icon}</span>
					<span class="de-focus-remaining ${b.remaining === 0 ? "empty" : ""}">${b.remaining} left</span>
				</div>
				<div class="de-focus-card-name">${frappe.utils.escape_html(b.bucket_name)}</div>
				${pick_preview}
				<div class="de-focus-card-foot">
					<button class="de-btn de-btn-primary de-focus-pick-btn"
							data-bucket="${b.bucket}" data-color="${color}"
							${exhausted ? "disabled" : ""}>
						${exhausted ? "Done" : "🎲 Pick"}
					</button>
					<div class="de-card-actions-right">
						<button class="de-icon-btn de-inline-add-btn"
								data-bucket="${b.bucket}"
								data-bucket-name="${frappe.utils.escape_html(b.bucket_name)}"
								data-area-icon="${b.icon}"
								data-color="${color}"
								title="Quick Add Item">+</button>
						<button class="de-icon-btn de-focus-view-items"
								data-bucket="${b.bucket}"
								data-bucket-name="${frappe.utils.escape_html(b.bucket_name)}"
								data-bucket-icon="${b.icon}"
								data-color="${color}"
								title="View Items">☰</button>
					</div>
				</div>
			</div>
		`;
	}

	// ── Pick: Fully Random ────────────────────────────────────────────────────

	_do_fully_random() {
		const all_areas = this.data.map((a) => a.area_name);
		const all_buckets = this.data.flatMap((a) => a.buckets.map((b) => b.bucket_name));

		const stages_config = [
			{ label: "Area",   spin_vals: all_areas },
			{ label: "Bucket", spin_vals: all_buckets },
			{ label: "Pick",   spin_vals: ["🌟", "🔥", "⚡", "🎯", "💫"], is_final: true },
		];

		this._open_reveal_dialog(stages_config, null, (resolve_fn) => {
			frappe.call({
				method: "daily_tracker.api.do_fully_random",
				callback: (r) => {
					const res = r.message;
					if (!res || !res.success) {
						frappe.show_alert({ message: res?.message || "Nothing available today!", indicator: "orange" }, 4);
						resolve_fn(null);
						return;
					}
					resolve_fn({
						stage_values: [
							`${this._area_icon(res.area)} ${res.area_name}`,
							`${res.bucket_icon || "🎲"} ${res.bucket_name}`,
							res.item.title,
						],
						item: res.item,
						bucket: res.bucket,
						color: this._area_color(res.area),
					});
				},
			});
		});
	}

	// ── Pick: Semi Random ─────────────────────────────────────────────────────

	_do_semi_random(area, color) {
		const area_data = this.data.find((a) => a.area === area) || {};
		const all_buckets = (area_data.buckets || []).map((b) => b.bucket_name);

		const stages_config = [
			{ label: "Bucket", spin_vals: all_buckets },
			{ label: "Pick",   spin_vals: ["🌟", "🔥", "⚡", "🎯", "💫"], is_final: true },
		];

		this._open_reveal_dialog(stages_config, color, (resolve_fn) => {
			frappe.call({
				method: "daily_tracker.api.do_semi_random",
				args: { area },
				callback: (r) => {
					const res = r.message;
					if (!res || !res.success) {
						frappe.show_alert({ message: res?.message || "Nothing available!", indicator: "orange" }, 4);
						resolve_fn(null);
						return;
					}
					resolve_fn({
						stage_values: [
							`${res.bucket_icon || "🎲"} ${res.bucket_name}`,
							res.item.title,
						],
						item: res.item,
						bucket: res.bucket,
						color,
					});
				},
			});
		});
	}

	// ── Pick: Focus ───────────────────────────────────────────────────────────

	_do_focus_pick(bucket, color) {
		const stages_config = [
			{ label: "Pick", spin_vals: ["🌟", "🔥", "⚡", "🎯", "💫"], is_final: true },
		];

		this._open_reveal_dialog(stages_config, color, (resolve_fn) => {
			frappe.call({
				method: "daily_tracker.api.do_pick",
				args: { bucket },
				callback: (r) => {
					const res = r.message;
					if (!res || !res.success) {
						frappe.show_alert({ message: res?.message || "Nothing available!", indicator: "orange" }, 4);
						resolve_fn(null);
						return;
					}
					resolve_fn({
						stage_values: [res.item.title],
						item: res.item,
						bucket: res.bucket,
						color,
					});
				},
			});
		});
	}

	// ── Reveal Dialog (multi-stage) ───────────────────────────────────────────

	/**
	 * Opens the pick dialog with a staged slot-machine reveal.
	 * @param {Array} stages_config  [{label, spin_vals, is_final}]
	 * @param {string|null} accent_color  Override card color
	 * @param {Function} api_fn  Called with a resolve callback; call resolve({stage_values, item, bucket, color}) when ready
	 */
	_open_reveal_dialog(stages_config, accent_color, api_fn) {
		const rows_html = stages_config.map((s) => `
			<div class="de-reveal-row" data-is-final="${s.is_final ? 1 : 0}">
				<span class="de-reveal-row-label">${s.label}</span>
				<div class="de-reveal-reel-wrap">
					<span class="de-reveal-reel spinning" data-spin='${JSON.stringify(s.spin_vals)}'>&nbsp;</span>
				</div>
			</div>
		`).join("");

		const $overlay = $(`<div class="de-overlay"></div>`).appendTo("body");
		const $modal = $(`
			<div class="de-modal">
				<div class="de-modal-inner">
					<div class="de-modal-phase-spin">
						<div class="de-reveal-rows">${rows_html}</div>
						<p class="de-spin-caption">Deciding…</p>
					</div>
					<div class="de-modal-phase-result hidden">
						<div class="de-result-celebrate">🎉</div>
						<div class="de-result-label">Today's Pick</div>
						<div class="de-result-title"></div>
						<div class="de-result-series-info hidden"></div>
						<div class="de-result-meta"></div>
						<div class="de-result-actions">
							<button class="de-btn de-btn-primary de-result-accept-btn">✔ Accept</button>
							<button class="de-btn de-btn-ghost de-result-skip-btn">↺ Skip</button>
							<button class="de-btn de-btn-ghost de-result-details-btn">Details</button>
						</div>
					</div>
					<button class="de-modal-close">✕</button>
				</div>
			</div>
		`).appendTo("body");

		const close = () => {
			$modal.addClass("de-modal--out");
			$overlay.addClass("de-overlay--out");
			setTimeout(() => { $modal.remove(); $overlay.remove(); }, 320);
			// If we're in the item list view, refresh that list; otherwise reload the mode
			if (this._il_ctx) {
				this._fetch_item_list();
			} else {
				this.refresh();
			}
		};

		$modal.find(".de-modal-close").on("click", close);
		$overlay.on("click", close);

		// Start all reels spinning
		const spin_intervals = [];
		$modal.find(".de-reveal-reel").each(function () {
			const vals = JSON.parse($(this).attr("data-spin") || "[]");
			if (!vals.length) return;
			let i = 0;
			const el = this;
			spin_intervals.push(setInterval(() => { el.textContent = vals[i++ % vals.length]; }, 90));
		});

		// Fetch result in parallel with animation
		let api_result = null;
		api_fn((result) => { api_result = result; });

		// After minimum spin time, reveal stages one by one
		const MIN_SPIN = 1400;
		const STAGE_GAP = 520;

		const _wait_for_result = (cb) => {
			if (api_result !== undefined) return cb();
			const poll = setInterval(() => {
				if (api_result !== undefined) { clearInterval(poll); cb(); }
			}, 80);
		};

		setTimeout(() => {
			_wait_for_result(() => {
				if (!api_result) { close(); return; }

				const $rows = $modal.find(".de-reveal-row");
				const { stage_values, item, bucket, color } = api_result;

				const reveal_stage = (idx) => {
					if (idx >= $rows.length) {
						// All stages revealed — show result panel
						_show_result($modal, item, bucket, color || accent_color, stages_config, close);
						return;
					}
					const $row = $($rows[idx]);
					const $reel = $row.find(".de-reveal-reel");

					clearInterval(spin_intervals[idx]);
					$reel.removeClass("spinning").addClass("locked").text(stage_values[idx] || "—");

					if (idx < $rows.length - 1) {
						setTimeout(() => reveal_stage(idx + 1), STAGE_GAP);
					} else {
						setTimeout(() => reveal_stage(idx + 1), STAGE_GAP);
					}
				};

				reveal_stage(0);
			});
		}, MIN_SPIN);

		const _show_result = ($m, item, bucket, color, stages, close_fn) => {
			$m.find(".de-modal-phase-spin").addClass("hidden");
			const $res = $m.find(".de-modal-phase-result").removeClass("hidden");

			$res.find(".de-result-title").text(item.title);

			// Series info
			if (item.is_series) {
				const ep_text = item.total_episodes
					? `Episode ${(item.current_episode || 0) + 1} of ${item.total_episodes}`
					: `Episode ${(item.current_episode || 0) + 1}`;
				$res.find(".de-result-series-info").removeClass("hidden").text(ep_text);
			}

			// Meta chips
			const chips = [];
			if (item.duration) chips.push(`⏱ ${item.duration}`);
			if (item.difficulty) chips.push(`📊 ${item.difficulty}`);
			if (item.tags) chips.push(`🏷 ${item.tags}`);
			$res.find(".de-result-meta").html(chips.join("  ·  "));

			// Accept label changes for series
			$res.find(".de-result-accept-btn").text(item.is_series ? "✔ Watched" : "✔ Accept");

			if (color) {
				const rgb = this._hex_to_rgb(color);
				$m.find(".de-modal-inner").css({
					"--card-color": color,
					"--card-rgb": rgb,
					"border-color": `rgba(${rgb},0.25)`,
					"box-shadow": `0 32px 80px rgba(0,0,0,0.6), 0 0 0 1px rgba(${rgb},0.2)`,
				});
			}

			$res.addClass("de-result--in");

			// Actions
			$m.find(".de-result-accept-btn").on("click", () => {
				frappe.call({
					method: "daily_tracker.api.do_accept",
					args: { history_name: item.history_name },
					callback: () => {
						frappe.show_alert({ message: `✔ "${item.title}" — done!`, indicator: "green" }, 4);
						close_fn();
					},
				});
			});

			$m.find(".de-result-skip-btn").on("click", () => {
				$res.addClass("de-result--out");
				frappe.call({
					method: "daily_tracker.api.do_skip",
					args: { history_name: item.history_name, bucket },
					callback: (r) => {
						const res = r.message;
						if (!res.item) {
							frappe.show_alert({ message: res.message || "No more items today!", indicator: "orange" }, 4);
							close_fn();
							return;
						}
						setTimeout(() => {
							$res.removeClass("de-result--out de-result--in");
							const new_item = res.item;
							new_item.history_name = res.item.history_name;
							_show_result($m, new_item, res.bucket || bucket, color, stages, close_fn);
						}, 250);
					},
				});
			});

			$m.find(".de-result-details-btn").on("click", () => {
				close_fn();
				// small delay so close animation completes before modal opens
				setTimeout(() => this._show_item_edit_modal(item.name), 340);
			});
		};
	}

	// ── Item List View ────────────────────────────────────────────────────────

	_render_item_list(bucket, bucket_name, bucket_icon, color) {
		this._il_ctx = { bucket, bucket_name, bucket_icon, color };
		this._il_filter = "All";
		this._il_items = [];
		this._fetch_item_list();
	}

	_fetch_item_list() {
		if (!this._il_ctx) return;
		this.$content.html(`<div class="de-il-loading"><div class="de-skel de-skel-header" style="margin:32px auto;width:200px;"></div></div>`);
		frappe.call({
			method: "daily_tracker.api.search_items",
			args: { bucket: this._il_ctx.bucket },
			callback: (r) => {
				this._il_items = r.message || [];
				this._render_item_list_view();
			},
		});
	}

	_render_item_list_view() {
		if (!this._il_ctx) return;
		const { bucket, bucket_name, bucket_icon, color } = this._il_ctx;
		const rgb = this._hex_to_rgb(color);
		const all = this._il_items;
		const filter = this._il_filter;

		const counts = { All: all.length };
		for (const s of ["Pending", "In Progress", "Completed", "Skipped"]) {
			counts[s] = all.filter((i) => (i.progress_status || "Pending") === s).length;
		}

		const shown = filter === "All"
			? all
			: all.filter((i) => (i.progress_status || "Pending") === filter);

		const exhausted = counts["Pending"] === 0 && counts["In Progress"] === 0;

		const tab_html = Object.entries(counts).map(([label, n]) => `
			<button class="de-il-tab ${filter === label ? "active" : ""}" data-filter="${label}">
				${label} <span class="de-il-tab-count">${n}</span>
			</button>
		`).join("");

		const rows_html = shown.length
			? shown.map((i) => this._item_row(i)).join("")
			: `<div class="de-il-empty-state">No ${filter !== "All" ? filter.toLowerCase() : ""} items.</div>`;

		this.$content.html(`
			<div class="de-item-list" style="--card-color:${color};--card-rgb:${rgb};">
				<div class="de-il-header">
					<button class="de-icon-btn de-il-back-btn" title="Back to Focus">←</button>
					<span class="de-il-icon">${bucket_icon}</span>
					<span class="de-il-name">${frappe.utils.escape_html(bucket_name)}</span>
					<div class="de-il-header-actions">
						<button class="de-btn de-btn-ghost de-il-add-btn">+ Add</button>
						<button class="de-btn de-btn-primary de-il-pick-btn" ${exhausted ? "disabled" : ""}>
							🎲 Pick
						</button>
					</div>
				</div>
				<div class="de-il-tabs">${tab_html}</div>
				<div class="de-il-rows">${rows_html}</div>
			</div>
		`);

		// Back
		this.$content.find(".de-il-back-btn").on("click", () => {
			this._il_ctx = null;
			this.refresh();
		});

		// Filter tabs
		this.$content.find(".de-il-tab").on("click", (e) => {
			this._il_filter = $(e.currentTarget).data("filter");
			this._render_item_list_view();
		});

		// Pick
		this.$content.find(".de-il-pick-btn").on("click", () => {
			this._do_focus_pick(bucket, color);
		});

		// Add
		this.$content.find(".de-il-add-btn").on("click", () => {
			this._show_bucket_quick_add(bucket, bucket_name, bucket_icon, color, () => {
				this._fetch_item_list();
			});
		});

		// Row click → open item edit modal
		this.$content.find(".de-item-row").on("click", (e) => {
			this._show_item_edit_modal($(e.currentTarget).data("name"));
		});
	}

	_item_row(item) {
		const status = item.progress_status || "Pending";
		const slug = status.toLowerCase().replace(/ /g, "-");
		const ep_info = item.is_series
			? (item.total_episodes
				? `Ep ${item.current_episode || 0} / ${item.total_episodes}`
				: `Ep ${item.current_episode || 0}`)
			: "";
		const meta = [
			item.difficulty ? `${item.difficulty}` : "",
			item.reset_strategy && item.reset_strategy !== "Never Reset" ? item.reset_strategy : "",
			ep_info,
		].filter(Boolean).join("  ·  ");

		return `
			<div class="de-item-row" data-name="${item.name}">
				<span class="de-item-row-dot de-dot-${slug}"></span>
				<div class="de-item-row-body">
					<div class="de-item-row-title">
						${frappe.utils.escape_html(item.title)}
						${item.favorite ? '<span class="de-item-fav">⭐</span>' : ""}
						${item.priority === "High" ? '<span class="de-item-priority-high">↑</span>' : ""}
					</div>
					${meta ? `<div class="de-item-row-meta">${frappe.utils.escape_html(meta)}</div>` : ""}
				</div>
				<span class="de-status-chip de-chip-${slug}">${status}</span>
				<span class="de-item-row-arrow">›</span>
			</div>
		`;
	}

	// ── Item Edit Modal ───────────────────────────────────────────────────────

	_show_item_edit_modal(item_name) {
		const $overlay = $(`<div class="de-overlay"></div>`).appendTo("body");
		const $modal   = $(`
			<div class="de-modal">
				<div class="de-ie-inner">
					<div class="de-ie-header">
						<button class="de-ie-close de-icon-btn" title="Close">←</button>
						<span class="de-ie-heading">Item Details</span>
						<button class="de-ie-fav de-icon-btn" title="Favourite">☆</button>
					</div>
					<div class="de-ie-loading">
						<div class="de-skel de-skel-header" style="margin:24px auto;width:200px;"></div>
					</div>
					<div class="de-ie-body hidden"></div>
					<div class="de-ie-footer hidden">
						<button class="de-ie-archive de-btn de-btn-ghost">Archive</button>
						<button class="de-ie-save de-btn de-btn-primary">💾 Save</button>
					</div>
				</div>
			</div>
		`).appendTo("body");

		const close = (refresh) => {
			$modal.addClass("de-modal--out");
			$overlay.addClass("de-overlay--out");
			setTimeout(() => { $modal.remove(); $overlay.remove(); }, 300);
			if (refresh && this._il_ctx) this._fetch_item_list();
		};

		$overlay.on("click", () => close(false));
		$modal.find(".de-ie-close").on("click", () => close(false));

		frappe.call({
			method: "daily_tracker.api.get_item",
			args: { name: item_name },
			callback: (r) => {
				const item = r.message;
				if (!item) { close(false); return; }

				$modal.find(".de-ie-loading").remove();
				$modal.find(".de-ie-heading").text(item.title || "Item");

				// Favourite button
				const $fav = $modal.find(".de-ie-fav");
				$fav.text(item.favorite ? "⭐" : "☆");
				$fav.on("click", () => {
					item.favorite = item.favorite ? 0 : 1;
					$fav.text(item.favorite ? "⭐" : "☆");
				});

				// Status pills
				const statuses = ["Pending", "In Progress", "Completed", "Skipped"];
				const status_colors = { "Pending": "#fdcb6e", "In Progress": "#0984e3", "Completed": "#00b894", "Skipped": "#b2bec3" };
				const status_pills = statuses.map((s) =>
					`<button class="de-ie-status-pill ${item.progress_status === s ? "active" : ""}" data-status="${s}" style="--sp-color:${status_colors[s]}">${s}</button>`
				).join("");

				// Build body HTML
				const $body = $modal.find(".de-ie-body").removeClass("hidden");
				$body.html(`
					<div class="de-ie-status-row">${status_pills}</div>

					<div class="de-ie-field de-ie-field-full">
						<label class="de-ie-label">Title</label>
						<input class="de-ie-input de-ie-title" value="${frappe.utils.escape_html(item.title || "")}" />
					</div>

					<div class="de-ie-field de-ie-field-full">
						<label class="de-ie-label">Description</label>
						<textarea class="de-ie-input de-ie-desc" rows="3">${frappe.utils.escape_html(item.description || "")}</textarea>
					</div>

					<div class="de-ie-row2">
						<div class="de-ie-field">
							<label class="de-ie-label">URL</label>
							<input class="de-ie-input de-ie-url" value="${frappe.utils.escape_html(item.url || "")}" placeholder="https://…" />
						</div>
						<div class="de-ie-field">
							<label class="de-ie-label">Duration</label>
							<input class="de-ie-input de-ie-duration" value="${frappe.utils.escape_html(item.duration || "")}" placeholder="e.g. 2h, 3 seasons" />
						</div>
					</div>

					<div class="de-ie-row3">
						<div class="de-ie-field">
							<label class="de-ie-label">Difficulty</label>
							<select class="de-ie-input de-ie-difficulty">
								${["", "Easy", "Medium", "Hard"].map((v) =>
									`<option value="${v}" ${item.difficulty === v ? "selected" : ""}>${v || "—"}</option>`
								).join("")}
							</select>
						</div>
						<div class="de-ie-field">
							<label class="de-ie-label">Priority</label>
							<select class="de-ie-input de-ie-priority">
								${["", "Low", "Medium", "High"].map((v) =>
									`<option value="${v}" ${item.priority === v ? "selected" : ""}>${v || "—"}</option>`
								).join("")}
							</select>
						</div>
						<div class="de-ie-field">
							<label class="de-ie-label">Weight</label>
							<input class="de-ie-input de-ie-weight" type="number" min="1" max="10" value="${item.weight || 1}" />
						</div>
					</div>

					<div class="de-ie-field de-ie-field-full">
						<label class="de-ie-label">Tags</label>
						<input class="de-ie-input de-ie-tags" value="${frappe.utils.escape_html(item.tags || "")}" placeholder="comma-separated" />
					</div>

					<div class="de-ie-field de-ie-field-full">
						<label class="de-ie-label">Reset Strategy</label>
						<select class="de-ie-input de-ie-reset">
							${["Never Reset", "Weekly Carry Forward", "Monthly Carry Forward", "Repeat Forever"].map((v) =>
								`<option value="${v}" ${item.reset_strategy === v ? "selected" : ""}>${v}</option>`
							).join("")}
						</select>
					</div>

					<div class="de-ie-field de-ie-field-full">
						<label class="de-ie-label">
							<input type="checkbox" class="de-ie-is-series" ${item.is_series ? "checked" : ""} />
							Is Series / Ongoing
						</label>
						<div class="de-ie-series-extra ${item.is_series ? "" : "hidden"}">
							<input class="de-ie-input de-ie-total-ep" type="number" min="0"
								value="${item.total_episodes || 0}" placeholder="Total episodes (0 = unlimited)" />
						</div>
					</div>

					<div class="de-ie-field de-ie-field-full">
						<label class="de-ie-label">Notes</label>
						<textarea class="de-ie-input de-ie-notes" rows="3" placeholder="Personal notes about this item…">${frappe.utils.escape_html(item.notes || "")}</textarea>
					</div>
				`);

				// Status pill click
				$body.find(".de-ie-status-pill").on("click", (e) => {
					$body.find(".de-ie-status-pill").removeClass("active");
					$(e.currentTarget).addClass("active");
					item.progress_status = $(e.currentTarget).data("status");
				});

				// Series toggle
				$body.find(".de-ie-is-series").on("change", (e) => {
					$body.find(".de-ie-series-extra").toggleClass("hidden", !e.currentTarget.checked);
				});

				$modal.find(".de-ie-footer").removeClass("hidden");

				// Archive button
				$modal.find(".de-ie-archive").on("click", () => {
					item.is_archived = item.is_archived ? 0 : 1;
					$modal.find(".de-ie-archive").text(item.is_archived ? "Unarchive" : "Archive");
				});

				// Save
				$modal.find(".de-ie-save").on("click", () => {
					const data = {
						title:           $body.find(".de-ie-title").val().trim(),
						description:     $body.find(".de-ie-desc").val().trim(),
						url:             $body.find(".de-ie-url").val().trim(),
						duration:        $body.find(".de-ie-duration").val().trim(),
						difficulty:      $body.find(".de-ie-difficulty").val(),
						priority:        $body.find(".de-ie-priority").val(),
						weight:          parseInt($body.find(".de-ie-weight").val()) || 1,
						tags:            $body.find(".de-ie-tags").val().trim(),
						reset_strategy:  $body.find(".de-ie-reset").val(),
						progress_status: item.progress_status,
						is_series:       $body.find(".de-ie-is-series").prop("checked") ? 1 : 0,
						total_episodes:  parseInt($body.find(".de-ie-total-ep").val()) || 0,
						notes:           $body.find(".de-ie-notes").val().trim(),
						favorite:        item.favorite,
						is_archived:     item.is_archived,
					};
					if (!data.title) {
						frappe.show_alert({ message: "Title is required", indicator: "orange" }, 2);
						return;
					}
					$modal.find(".de-ie-save").prop("disabled", true).text("Saving…");
					frappe.call({
						method: "daily_tracker.api.save_item",
						args: { name: item_name, data },
						callback: () => {
							frappe.show_alert({ message: `✔ "${data.title}" saved`, indicator: "green" }, 3);
							close(true);
						},
					});
				});
			},
		});
	}

	// ── Per-bucket Quick Add ─────────────────────────────────────────────────

	_show_bucket_quick_add(bucket, bucket_name, area_icon, color, on_add) {
		const d = new frappe.ui.Dialog({
			title: `${area_icon || "+"} Add to ${bucket_name}`,
			fields: [
				{
					label: __("Title"),
					fieldname: "title",
					fieldtype: "Data",
					reqd: 1,
					placeholder: __("Type and press Add…"),
				},
			],
			primary_action_label: __("Add"),
			primary_action: (vals) => {
				const title = (vals.title || "").trim();
				if (!title) return;
				frappe.call({
					method: "daily_tracker.api.quick_add_item",
					args: { bucket, title },
					callback: (r) => {
						frappe.show_alert({
							message: `✔ "${r.message.title}" added to ${bucket_name}`,
							indicator: "green",
						}, 3);
						d.set_value("title", "");
						setTimeout(() => d.get_field("title").$input.focus(), 80);

						// Bump "N left" counter on the card if visible in Focus view
						const $card = this.$content.find(
							`.de-inline-add-btn[data-bucket="${bucket}"]`
						).closest(".de-focus-card");
						if ($card.length) {
							const $rem = $card.find(".de-focus-remaining");
							const cur = parseInt($rem.text()) || 0;
							$rem.text(`${cur + 1} left`).removeClass("empty");
						}

						if (on_add) on_add();
					},
				});
			},
		});

		// Tint the dialog header to match the bucket colour
		d.show();
		if (color) {
			const rgb = this._hex_to_rgb(color);
			d.$wrapper.find(".modal-header").css({
				"border-bottom-color": `rgba(${rgb},0.3)`,
			});
		}
		setTimeout(() => d.get_field("title").$input.focus(), 150);
	}

	// ── Search Dialog ─────────────────────────────────────────────────────────

	_show_search_dialog() {
		const area_opts = ["", ...this.data.map((a) => a.area)];
		const d = new frappe.ui.Dialog({
			title: __("Search Items"),
			size: "large",
			fields: [
				{ label: __("Keyword"), fieldname: "query", fieldtype: "Data", placeholder: "Title, description, tags…" },
				{ label: __("Area"), fieldname: "area", fieldtype: "Select", options: area_opts.join("\n") },
				{ label: __("Difficulty"), fieldname: "difficulty", fieldtype: "Select", options: "\nEasy\nMedium\nHard" },
				{ label: __("Progress"), fieldname: "progress_status", fieldtype: "Select", options: "\nPending\nIn Progress\nCompleted\nSkipped" },
				{
					fieldtype: "HTML", fieldname: "results_html",
					options: `<div class="de-search-results"><p class="text-muted" style="padding:12px">Press Search to find items.</p></div>`,
				},
			],
			primary_action_label: __("Search"),
			primary_action: (vals) => {
				frappe.call({
					method: "daily_tracker.api.search_items",
					args: {
						query: vals.query || "",
						area: vals.area || "",
						difficulty: vals.difficulty || "",
						progress_status: vals.progress_status || "",
					},
					callback: (r) => {
						const items = r.message || [];
						const html = items.length
							? items.map((i) => `
								<div class="de-search-row" data-item-name="${i.name}">
									<div class="de-search-row-title">${frappe.utils.escape_html(i.title)} ${i.favorite ? "⭐" : ""}</div>
									<div class="de-search-row-meta">
										${frappe.utils.escape_html(i.bucket)}
										${i.progress_status ? ` · ${i.progress_status}` : ""}
										${i.difficulty ? ` · ${i.difficulty}` : ""}
										${i.tags ? ` · 🏷 ${frappe.utils.escape_html(i.tags)}` : ""}
									</div>
								</div>`).join("")
							: `<p class="text-muted" style="padding:12px">No items found.</p>`;
						const $res = $(`<div class="de-search-results">${html}</div>`);
						$res.find(".de-search-row").on("click", (ev) => {
							const name = $(ev.currentTarget).data("item-name");
							d.hide();
							this._show_item_edit_modal(name);
						});
						d.fields_dict.results_html.$wrapper.html($res);
					},
				});
			},
		});
		d.show();
	}

	// ── Import Dialog ─────────────────────────────────────────────────────────

	_show_import_dialog() {
		frappe.call({
			method: "daily_tracker.api.get_all_buckets",
			callback: (r) => {
				const buckets = r.message || [];
				const d = new frappe.ui.Dialog({
					title: __("Import Items from CSV"),
					fields: [
						{
							label: __("Bucket"), fieldname: "bucket", fieldtype: "Select", reqd: 1,
							options: buckets.map((b) => b.name).join("\n"),
						},
						{
							fieldtype: "HTML",
							options: `<p class="text-muted" style="margin:8px 0">Columns: <code>title, description, url, duration, difficulty, tags, weight, reset_strategy</code></p>`,
						},
						{ label: __("CSV Data"), fieldname: "csv_data", fieldtype: "Code", reqd: 1, options: "CSV" },
					],
					primary_action_label: __("Import"),
					primary_action: (vals) => {
						frappe.call({
							method: "daily_tracker.api.import_items_csv",
							args: { bucket: vals.bucket, csv_data: vals.csv_data },
							callback: (r) => {
								const res = r.message;
								if (res.errors?.length) {
									frappe.msgprint(`Imported ${res.created}. Errors:<br>${res.errors.join("<br>")}`);
								} else {
									frappe.show_alert({ message: `✔ Imported ${res.created} items`, indicator: "green" }, 4);
								}
								d.hide();
								this.refresh();
							},
						});
					},
				});
				d.show();
			},
		});
	}

	// ── Today Panel ──────────────────────────────────────────────────────────

	_fetch_today_panel() {
		frappe.call({
			method: "daily_tracker.api.get_today_log",
			callback: (r) => {
				this._tp_entries = r.message || [];
				this._render_today_panel();
			},
		});
	}

	_render_today_panel() {
		const entries = this._tp_entries || [];
		const rows = entries.map((e) => this._tp_entry_html(e)).join("");
		this.$todayPanel.find(".de-tp-list").html(
			rows || `<p class="de-tp-empty">Nothing added yet — type above and press Enter.</p>`
		);
		this._tp_update_heading();
		this._tp_rebind();
	}

	_tp_entry_html(e) {
		const done = e.status === "Done";
		const CAT_ICONS = { Task: "✅", Movie: "🎬", Series: "📺", Book: "📚", Other: "📌" };
		return `
			<div class="de-tp-item ${done ? "done" : ""}" data-name="${e.name}">
				<button class="de-tp-check ${done ? "checked" : ""}" data-name="${e.name}">${done ? "✓" : ""}</button>
				<span class="de-tp-cat-icon">${CAT_ICONS[e.category] || "📌"}</span>
				<span class="de-tp-item-title">${frappe.utils.escape_html(e.title)}</span>
				<button class="de-tp-del" data-name="${e.name}" title="Remove">✕</button>
			</div>
		`;
	}

	_tp_rebind() {
		this.$todayPanel.find(".de-tp-check").off("click").on("click", (e) => {
			const $btn = $(e.currentTarget);
			const name = $btn.data("name");
			const done = !$btn.hasClass("checked");
			frappe.call({
				method: "daily_tracker.api.toggle_log_entry",
				args: { name, done: done ? 1 : 0 },
				callback: () => {
					$btn.toggleClass("checked", done).text(done ? "✓" : "");
					$btn.closest(".de-tp-item").toggleClass("done", done);
					const entry = (this._tp_entries || []).find((x) => x.name === name);
					if (entry) entry.status = done ? "Done" : "Planned";
					this._tp_update_heading();
				},
			});
		});

		this.$todayPanel.find(".de-tp-del").off("click").on("click", (e) => {
			const name = $(e.currentTarget).data("name");
			frappe.call({
				method: "daily_tracker.api.delete_log_entry",
				args: { name },
				callback: () => {
					this.$todayPanel.find(`.de-tp-item[data-name="${name}"]`).remove();
					this._tp_entries = (this._tp_entries || []).filter((x) => x.name !== name);
					this._tp_update_heading();
					if (!this._tp_entries.length) {
						this.$todayPanel.find(".de-tp-list").html(
							`<p class="de-tp-empty">Nothing added yet — type above and press Enter.</p>`
						);
					}
				},
			});
		});
	}

	_tp_update_heading() {
		const entries = this._tp_entries || [];
		const done = entries.filter((e) => e.status === "Done").length;
		const total = entries.length;
		const label = total
			? `📝 Today  <span class="de-tp-count">${done}/${total}</span>`
			: "📝 Today";
		this.$todayPanel.find(".de-tp-heading").html(label);
	}

	// ── Timetable ─────────────────────────────────────────────────────────────

	_get_monday(d) {
		const date = new Date(d);
		const day = date.getDay();            // 0=Sun … 6=Sat
		date.setDate(date.getDate() - (day === 0 ? 6 : day - 1));
		date.setHours(0, 0, 0, 0);
		return date;
	}

	_date_str(d) {
		const y = d.getFullYear();
		const m = String(d.getMonth() + 1).padStart(2, "0");
		const day = String(d.getDate()).padStart(2, "0");
		return `${y}-${m}-${day}`;
	}

	_month_short(d) {
		return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][d.getMonth()];
	}

	_cat_icon(cat) {
		return { Task: "✅", Movie: "🎬", Series: "📺", Book: "📚", Other: "📌" }[cat] || "📌";
	}

	_fetch_timetable() {
		this.$content.html(`
			<div class="de-skeleton-wrap">
				<div class="de-skel de-skel-header" style="width:260px;margin-bottom:20px;"></div>
				<div class="de-skel-cards">
					${[...Array(7)].map(() => `<div class="de-skel de-skel-card" style="flex:1;height:200px;min-width:110px;"></div>`).join("")}
				</div>
			</div>
		`);
		frappe.call({
			method: "daily_tracker.api.get_week_log",
			args: { week_start: this._date_str(this._tw_start) },
			callback: (r) => {
				const msg = r.message || {};
				this._tt_entries = msg.entries || [];
				this._tt_streak  = msg.streak  || 0;
				this._render_timetable_view();
			},
		});
	}

	_render_timetable_view() {
		const start    = this._tw_start || this._get_monday(new Date());
		const today_s  = frappe.datetime.get_today();
		const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

		// Build a Date object for each of the 7 days
		const days = DAY_NAMES.map((_, i) => {
			const d = new Date(start);
			d.setDate(d.getDate() + i);
			return d;
		});

		// Index entries by date string
		const by_date = {};
		(this._tt_entries || []).forEach((e) => {
			(by_date[e.date] = by_date[e.date] || []).push(e);
		});

		// Week label
		const end = days[6];
		const week_label = `${DAY_NAMES[0]} ${start.getDate()} ${this._month_short(start)} – ${DAY_NAMES[6]} ${end.getDate()} ${this._month_short(end)}, ${start.getFullYear()}`;
		const is_this_week = today_s >= this._date_str(days[0]) && today_s <= this._date_str(days[6]);

		// Day columns HTML
		const cols_html = days.map((d, i) => {
			const ds = this._date_str(d);
			const is_today = ds === today_s;
			const entries  = by_date[ds] || [];
			const done_n   = entries.filter((e) => e.status === "Done").length;

			const entries_html = entries.map((e) => this._tt_entry_html(e)).join("");
			const chip = entries.length
				? `<span class="de-tt-chip ${done_n === entries.length ? "full" : ""}">${done_n}/${entries.length}</span>`
				: "";
			const day_label = `${DAY_NAMES[i]} ${d.getDate()} ${this._month_short(d)}`;

			return `
				<div class="de-tt-col ${is_today ? "de-tt-col-today" : ""}" data-date="${ds}">
					<div class="de-tt-col-head de-tt-col-head-click" data-date="${ds}" data-label="${day_label}" title="Click to open full day view">
						<span class="de-tt-day-name">${DAY_NAMES[i]}</span>
						<span class="de-tt-day-num">${d.getDate()}</span>
						${chip}
					</div>
					<div class="de-tt-entries" data-date="${ds}">${entries_html}</div>
					<div class="de-tt-add-wrap" data-date="${ds}">
						<button class="de-tt-add-btn" data-date="${ds}" data-label="${day_label}">+ Add</button>
					</div>
				</div>
			`;
		}).join("");

		// Summary
		const total_entries = (this._tt_entries || []).length;
		const total_done    = (this._tt_entries || []).filter((e) => e.status === "Done").length;
		const pct           = total_entries ? Math.round((total_done / total_entries) * 100) : 0;

		this.$content.html(`
			<div class="de-timetable">
				<div class="de-tt-nav">
					<button class="de-icon-btn de-tt-prev">←</button>
					<span class="de-tt-week-label">${week_label}</span>
					${!is_this_week ? `<button class="de-btn de-btn-ghost de-tt-go-today">Today</button>` : ""}
					<button class="de-icon-btn de-tt-next">→</button>
				</div>
				<div class="de-tt-grid">${cols_html}</div>
				<div class="de-tt-summary">
					<span class="de-tt-sum-item">📋 ${total_entries} planned</span>
					<span class="de-tt-sum-item done">✅ ${total_done} done</span>
					${total_entries ? `
						<span class="de-tt-sum-item">
							<span class="de-tt-bar-wrap"><span class="de-tt-bar-fill" style="width:${pct}%"></span></span>
							${pct}%
						</span>` : ""}
					${this._tt_streak ? `<span class="de-tt-sum-item streak">🔥 ${this._tt_streak}-day streak</span>` : ""}
				</div>
			</div>
		`);

		this._bind_timetable_events();
	}

	_tt_entry_html(e) {
		const done = e.status === "Done";
		return `
			<div class="de-tt-entry ${done ? "done" : ""}" data-name="${e.name}">
				<button class="de-tt-check ${done ? "checked" : ""}" data-name="${e.name}">${done ? "✓" : ""}</button>
				<span class="de-tt-entry-icon">${this._cat_icon(e.category)}</span>
				<span class="de-tt-entry-title">${frappe.utils.escape_html(e.title)}</span>
				<button class="de-tt-del" data-name="${e.name}" title="Remove">✕</button>
			</div>
		`;
	}

	_bind_timetable_events() {
		const $tt = this.$content.find(".de-timetable");

		// Week navigation
		$tt.find(".de-tt-prev").on("click", () => {
			this._tw_start = new Date(this._tw_start);
			this._tw_start.setDate(this._tw_start.getDate() - 7);
			this._fetch_timetable();
		});
		$tt.find(".de-tt-next").on("click", () => {
			this._tw_start = new Date(this._tw_start);
			this._tw_start.setDate(this._tw_start.getDate() + 7);
			this._fetch_timetable();
		});
		$tt.find(".de-tt-go-today").on("click", () => {
			this._tw_start = this._get_monday(new Date());
			this._fetch_timetable();
		});

		// Click column header → day detail view
		$tt.find(".de-tt-col-head-click").on("click", (e) => {
			const $h = $(e.currentTarget);
			this._show_day_detail_modal($h.data("date"), $h.data("label") || $h.data("date"));
		});

		// Open day-add modal
		$tt.find(".de-tt-add-btn").on("click", (e) => {
			const $btn = $(e.currentTarget);
			this._show_day_add_modal($btn.data("date"), $btn.data("label") || $btn.data("date"));
		});

		this._tt_rebind_entries($tt);
	}

	_show_day_detail_modal(date, date_label) {
		const CAT_ICONS = { Task: "✅", Movie: "🎬", Series: "📺", Book: "📚", Other: "📌" };

		// Entries for this date from the cached timetable data
		const entries = (this._tt_entries || []).filter((e) => e.date === date);

		const group_order = ["In Progress", "Planned", "Done", "Skipped"];
		const group_labels = { "In Progress": "🔵 In Progress", Planned: "🟡 Planned", Done: "✅ Done", Skipped: "⏭ Skipped" };

		const build_html = (entries_list) => {
			if (!entries_list.length) {
				return `<div class="de-dd-empty">No tasks for this day yet. <br>Use <strong>+ Add</strong> to plan your day.</div>`;
			}
			const grouped = {};
			entries_list.forEach((e) => {
				const g = e.status || "Planned";
				(grouped[g] = grouped[g] || []).push(e);
			});
			return group_order
				.filter((g) => grouped[g] && grouped[g].length)
				.map((g) => `
					<div class="de-dd-group">
						<div class="de-dd-group-label">${group_labels[g]}</div>
						${grouped[g].map((e) => `
							<div class="de-dd-entry ${e.status === "Done" ? "done" : ""}" data-name="${e.name}">
								<button class="de-dd-check ${e.status === "Done" ? "checked" : ""}" data-name="${e.name}">
									${e.status === "Done" ? "✓" : ""}
								</button>
								<span class="de-dd-cat-icon">${CAT_ICONS[e.category] || "📌"}</span>
								<span class="de-dd-title">${frappe.utils.escape_html(e.title)}</span>
								<button class="de-dd-del" data-name="${e.name}" title="Remove">✕</button>
							</div>
						`).join("")}
					</div>
				`).join("");
		};

		const $overlay = $(`<div class="de-overlay"></div>`).appendTo("body");
		const $modal   = $(`
			<div class="de-modal">
				<div class="de-dd-inner">
					<div class="de-dd-header">
						<div class="de-dd-header-left">
							<span class="de-dd-title-text">📅 ${frappe.utils.escape_html(date_label)}</span>
							<span class="de-dd-count"></span>
						</div>
						<div class="de-dd-header-right">
							<button class="de-dd-add-btn de-btn de-btn-primary">+ Add</button>
							<button class="de-dd-close de-icon-btn">✕</button>
						</div>
					</div>
					<div class="de-dd-body">
						<div class="de-dd-list">${build_html(entries)}</div>
					</div>
				</div>
			</div>
		`).appendTo("body");

		// Local copy of entries so we can mutate it for live updates
		const local_entries = [...entries];

		const update_count = () => {
			const done = local_entries.filter((e) => e.status === "Done").length;
			const total = local_entries.length;
			const $count = $modal.find(".de-dd-count");
			$count.text(total ? `${done}/${total} done` : "");
			$count.toggleClass("all-done", total > 0 && done === total);
		};

		const re_render = () => {
			$modal.find(".de-dd-list").html(build_html(local_entries));
			update_count();
			bind_entry_events();
		};

		const bind_entry_events = () => {
			// Checkbox toggle
			$modal.find(".de-dd-check").on("click", (e) => {
				const $btn  = $(e.currentTarget);
				const name  = $btn.data("name");
				const is_done = !$btn.hasClass("checked");
				frappe.call({
					method: "daily_tracker.api.toggle_log_entry",
					args: { name, done: is_done ? 1 : 0 },
					callback: () => {
						const entry = local_entries.find((x) => x.name === name);
						if (entry) entry.status = is_done ? "Done" : "Planned";
						// Also update the timetable grid behind the modal
						const tgt = (this._tt_entries || []).find((x) => x.name === name);
						if (tgt) tgt.status = is_done ? "Done" : "Planned";
						const $tt = this.$content.find(".de-timetable");
						this._tt_update_chip($tt, date);
						this._tt_update_summary($tt);
						re_render();
					},
				});
			});

			// Delete
			$modal.find(".de-dd-del").on("click", (e) => {
				const name = $(e.currentTarget).data("name");
				frappe.call({
					method: "daily_tracker.api.delete_log_entry",
					args: { name },
					callback: () => {
						const idx = local_entries.findIndex((x) => x.name === name);
						if (idx >= 0) local_entries.splice(idx, 1);
						this._tt_entries = (this._tt_entries || []).filter((x) => x.name !== name);
						const $tt = this.$content.find(".de-timetable");
						$tt.find(`.de-tt-entry[data-name="${name}"]`).remove();
						this._tt_update_chip($tt, date);
						this._tt_update_summary($tt);
						re_render();
					},
				});
			});
		};

		update_count();
		bind_entry_events();

		// Animate in
		requestAnimationFrame(() => {
			$overlay.addClass("de-overlay--in");
			$modal.addClass("de-modal--in");
		});

		const close = () => {
			$modal.addClass("de-modal--out");
			$overlay.addClass("de-overlay--out");
			setTimeout(() => { $modal.remove(); $overlay.remove(); }, 300);
		};

		$overlay.on("click", close);
		$modal.find(".de-dd-close").on("click", close);

		// + Add button opens the add modal; on success re-render the detail list
		$modal.find(".de-dd-add-btn").on("click", () => {
			this._show_day_add_modal(date, date_label);
			// Poll for new entries added via the add modal
			const check_interval = setInterval(() => {
				const new_entries = (this._tt_entries || []).filter((e) => e.date === date);
				if (new_entries.length !== local_entries.length) {
					local_entries.length = 0;
					new_entries.forEach((e) => local_entries.push(e));
					re_render();
				}
			}, 800);
			// Stop polling after 30 seconds
			setTimeout(() => clearInterval(check_interval), 30000);
			// Also stop when modal closes
			$modal.one("remove", () => clearInterval(check_interval));
		});
	}

	_show_day_add_modal(date, date_label) {
		const CAT_ICONS = { Task: "✅", Movie: "🎬", Series: "📺", Book: "📚", Other: "📌" };
		const CATS = ["Task", "Movie", "Series", "Book", "Other"];
		let selected_cat = "Task";

		// Flatten all buckets from cached dashboard data
		const all_buckets = [];
		(this.data || []).forEach((area) => {
			(area.buckets || []).forEach((b) => {
				all_buckets.push({ ...b, area_name: area.area_name });
			});
		});

		const cat_pills = CATS.map((c) =>
			`<button class="de-dm-cat-pill ${c === "Task" ? "active" : ""}" data-cat="${c}">${CAT_ICONS[c]} ${c}</button>`
		).join("");

		const bucket_cards_html = all_buckets.map((b) => {
			const rgb = this._hex_to_rgb(b.color);
			const rem = b.remaining || 0;
			return `
				<div class="de-dm-bucket" style="--card-rgb:${rgb}">
					<div class="de-dm-b-glow"></div>
					<span class="de-dm-b-icon">${b.icon || "📦"}</span>
					<span class="de-dm-b-name">${frappe.utils.escape_html(b.bucket_name)}</span>
					<span class="de-dm-b-rem ${rem === 0 ? "empty" : ""}">${rem === 0 ? "Empty" : rem + " left"}</span>
					<div class="de-dm-b-actions">
						<button class="de-dm-pick-btn de-btn de-btn-primary"
							data-bucket="${b.bucket}"
							${rem === 0 ? "disabled" : ""}>🎲 Pick</button>
						<button class="de-dm-select-btn de-btn de-btn-ghost"
							data-bucket="${b.bucket}"
							data-bucket-name="${frappe.utils.escape_html(b.bucket_name)}"
							data-bucket-icon="${b.icon || "📦"}">📋 Select</button>
					</div>
				</div>
			`;
		}).join("");

		const $overlay = $(`<div class="de-overlay"></div>`).appendTo("body");
		const $modal = $(`
			<div class="de-modal">
				<div class="de-dm-inner">
					<div class="de-dm-header">
						<button class="de-dm-sel-back de-icon-btn hidden" title="Back">←</button>
						<span class="de-dm-title">📅 ${frappe.utils.escape_html(date_label)}</span>
						<button class="de-dm-close de-icon-btn">✕</button>
					</div>
					<div class="de-dm-body de-dm-view-buckets">
						${all_buckets.length > 0 ? `
						<div class="de-dm-section">
							<div class="de-dm-section-title">Choose a bucket</div>
							<div class="de-dm-bucket-grid">${bucket_cards_html}</div>
						</div>` : `<p class="de-dm-no-buckets">Switch to Focus or Semi-Random mode first to load bucket data, then come back.</p>`}
						<div class="de-dm-section">
							<div class="de-dm-section-title">✏️ Custom Task</div>
							<div class="de-dm-cat-pills">${cat_pills}</div>
							<div class="de-dm-task-row">
								<input class="de-dm-task-input" placeholder="What are you planning?" autocomplete="off" />
								<button class="de-dm-add-task-btn de-btn de-btn-primary">+ Add</button>
							</div>
						</div>
						<div class="de-dm-added hidden">
							<div class="de-dm-section-title">✓ Added</div>
							<div class="de-dm-added-list"></div>
						</div>
					</div>
					<div class="de-dm-body de-dm-view-select hidden">
						<div class="de-dm-sel-search-wrap">
							<input class="de-dm-sel-search" placeholder="Search items…" autocomplete="off" />
						</div>
						<div class="de-dm-sel-list"></div>
					</div>
				</div>
			</div>
		`).appendTo("body");

		// Animate in
		requestAnimationFrame(() => {
			$overlay.addClass("de-overlay--in");
			$modal.addClass("de-modal--in");
		});

		const close = () => {
			$modal.addClass("de-modal--out");
			$overlay.addClass("de-overlay--out");
			setTimeout(() => { $modal.remove(); $overlay.remove(); }, 300);
		};

		$overlay.on("click", close);
		$modal.find(".de-dm-close").on("click", close);

		// Append entry to timetable column + show in Added list
		const on_entry_added = (entry) => {
			this._tt_entries.push(entry);
			const $tt = this.$content.find(".de-timetable");
			$tt.find(`.de-tt-entries[data-date="${date}"]`).append(this._tt_entry_html(entry));
			this._tt_rebind_entries($tt);
			this._tt_update_chip($tt, date);
			this._tt_update_summary($tt);

			const icon = CAT_ICONS[entry.category] || "📌";
			$modal.find(".de-dm-added").removeClass("hidden");
			$modal.find(".de-dm-added-list").prepend(
				`<div class="de-dm-added-item">${icon} ${frappe.utils.escape_html(entry.title)}</div>`
			);
		};

		// ── Bucket view: category pill selection ─────────────────────────────
		$modal.find(".de-dm-cat-pill").on("click", (e) => {
			$modal.find(".de-dm-cat-pill").removeClass("active");
			$(e.currentTarget).addClass("active");
			selected_cat = $(e.currentTarget).data("cat");
		});

		// ── Bucket view: 🎲 Pick ──────────────────────────────────────────────
		$modal.find(".de-dm-pick-btn").on("click", (e) => {
			const $btn = $(e.currentTarget);
			const bucket = $btn.data("bucket");
			$btn.prop("disabled", true).text("⏳");
			frappe.call({
				method: "daily_tracker.api.plan_item_for_day",
				args: { bucket, date },
				callback: (r) => {
					const res = r.message;
					if (!res || !res.success) {
						frappe.show_alert({ message: (res && res.message) || "Nothing available", indicator: "orange" }, 3);
						$btn.prop("disabled", false).text("🎲 Pick");
						return;
					}
					on_entry_added(res.entry);
					$btn.prop("disabled", false).text("🎲 Pick");
				},
			});
		});

		// ── Bucket view: 📋 Select — open inline item search ─────────────────
		let _sel_items_cache = [];
		const show_bucket_select = (bucket, bucket_name, bucket_icon) => {
			$modal.find(".de-dm-view-buckets").addClass("hidden");
			$modal.find(".de-dm-view-select").removeClass("hidden");
			$modal.find(".de-dm-sel-back").removeClass("hidden");
			$modal.find(".de-dm-title").text(`${bucket_icon} ${bucket_name}`);
			const $list = $modal.find(".de-dm-sel-list");
			$list.html(`<div class="de-dm-sel-loading">Loading…</div>`);
			$modal.find(".de-dm-sel-search").val("").focus();

			frappe.call({
				method: "daily_tracker.api.search_items",
				args: { bucket },
				callback: (r) => {
					_sel_items_cache = r.message || [];
					render_sel_list(_sel_items_cache);
				},
			});
		};

		const render_sel_list = (items) => {
			const $list = $modal.find(".de-dm-sel-list");
			if (!items.length) {
				$list.html(`<div class="de-dm-sel-empty">No items found.</div>`);
				return;
			}
			const status_icon = { Pending: "🟡", "In Progress": "🔵", Completed: "✅", Skipped: "⏭" };
			$list.html(items.map((item) => `
				<div class="de-dm-sel-item" data-name="${item.name}">
					<span class="de-dm-sel-status">${status_icon[item.progress_status || "Pending"] || "🟡"}</span>
					<div class="de-dm-sel-info">
						<span class="de-dm-sel-title">${frappe.utils.escape_html(item.title)}</span>
						${item.is_series && item.total_episodes
							? `<span class="de-dm-sel-ep">Ep ${item.current_episode || 0} / ${item.total_episodes}</span>`
							: ""}
					</div>
					<button class="de-dm-sel-add de-btn de-btn-primary" data-name="${item.name}">+ Add</button>
				</div>
			`).join(""));
			// Bind Add buttons
			$list.find(".de-dm-sel-add").on("click", (e) => {
				e.stopPropagation();
				const $btn = $(e.currentTarget);
				$btn.prop("disabled", true).text("⏳");
				frappe.call({
					method: "daily_tracker.api.add_item_to_day",
					args: { item_name: $btn.data("name"), date },
					callback: (r) => {
						on_entry_added(r.message);
						$btn.prop("disabled", false).text("✓ Added");
					},
				});
			});
		};

		$modal.find(".de-dm-select-btn").on("click", (e) => {
			const $btn = $(e.currentTarget);
			show_bucket_select($btn.data("bucket"), $btn.data("bucket-name"), $btn.data("bucket-icon"));
		});

		// Back from item select → return to bucket grid
		$modal.find(".de-dm-sel-back").on("click", () => {
			$modal.find(".de-dm-view-select").addClass("hidden");
			$modal.find(".de-dm-view-buckets").removeClass("hidden");
			$modal.find(".de-dm-sel-back").addClass("hidden");
			$modal.find(".de-dm-title").text(`📅 ${date_label}`);
		});

		// Live search within item list
		$modal.find(".de-dm-sel-search").on("input", (e) => {
			const q = $(e.currentTarget).val().trim().toLowerCase();
			const filtered = q
				? _sel_items_cache.filter((i) => i.title.toLowerCase().includes(q))
				: _sel_items_cache;
			render_sel_list(filtered);
		});

		// Custom task submit
		const submit_task = () => {
			const $input = $modal.find(".de-dm-task-input");
			const title = $input.val().trim();
			if (!title) return;
			$input.prop("disabled", true);
			frappe.call({
				method: "daily_tracker.api.add_log_entry",
				args: { date, category: selected_cat, title },
				callback: (r) => {
					$input.val("").prop("disabled", false).focus();
					on_entry_added(r.message);
				},
			});
		};

		$modal.find(".de-dm-task-input").on("keydown", (e) => {
			if (e.key === "Enter") submit_task();
			if (e.key === "Escape") close();
		});
		$modal.find(".de-dm-add-task-btn").on("click", submit_task);

		setTimeout(() => $modal.find(".de-dm-task-input").focus(), 120);
	}

	_tt_rebind_entries($tt) {
		// Checkbox toggle
		$tt.find(".de-tt-check").off("click").on("click", (e) => {
			const $btn  = $(e.currentTarget);
			const name  = $btn.data("name");
			const done  = !$btn.hasClass("checked");

			frappe.call({
				method: "daily_tracker.api.toggle_log_entry",
				args: { name, done: done ? 1 : 0 },
				callback: () => {
					$btn.toggleClass("checked", done).text(done ? "✓" : "");
					const $row = $btn.closest(".de-tt-entry");
					$row.toggleClass("done", done);
					const entry = this._tt_entries.find((x) => x.name === name);
					if (entry) entry.status = done ? "Done" : "Planned";
					this._tt_update_chip($tt, $row.closest(".de-tt-col").data("date"));
					this._tt_update_summary($tt);
				},
			});
		});

		// Delete entry
		$tt.find(".de-tt-del").off("click").on("click", (e) => {
			e.stopPropagation();
			const name = $(e.currentTarget).data("name");
			frappe.call({
				method: "daily_tracker.api.delete_log_entry",
				args: { name },
				callback: () => {
					const $row = $tt.find(`.de-tt-entry[data-name="${name}"]`);
					const ds   = $row.closest(".de-tt-col").data("date");
					$row.remove();
					this._tt_entries = this._tt_entries.filter((x) => x.name !== name);
					this._tt_update_chip($tt, ds);
					this._tt_update_summary($tt);
				},
			});
		});
	}

	_tt_update_chip($tt, ds) {
		const $col   = $tt.find(`.de-tt-col[data-date="${ds}"]`);
		const total  = $col.find(".de-tt-entry").length;
		const done   = $col.find(".de-tt-entry.done").length;
		const $chip  = $col.find(".de-tt-chip");
		if (total === 0) {
			$chip.remove();
		} else if ($chip.length) {
			$chip.text(`${done}/${total}`).toggleClass("full", done === total);
		} else {
			$col.find(".de-tt-col-head").append(
				`<span class="de-tt-chip ${done === total ? "full" : ""}">${done}/${total}</span>`
			);
		}
	}

	_tt_update_summary($tt) {
		const total = $tt.find(".de-tt-entry").length;
		const done  = $tt.find(".de-tt-entry.done").length;
		const pct   = total ? Math.round((done / total) * 100) : 0;
		$tt.find(".de-tt-sum-item:not(.done):not(.streak)").first().text(`📋 ${total} planned`);
		$tt.find(".de-tt-sum-item.done").text(`✅ ${done} done`);
		$tt.find(".de-tt-bar-fill").css("width", `${pct}%`);
		$tt.find(".de-tt-sum-item:not(.done):not(.streak)").last().contents().last().replaceWith(` ${pct}%`);
	}

	// ── Helpers ───────────────────────────────────────────────────────────────

	_area_icon(area_id) {
		const a = this.data.find((x) => x.area === area_id);
		return a ? a.icon : "📦";
	}

	_area_color(area_id) {
		const a = this.data.find((x) => x.area === area_id);
		return a ? a.color : "#6c5ce7";
	}

	_hex_to_rgb(hex) {
		const m = (hex || "").match(/^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i);
		return m ? `${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)}` : "108,92,231";
	}

	// ── Styles ────────────────────────────────────────────────────────────────

	_inject_styles() {
		if (document.getElementById("de-styles")) return;
		const css = `
/* ═══════════════ Decision Engine ═══════════════ */

.de-root { padding-bottom: 80px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }

/* Header */
.de-header { padding: 28px 28px 4px; }
.de-greeting { display: flex; align-items: baseline; gap: 14px; }
.de-greeting-text { font-size: 26px; font-weight: 700; }
.de-date { font-size: 13px; color: var(--text-muted); }
.de-subtitle { font-size: 12px; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.8px; padding-left: 28px; margin-bottom: 4px; }

/* Mode Bar */
.de-mode-bar {
	display: flex; gap: 8px; padding: 16px 28px 8px;
	border-bottom: 1px solid var(--border-color);
	margin-bottom: 4px;
}
.de-mode-btn {
	display: flex; align-items: center; gap: 7px;
	padding: 8px 18px; border-radius: 40px;
	background: transparent; border: 1px solid var(--border-color);
	color: var(--text-muted); font-size: 13px; font-weight: 500;
	cursor: pointer; transition: all 0.2s;
}
.de-mode-btn:hover { border-color: var(--primary); color: var(--text-color); }
.de-mode-btn.active {
	background: var(--primary); border-color: var(--primary);
	color: #fff; box-shadow: 0 4px 14px rgba(var(--primary-rgb,108,92,231),0.35);
}
.de-mode-icon { font-size: 16px; }

/* ── Fully Random View ── */
.de-fr-view { padding: 32px 28px; }
.de-fr-hero { text-align: center; padding: 48px 20px 32px; }
.de-fr-orb { font-size: 72px; margin-bottom: 16px; animation: de-float 3s ease-in-out infinite; }
@keyframes de-float { 0%,100%{transform:translateY(0)} 50%{transform:translateY(-10px)} }
.de-fr-headline { font-size: 28px; font-weight: 800; margin: 0 0 10px; }
.de-fr-sub { font-size: 15px; color: var(--text-muted); margin: 0 0 6px; }
.de-fr-areas { font-size: 12px; color: var(--text-muted); margin: 0 0 28px; }

.de-btn-xl { padding: 16px 40px; font-size: 16px; border-radius: 50px; gap: 8px; }

.de-today-wrap { margin-top: 32px; }
.de-section-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 1px; color: var(--text-muted); margin-bottom: 12px; }
.de-today-list { display: flex; flex-wrap: wrap; gap: 10px; }
.de-today-card {
	background: rgba(var(--card-rgb,108,92,231),0.08);
	border: 1px solid rgba(var(--card-rgb,108,92,231),0.2);
	border-radius: 10px; padding: 10px 14px; min-width: 180px;
}
.de-today-area { font-size: 10px; text-transform: uppercase; letter-spacing: 0.5px; color: var(--text-muted); display: block; margin-bottom: 3px; }
.de-today-bucket { font-size: 12px; color: var(--text-muted); display: block; margin-bottom: 3px; }
.de-today-item { font-size: 14px; font-weight: 600; display: block; }

/* ── Timetable View ── */
.de-timetable { display: flex; flex-direction: column; padding-bottom: 40px; }

.de-tt-nav {
	display: flex; align-items: center; gap: 10px;
	padding: 16px 28px 12px;
	border-bottom: 1px solid var(--border-color);
}
.de-tt-week-label { flex: 1; text-align: center; font-size: 14px; font-weight: 600; }
.de-tt-go-today { padding: 4px 12px; font-size: 12px; }

.de-tt-grid {
	display: grid;
	grid-template-columns: repeat(7, minmax(130px, 1fr));
	gap: 0;
	border-left: 1px solid var(--border-color);
	overflow-x: auto;
	flex: 1;
}
.de-tt-col {
	border-right: 1px solid var(--border-color);
	border-bottom: 1px solid var(--border-color);
	display: flex; flex-direction: column;
	min-height: 280px;
}
.de-tt-col-today { background: rgba(var(--primary-rgb,108,92,231),0.04); }

.de-tt-col-head {
	display: flex; align-items: center; gap: 6px;
	padding: 10px 12px 8px;
	border-bottom: 1px solid var(--border-color);
	position: sticky; top: 0;
	background: var(--bg-color, #fff);
}
.de-tt-col-today .de-tt-col-head { background: var(--control-bg); }
.de-tt-day-name { font-size: 10px; font-weight: 700; text-transform: uppercase; color: var(--text-muted); letter-spacing: 0.5px; }
.de-tt-day-num {
	font-size: 18px; font-weight: 700; line-height: 1;
}
.de-tt-col-today .de-tt-day-num {
	color: var(--primary);
}
.de-tt-chip {
	margin-left: auto; font-size: 10px; font-weight: 600; padding: 2px 6px;
	border-radius: 10px; background: var(--control-bg); color: var(--text-muted);
}
.de-tt-chip.full { background: rgba(0,184,148,0.15); color: #00b894; }

.de-tt-entries { flex: 1; padding: 6px 8px; display: flex; flex-direction: column; gap: 4px; }

.de-tt-entry {
	display: flex; align-items: center; gap: 5px;
	padding: 4px 4px 4px 2px; border-radius: 6px;
	font-size: 12px; transition: background 0.15s;
}
.de-tt-entry:hover { background: var(--control-bg); }
.de-tt-entry.done .de-tt-entry-title { text-decoration: line-through; color: var(--text-muted); }

.de-tt-check {
	width: 18px; height: 18px; flex-shrink: 0;
	border: 1.5px solid var(--border-color); border-radius: 4px;
	background: transparent; cursor: pointer; font-size: 10px; font-weight: 700;
	display: flex; align-items: center; justify-content: center;
	color: #00b894; transition: border-color 0.15s, background 0.15s;
}
.de-tt-check:hover { border-color: #00b894; }
.de-tt-check.checked { background: rgba(0,184,148,0.15); border-color: #00b894; }

.de-tt-entry-icon { font-size: 12px; flex-shrink: 0; }
.de-tt-entry-title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.de-tt-del {
	opacity: 0; width: 16px; height: 16px; flex-shrink: 0;
	background: transparent; border: none; cursor: pointer;
	font-size: 9px; color: var(--text-muted); padding: 0;
	border-radius: 3px; transition: opacity 0.15s, background 0.15s;
}
.de-tt-entry:hover .de-tt-del { opacity: 1; }
.de-tt-del:hover { background: rgba(231,76,60,0.12); color: #e74c3c; }

.de-tt-add-wrap { padding: 6px 8px 8px; }
.de-tt-add-btn {
	width: 100%; padding: 5px 8px; font-size: 11px; text-align: left;
	background: transparent; border: 1px dashed var(--border-color);
	border-radius: 6px; color: var(--text-muted); cursor: pointer;
	transition: border-color 0.15s, color 0.15s;
}
.de-tt-add-btn:hover { border-color: var(--primary); color: var(--primary); }

.de-tt-add-form { display: flex; flex-direction: column; gap: 6px; }
.de-tt-add-form.hidden { display: none; }

.de-tt-cat-row { display: flex; gap: 4px; }
.de-tt-cat-btn {
	width: 28px; height: 28px; border-radius: 6px; font-size: 14px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	cursor: pointer; display: flex; align-items: center; justify-content: center;
	transition: border-color 0.15s, background 0.15s;
}
.de-tt-cat-btn.active { border-color: var(--primary); background: rgba(var(--primary-rgb,108,92,231),0.1); }

.de-tt-title-input {
	width: 100%; padding: 5px 8px; font-size: 12px; border-radius: 6px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	color: var(--text-color); outline: none; box-sizing: border-box;
	transition: border-color 0.15s;
}
.de-tt-title-input:focus { border-color: var(--primary); }

.de-tt-summary {
	display: flex; align-items: center; gap: 20px; flex-wrap: wrap;
	padding: 14px 28px; border-top: 1px solid var(--border-color);
	font-size: 13px; font-weight: 500;
}
.de-tt-sum-item { display: flex; align-items: center; gap: 6px; }
.de-tt-sum-item.done { color: #00b894; }
.de-tt-sum-item.streak { color: #e17055; font-weight: 700; }
.de-tt-bar-wrap {
	width: 80px; height: 6px; background: var(--control-bg);
	border-radius: 3px; overflow: hidden; display: inline-block;
}
.de-tt-bar-fill { height: 100%; background: var(--primary); border-radius: 3px; transition: width 0.4s ease; }

/* ── Semi Random View ── */
.de-sr-view { padding: 20px 28px; }
.de-sr-hint { font-size: 13px; color: var(--text-muted); margin-bottom: 20px; }
.de-sr-grid { display: grid; grid-template-columns: repeat(auto-fill,minmax(190px,1fr)); gap: 14px; }

.de-sr-card {
	position: relative; overflow: hidden;
	border-radius: 16px; border: 1px solid var(--border-color);
	padding: 20px 16px; text-align: center;
	background: linear-gradient(135deg, rgba(var(--card-rgb),0.12) 0%, rgba(var(--card-rgb),0.04) 100%);
	transition: transform 0.22s, box-shadow 0.22s, border-color 0.22s;
}
.de-sr-card:hover { transform: translateY(-3px); box-shadow: 0 12px 32px rgba(0,0,0,0.13), 0 0 0 1px rgba(var(--card-rgb),0.3); border-color: rgba(var(--card-rgb),0.3); }
.de-sr-card-glow { position: absolute; top: -30px; right: -30px; width: 100px; height: 100px; border-radius: 50%; background: rgba(var(--card-rgb),0.15); filter: blur(30px); pointer-events: none; }
.de-sr-icon { font-size: 36px; margin-bottom: 8px; }
.de-sr-name { font-size: 16px; font-weight: 700; margin-bottom: 4px; }
.de-sr-stats { font-size: 11px; color: var(--text-muted); margin-bottom: 14px; }
.de-sr-area-tag { font-size: 11px; color: var(--text-muted); }
.de-sr-actions { display: flex; gap: 6px; justify-content: center; flex-wrap: wrap; }
.de-sr-pick-btn { padding: 6px 14px; font-size: 12px; }
.de-sr-browse-btn { padding: 6px 14px; font-size: 12px; }

/* ── Focus View ── */
.de-focus-view { padding: 12px 28px 0; }

.de-focus-area { margin-bottom: 32px; }
.de-focus-area-header {
	display: flex; align-items: center; gap: 10px;
	padding: 10px 0 14px;
	border-bottom: 2px solid rgba(var(--area-rgb),0.25);
	margin-bottom: 14px;
}
.de-focus-area-icon { font-size: 22px; }
.de-focus-area-name { font-size: 17px; font-weight: 700; flex: 1; }
.de-focus-area-count { font-size: 12px; color: var(--text-muted); background: rgba(var(--area-rgb),0.12); padding: 2px 10px; border-radius: 20px; }

.de-focus-bucket-row { display: grid; grid-template-columns: repeat(auto-fill,minmax(200px,1fr)); gap: 14px; }

.de-focus-card {
	position: relative; overflow: hidden;
	border-radius: 14px; border: 1px solid var(--border-color);
	padding: 18px 16px;
	background: linear-gradient(135deg, rgba(var(--card-rgb),0.1) 0%, transparent 100%);
	transition: transform 0.2s, box-shadow 0.2s;
}
.de-focus-card:hover { transform: translateY(-3px); box-shadow: 0 10px 28px rgba(0,0,0,0.12), 0 0 0 1px rgba(var(--card-rgb),0.25); }
.de-focus-card-glow { position: absolute; top: -20px; right: -20px; width: 70px; height: 70px; border-radius: 50%; background: rgba(var(--card-rgb),0.15); filter: blur(20px); pointer-events: none; }
.de-focus-card-top { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px; }
.de-focus-card-icon { font-size: 24px; }
.de-focus-remaining { font-size: 11px; font-weight: 600; color: rgba(var(--card-rgb),1); background: rgba(var(--card-rgb),0.14); padding: 2px 8px; border-radius: 20px; }
.de-focus-remaining.empty { color: #e74c3c; background: rgba(231,76,60,0.12); }
.de-focus-card-name { font-size: 15px; font-weight: 700; margin-bottom: 10px; }

.de-focus-pick-preview { background: rgba(var(--card-rgb),0.08); border: 1px solid rgba(var(--card-rgb),0.15); border-radius: 8px; padding: 8px 10px; margin-bottom: 12px; }
.de-pick-label { font-size: 9px; text-transform: uppercase; letter-spacing: 0.8px; color: var(--text-muted); margin-bottom: 3px; }
.de-pick-val { font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.de-pick-ep { font-size: 10px; color: var(--text-muted); margin-top: 2px; }

.de-focus-card-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.de-card-actions-right { display: flex; gap: 6px; }

/* Quick-add "+" icon button — coloured to match the card */
.de-inline-add-btn { font-size: 16px; font-weight: 700; color: rgba(var(--card-rgb),1); }

/* ── Empty ── */
.de-empty { text-align: center; padding: 80px 20px; }
.de-empty.hidden { display: none; }
.de-empty-icon { font-size: 56px; margin-bottom: 16px; }
.de-empty-title { font-size: 20px; font-weight: 700; margin-bottom: 8px; }
.de-empty-sub { font-size: 14px; color: var(--text-muted); margin-bottom: 24px; }

/* ── Buttons ── */
.de-btn {
	display: inline-flex; align-items: center; gap: 6px;
	padding: 9px 18px; border-radius: 40px;
	font-size: 13px; font-weight: 600; cursor: pointer;
	border: none; outline: none;
	transition: background 0.18s, transform 0.12s, box-shadow 0.18s;
}
.de-btn:active { transform: scale(0.95); }
.de-btn:disabled { opacity: 0.4; cursor: not-allowed; transform: none !important; }

.de-btn-primary { background: var(--primary); color: #fff; box-shadow: 0 4px 12px rgba(var(--primary-rgb,108,92,231),0.3); }
.de-btn-primary:hover:not(:disabled) { filter: brightness(1.1); box-shadow: 0 6px 18px rgba(var(--primary-rgb,108,92,231),0.4); }

.de-btn-ghost { background: var(--control-bg); color: var(--text-color); border: 1px solid var(--border-color); }
.de-btn-ghost:hover:not(:disabled) { background: var(--control-bg-on-gray); }

.de-icon-btn {
	background: var(--control-bg); border: 1px solid var(--border-color);
	color: var(--text-muted); border-radius: 50%;
	width: 32px; height: 32px; display: inline-flex; align-items: center; justify-content: center;
	cursor: pointer; font-size: 14px; transition: background 0.15s, color 0.15s;
}
.de-icon-btn:hover { background: var(--control-bg-on-gray); color: var(--text-color); }

/* ── Item List View ── */
.de-item-list { display: flex; flex-direction: column; min-height: 60vh; }

.de-il-header {
	display: flex; align-items: center; gap: 10px;
	padding: 18px 28px 16px;
	border-bottom: 1px solid var(--border-color);
	position: sticky; top: 0; z-index: 10;
	background: var(--bg-color, #fff);
}
.de-il-back-btn { flex-shrink: 0; font-size: 18px; font-weight: 600; }
.de-il-icon { font-size: 22px; }
.de-il-name { font-size: 18px; font-weight: 700; flex: 1; }
.de-il-header-actions { display: flex; gap: 8px; }

.de-il-tabs {
	display: flex; gap: 6px; padding: 12px 28px;
	overflow-x: auto; border-bottom: 1px solid var(--border-color);
	scrollbar-width: none;
}
.de-il-tabs::-webkit-scrollbar { display: none; }
.de-il-tab {
	display: flex; align-items: center; gap: 5px;
	padding: 5px 14px; border-radius: 20px; white-space: nowrap;
	font-size: 12px; font-weight: 500; cursor: pointer;
	background: transparent; border: 1px solid var(--border-color);
	color: var(--text-muted); transition: all 0.18s;
}
.de-il-tab:hover { border-color: var(--primary); color: var(--text-color); }
.de-il-tab.active {
	background: rgba(var(--card-rgb),0.12);
	border-color: rgba(var(--card-rgb),0.5);
	color: rgba(var(--card-rgb),1); font-weight: 600;
}
.de-il-tab-count {
	background: var(--control-bg); border-radius: 10px;
	padding: 1px 6px; font-size: 11px;
}

.de-il-rows { flex: 1; }

.de-item-row {
	display: flex; align-items: center; gap: 12px;
	padding: 13px 28px; cursor: pointer;
	border-bottom: 1px solid var(--border-color);
	transition: background 0.15s;
}
.de-item-row:hover { background: var(--control-bg); }
.de-item-row:last-child { border-bottom: none; }

.de-item-row-dot {
	width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0;
}
.de-dot-pending          { background: #fdcb6e; }
.de-dot-in-progress      { background: #0984e3; }
.de-dot-completed        { background: #00b894; }
.de-dot-skipped          { background: #b2bec3; }

.de-item-row-body { flex: 1; min-width: 0; }
.de-item-row-title {
	font-size: 14px; font-weight: 600;
	white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.de-item-fav { font-size: 12px; }
.de-item-priority-high { color: #e17055; font-weight: 700; font-size: 13px; }
.de-item-row-meta { font-size: 11px; color: var(--text-muted); margin-top: 2px; }

.de-status-chip {
	font-size: 10px; font-weight: 600; padding: 2px 8px; border-radius: 12px;
	flex-shrink: 0; white-space: nowrap;
}
.de-chip-pending     { background: rgba(253,203,110,0.18); color: #d6a31e; }
.de-chip-in-progress { background: rgba(9,132,227,0.12);  color: #0984e3; }
.de-chip-completed   { background: rgba(0,184,148,0.12);  color: #00b894; }
.de-chip-skipped     { background: rgba(178,190,195,0.2); color: #636e72; }

.de-item-row-arrow { color: var(--text-muted); font-size: 18px; flex-shrink: 0; }
.de-il-empty-state { padding: 48px 28px; text-align: center; color: var(--text-muted); font-size: 14px; }
.de-il-loading { padding: 32px 28px; }

/* ── Today Panel ── */
.de-today-panel {
	border-top: 2px solid var(--border-color);
	padding: 18px 28px 28px;
	margin-top: 8px;
}
.de-today-panel.hidden { display: none; }

.de-tp-header {
	display: flex; align-items: center; justify-content: space-between;
	margin-bottom: 12px;
}
.de-tp-heading { font-size: 15px; font-weight: 700; }
.de-tp-count {
	font-size: 12px; font-weight: 600; color: var(--primary);
	background: rgba(var(--primary-rgb,108,92,231),0.1);
	padding: 1px 7px; border-radius: 10px; margin-left: 6px;
}
.de-tp-tt-link { font-size: 12px; padding: 4px 12px; }

.de-tp-add-row {
	display: flex; align-items: center; gap: 8px;
	margin-bottom: 10px;
}
.de-tp-cat-btn {
	width: 34px; height: 34px; flex-shrink: 0; border-radius: 8px; font-size: 16px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	cursor: pointer; display: flex; align-items: center; justify-content: center;
	transition: border-color 0.15s, transform 0.12s;
}
.de-tp-cat-btn:hover { border-color: var(--primary); transform: scale(1.1); }
.de-tp-input {
	flex: 1; padding: 8px 14px; border-radius: 8px; font-size: 13px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	color: var(--text-color); outline: none;
	transition: border-color 0.18s, box-shadow 0.18s;
}
.de-tp-input:focus { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(var(--primary-rgb,108,92,231),0.12); }

.de-tp-list { display: flex; flex-direction: column; gap: 3px; }

.de-tp-item {
	display: flex; align-items: center; gap: 8px;
	padding: 7px 8px; border-radius: 8px; transition: background 0.15s;
}
.de-tp-item:hover { background: var(--control-bg); }
.de-tp-item.done .de-tp-item-title { text-decoration: line-through; color: var(--text-muted); }

.de-tp-check {
	width: 20px; height: 20px; flex-shrink: 0; border-radius: 5px;
	border: 1.5px solid var(--border-color); background: transparent;
	cursor: pointer; font-size: 11px; font-weight: 700;
	display: flex; align-items: center; justify-content: center;
	color: #00b894; transition: border-color 0.15s, background 0.15s;
}
.de-tp-check:hover { border-color: #00b894; }
.de-tp-check.checked { background: rgba(0,184,148,0.15); border-color: #00b894; }

.de-tp-cat-icon { font-size: 14px; flex-shrink: 0; }
.de-tp-item-title { flex: 1; font-size: 13px; font-weight: 500; }

.de-tp-del {
	opacity: 0; background: transparent; border: none; cursor: pointer;
	font-size: 10px; color: var(--text-muted); padding: 3px 5px; border-radius: 4px;
	transition: opacity 0.15s, background 0.15s, color 0.15s;
}
.de-tp-item:hover .de-tp-del { opacity: 1; }
.de-tp-del:hover { background: rgba(231,76,60,0.12); color: #e74c3c; }

.de-tp-empty { font-size: 13px; color: var(--text-muted); padding: 8px 4px; margin: 0; }

/* ── Skeleton ── */
.de-skeleton-wrap { padding: 20px 28px; }
.de-area-skel { margin-bottom: 28px; }
.de-skel { border-radius: 8px; background: var(--skeleton-bg,rgba(128,128,128,0.12)); animation: de-pulse 1.4s ease-in-out infinite; }
.de-skel-header { height: 28px; width: 200px; margin-bottom: 14px; }
.de-skel-cards { display: flex; gap: 14px; }
.de-skel-card { height: 160px; width: 200px; border-radius: 14px; }
@keyframes de-pulse { 0%,100%{opacity:0.5} 50%{opacity:1} }

/* ── Overlay / Modal ── */
.de-overlay {
	position: fixed; inset: 0; z-index: 1050;
	background: rgba(0,0,0,0.65); backdrop-filter: blur(6px);
	animation: de-fade-in 0.22s ease;
}
.de-overlay--out { animation: de-fade-out 0.28s ease forwards; }

.de-modal {
	position: fixed; inset: 0; z-index: 1051;
	display: flex; align-items: center; justify-content: center;
	pointer-events: none;
	animation: de-modal-in 0.32s cubic-bezier(0.34,1.56,0.64,1);
}
.de-modal--out { animation: de-modal-out 0.28s ease forwards; }

.de-modal-inner {
	pointer-events: all;
	background: var(--card-bg, #fff);
	border: 1px solid var(--border-color);
	border-radius: 24px; padding: 44px 40px;
	min-width: 340px; max-width: 460px; width: 90vw;
	position: relative; text-align: center;
	box-shadow: 0 32px 80px rgba(0,0,0,0.25);
	transition: border-color 0.3s, box-shadow 0.3s;
}
.de-modal-close {
	position: absolute; top: 14px; right: 14px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	color: var(--text-muted); width: 30px; height: 30px;
	border-radius: 50%; cursor: pointer; font-size: 13px;
	display: flex; align-items: center; justify-content: center;
	transition: background 0.15s;
}
.de-modal-close:hover { background: var(--control-bg-on-gray); }

/* Reveal rows */
.de-reveal-rows { margin-bottom: 20px; }
.de-reveal-row {
	display: flex; align-items: center; gap: 14px;
	padding: 10px 0; border-bottom: 1px solid var(--border-color);
}
.de-reveal-row:last-child { border-bottom: none; }
.de-reveal-row-label {
	font-size: 11px; font-weight: 700; text-transform: uppercase;
	letter-spacing: 0.8px; color: var(--text-muted); width: 52px; flex-shrink: 0; text-align: left;
}
.de-reveal-reel-wrap { flex: 1; overflow: hidden; border-radius: 6px; text-align: left; }
.de-reveal-reel {
	font-size: 15px; font-weight: 600; min-height: 22px; display: block;
	padding: 2px 0; transition: color 0.15s;
}
.de-reveal-reel.spinning { color: var(--text-muted); }
.de-reveal-reel.locked {
	animation: de-lock-pop 0.4s cubic-bezier(0.34,1.56,0.64,1);
}
.de-reveal-row[data-is-final="1"] .de-reveal-reel.locked {
	font-size: 18px; font-weight: 800; color: var(--primary);
}
@keyframes de-lock-pop { 0%{transform:scale(0.75);opacity:0.3} 100%{transform:scale(1);opacity:1} }

.de-spin-caption { font-size: 13px; color: var(--text-muted); margin: 0; }

/* Result panel */
.de-modal-phase-result.hidden, .de-modal-phase-spin.hidden { display: none; }
.de-result--in { animation: de-result-in 0.5s cubic-bezier(0.34,1.56,0.64,1); }
.de-result--out { animation: de-fade-out 0.22s ease forwards; }
@keyframes de-result-in { from{opacity:0;transform:scale(0.85) translateY(10px)} to{opacity:1;transform:scale(1) translateY(0)} }

.de-result-celebrate { font-size: 52px; margin-bottom: 8px; animation: de-bounce 0.6s ease; }
@keyframes de-bounce { 0%,100%{transform:translateY(0)} 40%{transform:translateY(-10px)} }
.de-result-label { font-size: 11px; text-transform: uppercase; letter-spacing: 1px; color: var(--text-muted); margin-bottom: 10px; }
.de-result-title { font-size: 24px; font-weight: 800; margin-bottom: 8px; line-height: 1.2; }
.de-result-series-info { font-size: 13px; font-weight: 600; color: var(--primary); margin-bottom: 6px; }
.de-result-series-info.hidden { display: none; }
.de-result-meta { font-size: 12px; color: var(--text-muted); margin-bottom: 24px; min-height: 16px; }
.de-result-actions { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }

/* Search results */
.de-search-results { max-height: 340px; overflow-y: auto; }
.de-search-row { padding: 9px 12px; border-radius: 7px; cursor: pointer; transition: background 0.13s; margin-bottom: 3px; }
.de-search-row:hover { background: var(--control-bg); }
.de-search-row-title { font-weight: 600; font-size: 14px; margin-bottom: 2px; }
.de-search-row-meta { font-size: 12px; color: var(--text-muted); }

/* Keyframes */
@keyframes de-fade-in  { from{opacity:0} to{opacity:1} }
@keyframes de-fade-out { from{opacity:1} to{opacity:0} }
@keyframes de-modal-in { from{opacity:0;transform:scale(0.87) translateY(20px)} to{opacity:1;transform:scale(1) translateY(0)} }
@keyframes de-modal-out { from{opacity:1;transform:scale(1)} to{opacity:0;transform:scale(0.92)} }

/* ── Item Edit Modal ── */
.de-ie-inner {
	pointer-events: all;
	background: var(--card-bg, #fff);
	border: 1px solid var(--border-color);
	border-radius: 20px;
	width: min(600px, 96vw);
	max-height: 88vh;
	display: flex; flex-direction: column;
	box-shadow: 0 28px 70px rgba(0,0,0,0.25);
	overflow: hidden;
}

.de-ie-header {
	display: flex; align-items: center; gap: 10px;
	padding: 16px 18px 14px;
	border-bottom: 1px solid var(--border-color);
	flex-shrink: 0;
}
.de-ie-heading { flex: 1; font-size: 16px; font-weight: 700; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.de-ie-close, .de-ie-fav { flex-shrink: 0; }
.de-ie-fav { font-size: 18px; }

.de-ie-body {
	flex: 1; overflow-y: auto;
	padding: 18px 20px 10px;
	display: flex; flex-direction: column; gap: 14px;
}
.de-ie-body.hidden { display: none; }
.de-ie-loading { padding: 40px; }

.de-ie-status-row { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 4px; }
.de-ie-status-pill {
	padding: 5px 14px; border-radius: 20px; font-size: 12px; font-weight: 600;
	background: transparent; border: 1.5px solid var(--border-color);
	color: var(--text-muted); cursor: pointer; transition: all 0.15s;
}
.de-ie-status-pill:hover { border-color: var(--sp-color, var(--primary)); color: var(--text-color); }
.de-ie-status-pill.active {
	background: var(--sp-color, var(--primary));
	border-color: var(--sp-color, var(--primary));
	color: #fff;
}

.de-ie-field { display: flex; flex-direction: column; gap: 4px; }
.de-ie-field-full { }
.de-ie-row2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
.de-ie-row3 { display: grid; grid-template-columns: 1fr 1fr 80px; gap: 12px; }
.de-ie-label { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.6px; color: var(--text-muted); }

.de-ie-input {
	padding: 8px 12px; border-radius: 8px; font-size: 13px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	color: var(--text-color); outline: none; width: 100%; box-sizing: border-box;
	transition: border-color 0.15s;
}
.de-ie-input:focus { border-color: var(--primary); }
textarea.de-ie-input { resize: vertical; min-height: 64px; font-family: inherit; }
select.de-ie-input { cursor: pointer; }

.de-ie-series-extra { margin-top: 6px; }
.de-ie-series-extra.hidden { display: none; }

.de-ie-footer {
	display: flex; align-items: center; justify-content: space-between;
	padding: 14px 20px;
	border-top: 1px solid var(--border-color);
	flex-shrink: 0;
}
.de-ie-footer.hidden { display: none; }
.de-ie-archive { color: var(--text-muted); font-size: 12px; }
.de-ie-save { padding: 9px 24px; }

/* ── Day Add Modal ── */
.de-dm-inner {
	pointer-events: all;
	background: var(--card-bg, #fff);
	border: 1px solid var(--border-color);
	border-radius: 20px;
	width: min(680px, 94vw);
	max-height: 84vh;
	display: flex; flex-direction: column;
	box-shadow: 0 28px 70px rgba(0,0,0,0.28);
	overflow: hidden;
}

.de-dm-header {
	display: flex; align-items: center;
	padding: 18px 22px 14px;
	border-bottom: 1px solid var(--border-color);
	flex-shrink: 0;
}
.de-dm-title { flex: 1; font-size: 17px; font-weight: 700; }
.de-dm-close { flex-shrink: 0; }

.de-dm-body {
	overflow-y: auto; flex: 1;
	padding: 18px 22px 24px;
	display: flex; flex-direction: column; gap: 22px;
}

.de-dm-section-title {
	font-size: 11px; font-weight: 700; text-transform: uppercase;
	letter-spacing: 0.9px; color: var(--text-muted); margin-bottom: 12px;
}

.de-dm-bucket-grid {
	display: grid;
	grid-template-columns: repeat(auto-fill, minmax(110px, 1fr));
	gap: 10px;
}

.de-dm-bucket {
	position: relative; overflow: hidden;
	border-radius: 12px;
	border: 1px solid rgba(var(--card-rgb, 108,92,231), 0.25);
	background: linear-gradient(135deg, rgba(var(--card-rgb,108,92,231),0.1) 0%, transparent 100%);
	padding: 14px 10px 12px;
	display: flex; flex-direction: column; align-items: center; gap: 4px;
	text-align: center;
}
.de-dm-b-glow {
	position: absolute; top: -16px; right: -16px;
	width: 54px; height: 54px; border-radius: 50%;
	background: rgba(var(--card-rgb,108,92,231),0.18);
	filter: blur(16px); pointer-events: none;
}
.de-dm-b-icon { font-size: 26px; line-height: 1; }
.de-dm-b-name {
	font-size: 12px; font-weight: 700;
	white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
	width: 100%; text-align: center;
}
.de-dm-b-rem {
	font-size: 10px; color: var(--text-muted);
	background: var(--control-bg); border-radius: 8px; padding: 1px 6px;
}
.de-dm-b-rem.empty { color: #e74c3c; background: rgba(231,76,60,0.1); }
.de-dm-b-actions { display: flex; gap: 5px; margin-top: 6px; justify-content: center; }
.de-dm-pick-btn { padding: 5px 8px; font-size: 11px; border-radius: 20px; }
.de-dm-select-btn { padding: 5px 8px; font-size: 11px; border-radius: 20px; }

/* Inline item select panel */
.de-dm-sel-search-wrap { padding: 8px 0 10px; }
.de-dm-sel-search {
	width: 100%; padding: 8px 12px; border-radius: 10px; font-size: 13px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	color: var(--text-color); outline: none; box-sizing: border-box;
	transition: border-color 0.15s;
}
.de-dm-sel-search:focus { border-color: var(--primary); }
.de-dm-sel-list { display: flex; flex-direction: column; gap: 4px; max-height: 300px; overflow-y: auto; }
.de-dm-sel-loading, .de-dm-sel-empty { font-size: 13px; color: var(--text-muted); padding: 20px 0; text-align: center; }
.de-dm-sel-item {
	display: flex; align-items: center; gap: 10px;
	padding: 8px 10px; border-radius: 8px; transition: background 0.13s;
}
.de-dm-sel-item:hover { background: var(--control-bg); }
.de-dm-sel-status { font-size: 14px; flex-shrink: 0; }
.de-dm-sel-info { flex: 1; min-width: 0; }
.de-dm-sel-title { font-size: 13px; font-weight: 600; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.de-dm-sel-ep { font-size: 11px; color: var(--text-muted); }
.de-dm-sel-add { padding: 4px 12px; font-size: 11px; border-radius: 20px; flex-shrink: 0; }

.de-dm-cat-pills { display: flex; flex-wrap: wrap; gap: 7px; margin-bottom: 10px; }
.de-dm-cat-pill {
	display: inline-flex; align-items: center; gap: 5px;
	padding: 5px 13px; border-radius: 20px; font-size: 12px; font-weight: 500;
	background: var(--control-bg); border: 1.5px solid var(--border-color);
	color: var(--text-muted); cursor: pointer; transition: all 0.15s;
}
.de-dm-cat-pill:hover { border-color: var(--primary); color: var(--text-color); }
.de-dm-cat-pill.active {
	border-color: var(--primary);
	background: rgba(var(--primary-rgb,108,92,231),0.12);
	color: var(--primary); font-weight: 600;
}

.de-dm-task-row { display: flex; gap: 8px; }
.de-dm-task-input {
	flex: 1; padding: 9px 14px; border-radius: 10px; font-size: 13px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	color: var(--text-color); outline: none;
	transition: border-color 0.18s, box-shadow 0.18s;
}
.de-dm-task-input:focus { border-color: var(--primary); box-shadow: 0 0 0 3px rgba(var(--primary-rgb,108,92,231),0.12); }
.de-dm-add-task-btn { flex-shrink: 0; padding: 9px 18px; font-size: 13px; border-radius: 10px; }

.de-dm-added.hidden { display: none; }
.de-dm-added-list { display: flex; flex-direction: column; gap: 5px; }
.de-dm-added-item {
	display: flex; align-items: center; gap: 8px;
	padding: 6px 10px; border-radius: 8px; font-size: 13px;
	background: rgba(0,184,148,0.08); border: 1px solid rgba(0,184,148,0.2);
	color: #00b894; font-weight: 500;
}
.de-dm-no-buckets { font-size: 13px; color: var(--text-muted); padding: 8px 0; margin: 0; }

/* Responsive */
@media(max-width:640px) {
	.de-header { padding: 20px 16px 4px; }
	.de-mode-bar { padding: 12px 16px; }
	.de-mode-label { display: none; }
	.de-fr-view, .de-sr-view { padding: 16px; }
	.de-focus-view { padding: 8px 16px 0; }
	.de-modal-inner { padding: 32px 20px; min-width: unset; }
	.de-result-title { font-size: 18px; }
	.de-fr-orb { font-size: 52px; }
	.de-fr-headline { font-size: 22px; }
	.de-dm-inner { width: 98vw; max-height: 92vh; }
	.de-dm-bucket-grid { grid-template-columns: repeat(auto-fill, minmax(90px, 1fr)); }
}
		`;
		const style = document.createElement("style");
		style.id = "de-styles";
		style.textContent = css;
		document.head.appendChild(style);
	}
}

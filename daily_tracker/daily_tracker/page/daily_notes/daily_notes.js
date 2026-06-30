frappe.pages["daily-notes"].on_page_load = function (wrapper) {
	frappe.ui.make_app_page({
		parent: wrapper,
		title: "My Notes",
		single_column: true,
	});
	wrapper.dn_instance = new NotesApp(wrapper.page, wrapper);
};

frappe.pages["daily-notes"].on_page_show = function (wrapper) {
	if (wrapper.dn_instance) wrapper.dn_instance.refresh();
};

/* ══════════════════════════════════════════════════════════
   Notes App — create, edit, and export study / review notes
   ══════════════════════════════════════════════════════════ */
class NotesApp {
	constructor(page, wrapper) {
		this.page = page;
		this.wrapper = wrapper;
		this._notes   = [];
		this._cat_filter = "All";
		this._search  = "";
		this._current = null; // currently open note doc
		this._dirty   = false;
		this._init();
	}

	_init() {
		this._inject_styles();
		this._build_toolbar();
		this._build_shell();
		this.refresh();
	}

	// ── Toolbar ─────────────────────────────────────────────────────────────

	_build_toolbar() {
		this.page.add_inner_button(__("Decision Engine"), () =>
			frappe.set_route("page", "decision-engine")
		);
		this.page.add_inner_button(__("Refresh"), () => this.refresh());
	}

	// ── Shell ────────────────────────────────────────────────────────────────

	_build_shell() {
		this.$root = $(`
			<div class="dn-root">
				<div class="dn-sidebar">
					<div class="dn-sidebar-head">
						<span class="dn-sidebar-title">📝 Notes</span>
						<button class="dn-new-btn de-btn de-btn-primary">+ New</button>
					</div>
					<div class="dn-search-wrap">
						<input class="dn-search" placeholder="Search notes…" autocomplete="off" />
					</div>
					<div class="dn-cat-bar"></div>
					<div class="dn-note-list"></div>
				</div>
				<div class="dn-editor">
					<div class="dn-ed-empty">
						<div class="dn-ed-empty-icon">📝</div>
						<div class="dn-ed-empty-title">Select a note or create a new one</div>
						<button class="dn-ed-empty-new de-btn de-btn-primary">+ New Note</button>
					</div>
					<div class="dn-ed-panel hidden">
						<div class="dn-ed-actions">
							<button class="dn-ed-back de-icon-btn dn-mobile-only" title="Back to list">←</button>
							<button class="dn-ed-save de-btn de-btn-primary">💾 Save</button>
							<button class="dn-ed-pdf de-btn de-btn-ghost">🖨 PDF</button>
							<button class="dn-ed-delete de-btn de-btn-ghost">🗑 Delete</button>
						</div>
						<div class="dn-ed-meta">
							<input class="dn-ed-title" placeholder="Note title…" autocomplete="off" />
							<div class="dn-ed-meta-row">
								<select class="dn-ed-cat">
									<option value="General">📝 General</option>
									<option value="Study">📚 Study</option>
									<option value="Movie Review">🎬 Movie Review</option>
									<option value="Series Review">📺 Series Review</option>
									<option value="Book Review">📖 Book Review</option>
								</select>
								<input class="dn-ed-tags" placeholder="tags, comma-separated" />
								<input class="dn-ed-date" type="date" />
							</div>
						</div>
						<div class="dn-ed-fmt-bar">
							<button class="dn-fmt-btn" data-cmd="bold" title="Bold">B</button>
							<button class="dn-fmt-btn dn-fmt-italic" data-cmd="italic" title="Italic">I</button>
							<button class="dn-fmt-btn" data-cmd="formatBlock" data-val="h2" title="Heading 2">H2</button>
							<button class="dn-fmt-btn" data-cmd="formatBlock" data-val="h3" title="Heading 3">H3</button>
							<span class="dn-fmt-sep"></span>
							<button class="dn-fmt-btn" data-cmd="insertUnorderedList" title="Bullet List">• List</button>
							<button class="dn-fmt-btn" data-cmd="insertOrderedList" title="Numbered List">1. List</button>
							<span class="dn-fmt-sep"></span>
							<button class="dn-fmt-btn" data-cmd="insertHorizontalRule" title="Divider">—</button>
							<button class="dn-fmt-btn" data-cmd="removeFormat" title="Clear formatting">T</button>
						</div>
						<div class="dn-ed-content" contenteditable="true" data-placeholder="Start writing your note…"></div>
					</div>
				</div>
			</div>
		`).appendTo(this.wrapper.page.main);

		this.$sidebar    = this.$root.find(".dn-sidebar");
		this.$notelist   = this.$root.find(".dn-note-list");
		this.$catbar     = this.$root.find(".dn-cat-bar");
		this.$editor     = this.$root.find(".dn-editor");
		this.$edPanel    = this.$root.find(".dn-ed-panel");
		this.$edEmpty    = this.$root.find(".dn-ed-empty");
		this.$edContent  = this.$root.find(".dn-ed-content")[0]; // raw DOM node
		this.$edTitle    = this.$root.find(".dn-ed-title");
		this.$edCat      = this.$root.find(".dn-ed-cat");
		this.$edTags     = this.$root.find(".dn-ed-tags");
		this.$edDate     = this.$root.find(".dn-ed-date");

		// Static bindings
		this.$root.find(".dn-new-btn, .dn-ed-empty-new").on("click", () => this._new_note());
		this.$root.find(".dn-search").on("input", (e) => {
			this._search = $(e.currentTarget).val().trim();
			this._render_list();
		});

		this.$root.find(".dn-ed-back").on("click", () => {
			this.$sidebar.removeClass("dn-hidden-mobile");
			this.$editor.addClass("dn-hidden-mobile");
		});

		this.$root.find(".dn-ed-save").on("click", () => this._save_note());
		this.$root.find(".dn-ed-pdf").on("click", () => this._print_note());
		this.$root.find(".dn-ed-delete").on("click", () => this._delete_note());

		// Mark dirty on any edit
		const mark_dirty = () => { this._dirty = true; };
		this.$edTitle.on("input", mark_dirty);
		this.$edCat.on("change", mark_dirty);
		this.$edTags.on("input", mark_dirty);
		this.$edDate.on("change", mark_dirty);
		$(this.$edContent).on("input", mark_dirty);

		// Ctrl+S to save
		$(document).on("keydown.dn", (e) => {
			if ((e.ctrlKey || e.metaKey) && e.key === "s") {
				e.preventDefault();
				this._save_note();
			}
		});

		// Format toolbar
		this.$root.find(".dn-fmt-btn").on("click", (e) => {
			e.preventDefault();
			const $b  = $(e.currentTarget);
			const cmd = $b.data("cmd");
			const val = $b.data("val") || null;
			this.$edContent.focus();
			document.execCommand(cmd, false, val);
		});

		this._build_cat_bar();
	}

	_build_cat_bar() {
		const cats = ["All", "General", "Study", "Movie Review", "Series Review", "Book Review"];
		const icons = { All: "🗂", General: "📝", Study: "📚", "Movie Review": "🎬", "Series Review": "📺", "Book Review": "📖" };
		const html = cats.map((c) =>
			`<button class="dn-cat-btn ${c === this._cat_filter ? "active" : ""}" data-cat="${c}">${icons[c]} ${c}</button>`
		).join("");
		this.$catbar.html(html);
		this.$catbar.find(".dn-cat-btn").on("click", (e) => {
			this._cat_filter = $(e.currentTarget).data("cat");
			this.$catbar.find(".dn-cat-btn").removeClass("active");
			$(e.currentTarget).addClass("active");
			this._render_list();
		});
	}

	// ── Data ─────────────────────────────────────────────────────────────────

	refresh() {
		frappe.call({
			method: "daily_tracker.api.get_notes",
			callback: (r) => {
				this._notes = r.message || [];
				this._render_list();
			},
		});
	}

	_render_list() {
		const search = this._search.toLowerCase();
		let shown = this._notes.filter((n) => {
			if (this._cat_filter !== "All" && n.category !== this._cat_filter) return false;
			if (search && !n.title.toLowerCase().includes(search) && !(n.tags || "").toLowerCase().includes(search)) return false;
			return true;
		});

		if (!shown.length) {
			this.$notelist.html(`<div class="dn-list-empty">No notes found.</div>`);
			return;
		}

		this.$notelist.html(shown.map((n) => this._note_card(n)).join(""));
		this.$notelist.find(".dn-note-card").on("click", (e) => {
			const name = $(e.currentTarget).data("name");
			if (this._dirty && this._current) {
				if (!confirm("You have unsaved changes. Discard?")) return;
			}
			this._open_note(name);
		});
	}

	_note_card(n) {
		const icons = { General: "📝", Study: "📚", "Movie Review": "🎬", "Series Review": "📺", "Book Review": "📖" };
		const icon  = icons[n.category] || "📝";
		const active = this._current && this._current.name === n.name ? "active" : "";
		// Strip HTML tags from content preview
		const preview = (n.content || "").replace(/<[^>]+>/g, "").slice(0, 80).trim();
		return `
			<div class="dn-note-card ${active}" data-name="${n.name}">
				<div class="dn-nc-head">
					<span class="dn-nc-icon">${icon}</span>
					<span class="dn-nc-title">${frappe.utils.escape_html(n.title)}</span>
				</div>
				<div class="dn-nc-meta">
					<span class="dn-nc-date">${n.note_date || ""}</span>
					${n.tags ? `<span class="dn-nc-tags">${frappe.utils.escape_html(n.tags)}</span>` : ""}
				</div>
				${preview ? `<div class="dn-nc-preview">${frappe.utils.escape_html(preview)}</div>` : ""}
			</div>
		`;
	}

	// ── CRUD ─────────────────────────────────────────────────────────────────

	_new_note() {
		if (this._dirty && this._current) {
			if (!confirm("You have unsaved changes. Discard?")) return;
		}
		this._current = {
			name: null,
			title: "",
			category: "General",
			note_date: frappe.datetime.get_today(),
			tags: "",
			content: "",
		};
		this._dirty = false;
		this._load_into_editor(this._current);

		// On mobile, show editor
		this.$sidebar.addClass("dn-hidden-mobile");
		this.$editor.removeClass("dn-hidden-mobile");

		setTimeout(() => this.$edTitle.focus(), 80);
	}

	_open_note(name) {
		frappe.call({
			method: "daily_tracker.api.get_note",
			args: { name },
			callback: (r) => {
				this._current = r.message;
				this._dirty   = false;
				this._load_into_editor(this._current);

				// On mobile, show editor
				this.$sidebar.addClass("dn-hidden-mobile");
				this.$editor.removeClass("dn-hidden-mobile");

				// Highlight selected card
				this.$notelist.find(".dn-note-card").removeClass("active");
				this.$notelist.find(`.dn-note-card[data-name="${name}"]`).addClass("active");
			},
		});
	}

	_load_into_editor(note) {
		this.$edEmpty.addClass("hidden");
		this.$edPanel.removeClass("hidden");
		this.$edTitle.val(note.title || "");
		this.$edCat.val(note.category || "General");
		this.$edTags.val(note.tags || "");
		this.$edDate.val(note.note_date || frappe.datetime.get_today());
		this.$edContent.innerHTML = note.content || "";
	}

	_collect_from_editor() {
		return {
			name:      this._current ? this._current.name : null,
			title:     this.$edTitle.val().trim() || "Untitled",
			category:  this.$edCat.val(),
			tags:      this.$edTags.val().trim(),
			note_date: this.$edDate.val() || frappe.datetime.get_today(),
			content:   this.$edContent.innerHTML,
		};
	}

	_save_note() {
		const data = this._collect_from_editor();
		if (!data.title) {
			frappe.show_alert({ message: "Title is required", indicator: "orange" }, 2);
			this.$edTitle.focus();
			return;
		}
		frappe.call({
			method: "daily_tracker.api.save_note",
			args: { data },
			callback: (r) => {
				const saved = r.message;
				this._current  = saved;
				this._dirty    = false;
				frappe.show_alert({ message: `✔ "${saved.title}" saved`, indicator: "green" }, 2);

				// Update or prepend in list
				const idx = this._notes.findIndex((n) => n.name === saved.name);
				if (idx >= 0) {
					this._notes[idx] = { ...this._notes[idx], ...saved };
				} else {
					this._notes.unshift(saved);
				}
				this._render_list();
				// Re-highlight active card
				this.$notelist.find(".dn-note-card").removeClass("active");
				this.$notelist.find(`.dn-note-card[data-name="${saved.name}"]`).addClass("active");
			},
		});
	}

	_delete_note() {
		if (!this._current || !this._current.name) {
			// New unsaved note — just clear editor
			this._current = null;
			this._dirty   = false;
			this.$edPanel.addClass("hidden");
			this.$edEmpty.removeClass("hidden");
			return;
		}
		frappe.confirm(
			`Delete "<strong>${frappe.utils.escape_html(this._current.title)}</strong>"? This cannot be undone.`,
			() => {
				frappe.call({
					method: "daily_tracker.api.delete_note",
					args: { name: this._current.name },
					callback: () => {
						this._notes = this._notes.filter((n) => n.name !== this._current.name);
						this._current = null;
						this._dirty   = false;
						this.$edPanel.addClass("hidden");
						this.$edEmpty.removeClass("hidden");
						this._render_list();
						frappe.show_alert({ message: "Note deleted", indicator: "red" }, 2);
					},
				});
			}
		);
	}

	_print_note() {
		const data = this._collect_from_editor();
		const icons = { General: "📝", Study: "📚", "Movie Review": "🎬", "Series Review": "📺", "Book Review": "📖" };
		const icon  = icons[data.category] || "📝";

		// Remove any previous print frame
		$("#dn-print-frame").remove();

		const $frame = $(`
			<div id="dn-print-frame">
				<h1>${frappe.utils.escape_html(data.title)}</h1>
				<div class="dn-pf-meta">${icon} ${data.category} &nbsp;·&nbsp; ${data.note_date}${data.tags ? ` &nbsp;·&nbsp; 🏷 ${frappe.utils.escape_html(data.tags)}` : ""}</div>
				<hr />
				<div class="dn-pf-content">${data.content}</div>
			</div>
		`).appendTo("body");

		window.print();
		$frame.remove();
	}

	// ── Styles ───────────────────────────────────────────────────────────────

	_inject_styles() {
		if (document.getElementById("dn-styles")) return;
		const css = `
/* ═══════════════ Daily Notes ═══════════════ */

.dn-root {
	display: flex; height: calc(100vh - 120px);
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

/* Sidebar */
.dn-sidebar {
	width: 280px; flex-shrink: 0;
	border-right: 1px solid var(--border-color);
	display: flex; flex-direction: column;
	background: var(--bg-color, #fff);
}
.dn-sidebar-head {
	display: flex; align-items: center; justify-content: space-between;
	padding: 18px 16px 12px;
	border-bottom: 1px solid var(--border-color);
}
.dn-sidebar-title { font-size: 18px; font-weight: 700; }
.dn-new-btn { padding: 6px 14px; font-size: 12px; }

.dn-search-wrap { padding: 10px 12px; border-bottom: 1px solid var(--border-color); }
.dn-search {
	width: 100%; padding: 7px 12px; border-radius: 8px; font-size: 13px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	color: var(--text-color); outline: none; box-sizing: border-box;
	transition: border-color 0.15s;
}
.dn-search:focus { border-color: var(--primary); }

.dn-cat-bar {
	display: flex; flex-wrap: wrap; gap: 5px; padding: 8px 12px;
	border-bottom: 1px solid var(--border-color);
}
.dn-cat-btn {
	padding: 3px 9px; border-radius: 12px; font-size: 11px; font-weight: 500;
	background: transparent; border: 1px solid var(--border-color);
	color: var(--text-muted); cursor: pointer; transition: all 0.15s;
}
.dn-cat-btn:hover { border-color: var(--primary); color: var(--text-color); }
.dn-cat-btn.active { background: var(--primary); border-color: var(--primary); color: #fff; }

.dn-note-list { flex: 1; overflow-y: auto; }
.dn-list-empty { padding: 32px 16px; text-align: center; color: var(--text-muted); font-size: 13px; }

.dn-note-card {
	padding: 12px 16px; cursor: pointer; border-bottom: 1px solid var(--border-color);
	transition: background 0.13s;
}
.dn-note-card:hover { background: var(--control-bg); }
.dn-note-card.active { background: rgba(var(--primary-rgb,108,92,231),0.06); border-left: 3px solid var(--primary); }

.dn-nc-head { display: flex; align-items: center; gap: 7px; margin-bottom: 3px; }
.dn-nc-icon { font-size: 14px; flex-shrink: 0; }
.dn-nc-title { font-size: 13px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
.dn-nc-meta { display: flex; gap: 8px; font-size: 11px; color: var(--text-muted); margin-bottom: 3px; }
.dn-nc-tags { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dn-nc-preview { font-size: 11px; color: var(--text-muted); overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }

/* Editor */
.dn-editor {
	flex: 1; min-width: 0; display: flex; flex-direction: column;
	background: var(--bg-color, #fff);
}

.dn-ed-empty {
	flex: 1; display: flex; flex-direction: column;
	align-items: center; justify-content: center; gap: 12px;
	color: var(--text-muted);
}
.dn-ed-empty.hidden { display: none; }
.dn-ed-empty-icon { font-size: 52px; }
.dn-ed-empty-title { font-size: 16px; font-weight: 600; }

.dn-ed-panel { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.dn-ed-panel.hidden { display: none; }

.dn-ed-actions {
	display: flex; align-items: center; gap: 8px;
	padding: 12px 20px; border-bottom: 1px solid var(--border-color);
	flex-shrink: 0;
}
.dn-ed-save { padding: 7px 18px; font-size: 13px; }
.dn-ed-pdf, .dn-ed-delete { padding: 7px 14px; font-size: 13px; }
.dn-ed-delete { color: #e74c3c; border-color: rgba(231,76,60,0.3); }
.dn-ed-delete:hover { background: rgba(231,76,60,0.08); }

.dn-ed-meta {
	padding: 14px 20px 10px; border-bottom: 1px solid var(--border-color); flex-shrink: 0;
}
.dn-ed-title {
	width: 100%; font-size: 22px; font-weight: 700;
	border: none; outline: none; background: transparent;
	color: var(--text-color); margin-bottom: 10px;
	padding: 0; box-sizing: border-box;
}
.dn-ed-meta-row { display: flex; gap: 10px; flex-wrap: wrap; }
.dn-ed-cat, .dn-ed-date {
	padding: 5px 10px; border-radius: 8px; font-size: 12px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	color: var(--text-color); outline: none; cursor: pointer;
	transition: border-color 0.15s;
}
.dn-ed-cat:focus, .dn-ed-date:focus { border-color: var(--primary); }
.dn-ed-tags {
	flex: 1; padding: 5px 10px; border-radius: 8px; font-size: 12px;
	background: var(--control-bg); border: 1px solid var(--border-color);
	color: var(--text-color); outline: none;
	transition: border-color 0.15s;
}
.dn-ed-tags:focus { border-color: var(--primary); }

.dn-ed-fmt-bar {
	display: flex; align-items: center; gap: 2px; flex-wrap: wrap;
	padding: 6px 16px; border-bottom: 1px solid var(--border-color); flex-shrink: 0;
	background: var(--control-bg);
}
.dn-fmt-btn {
	padding: 4px 10px; font-size: 12px; font-weight: 600; border-radius: 5px;
	background: transparent; border: none; cursor: pointer; color: var(--text-muted);
	transition: background 0.13s, color 0.13s;
}
.dn-fmt-btn:hover { background: var(--border-color); color: var(--text-color); }
.dn-fmt-italic { font-style: italic; }
.dn-fmt-sep {
	width: 1px; height: 16px; background: var(--border-color); margin: 0 4px; display: inline-block;
}

.dn-ed-content {
	flex: 1; padding: 24px 28px; overflow-y: auto;
	font-size: 15px; line-height: 1.75; color: var(--text-color);
	outline: none; min-height: 200px;
}
.dn-ed-content:empty::before {
	content: attr(data-placeholder);
	color: var(--text-muted); pointer-events: none;
}
.dn-ed-content h2 { font-size: 20px; font-weight: 700; margin: 22px 0 8px; }
.dn-ed-content h3 { font-size: 16px; font-weight: 700; margin: 18px 0 6px; }
.dn-ed-content ul, .dn-ed-content ol { padding-left: 24px; margin: 8px 0; }
.dn-ed-content li { margin-bottom: 4px; }
.dn-ed-content hr { border: none; border-top: 1px solid var(--border-color); margin: 20px 0; }
.dn-ed-content a { color: var(--primary); }
.dn-ed-content blockquote {
	border-left: 3px solid var(--primary); margin: 12px 0; padding: 6px 16px;
	background: rgba(var(--primary-rgb,108,92,231),0.05); border-radius: 0 6px 6px 0;
	color: var(--text-muted);
}

/* Mobile responsive */
@media (max-width: 700px) {
	.dn-root { flex-direction: column; height: auto; min-height: calc(100vh - 120px); }
	.dn-sidebar { width: 100%; border-right: none; border-bottom: 1px solid var(--border-color); max-height: 50vh; }
	.dn-sidebar.dn-hidden-mobile { display: none; }
	.dn-editor.dn-hidden-mobile { display: none; }
	.dn-mobile-only { display: flex !important; }
	.dn-ed-content { padding: 16px; }
}
@media (min-width: 701px) {
	.dn-mobile-only { display: none !important; }
}

/* ── Print / PDF ── */
@media print {
	body > *:not(#dn-print-frame) { display: none !important; }
	#dn-print-frame { display: block !important; padding: 20px; font-family: Georgia, serif; }
}
#dn-print-frame { display: none; }
#dn-print-frame h1 { font-size: 28px; margin-bottom: 6px; font-family: Georgia, serif; }
#dn-print-frame .dn-pf-meta { font-size: 13px; color: #666; margin-bottom: 20px; }
#dn-print-frame .dn-pf-content { font-size: 15px; line-height: 1.8; }
#dn-print-frame .dn-pf-content h2 { font-size: 20px; margin: 20px 0 8px; }
#dn-print-frame .dn-pf-content h3 { font-size: 16px; margin: 16px 0 6px; }
#dn-print-frame .dn-pf-content ul, #dn-print-frame .dn-pf-content ol { padding-left: 24px; }
#dn-print-frame .dn-pf-content li { margin-bottom: 4px; }
#dn-print-frame hr { border: none; border-top: 1px solid #ccc; margin: 16px 0; }

		`;
		const style = document.createElement("style");
		style.id = "dn-styles";
		style.textContent = css;
		document.head.appendChild(style);
	}
}

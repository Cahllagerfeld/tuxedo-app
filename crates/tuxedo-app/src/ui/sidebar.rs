//! The sidebar on the window frame: the file switcher with its menu, the views with their
//! counts, the Projects and Contexts, and today's date.

use std::path::PathBuf;

use gpui_kit::base::v_flex;
use gpui_kit::component::button::{Button, ButtonVariants};
use gpui_kit::component::menu::DropdownMenu;
use gpui_kit::component::{Icon, IconName, Sizable};
use gpui_kit::*;
use tuxedo_core::TodoDate;

use super::style;
use crate::actions::{ClearRecent, Open, OpenRecent, SelectView};
use crate::views::{Counts, View};

pub struct SidebarProps<'a> {
    /// The open file's name; `None` in the empty state.
    pub file_name: Option<&'a str>,
    pub recent: &'a [PathBuf],
    /// The views and their counts; `None` without an open file.
    pub counts: Option<&'a Counts>,
    pub view: &'a View,
    pub today: TodoDate,
}

pub fn sidebar(props: SidebarProps, cx: &App) -> impl IntoElement {
    let nav = props.counts.map(|counts| {
        let fixed = [
            (View::Inbox, IconName::Inbox, None),
            (View::Today, IconName::Sun, Some(style::palette(cx).gold)),
            (
                View::Upcoming,
                IconName::Calendar,
                Some(style::palette(cx).dusk),
            ),
            (
                View::Completed,
                IconName::CircleCheck,
                Some(style::palette(cx).tag),
            ),
        ];
        let mut nav = style::nav_list();
        for (view, icon, color) in fixed {
            let symbol = Icon::new(icon)
                .with_size(style::NAV_ICON)
                .text_color(color.unwrap_or(style::icon_color(cx)));
            nav = nav.child(nav_item(
                view,
                symbol.into_any_element(),
                counts,
                props.view,
                cx,
            ));
        }
        let groups = [
            (
                "Projects",
                "+",
                &counts.projects,
                View::Project as fn(String) -> View,
            ),
            (
                "Contexts",
                "@",
                &counts.contexts,
                View::Context as fn(String) -> View,
            ),
        ];
        for (heading, glyph, names, view) in groups {
            if names.is_empty() {
                continue;
            }
            nav = nav.child(style::nav_heading(cx).child(heading));
            for (name, _) in names {
                let symbol = div().text_color(style::icon_color(cx)).child(glyph);
                let item = nav_item(
                    view(name.clone()),
                    symbol.into_any_element(),
                    counts,
                    props.view,
                    cx,
                );
                nav = nav.child(item);
            }
        }
        nav
    });
    style::sidebar()
        .child(drag_strip())
        .child(file_switcher(props.file_name, props.recent, cx))
        .child(nav.unwrap_or_else(|| v_flex().id("views").flex_1()))
        .child(style::sidebar_footer(cx).child(date_line(props.today)))
}

/// The strip above the file switcher, beside the traffic lights, moves the window.
fn drag_strip() -> impl IntoElement {
    style::title_strip()
        .id("drag")
        .window_control_area(WindowControlArea::Drag)
        .on_mouse_down(MouseButton::Left, |event, window, _| {
            if event.click_count == 2 {
                window.titlebar_double_click();
            } else {
                window.start_window_move();
            }
        })
}

fn file_switcher(name: Option<&str>, recent: &[PathBuf], cx: &App) -> impl IntoElement {
    let p = style::palette(cx);
    let recent = recent.to_vec();
    let label = style::file_switcher(cx)
        .child(
            Icon::new(IconName::FileText)
                .with_size(style::FILE_ICON)
                .text_color(p.accent),
        )
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .text_ellipsis()
                .child(name.unwrap_or("No file").to_owned()),
        )
        .child(
            Icon::new(IconName::ChevronDown)
                .with_size(style::SMALL_ICON)
                .text_color(p.muted),
        );
    Button::new("file-switcher")
        .ghost()
        .w_full()
        .h_auto()
        .p_0()
        .child(label)
        .dropdown_menu(move |menu, _, _| {
            let mut menu = menu.menu("Open…", Box::new(Open)).separator();
            if !recent.is_empty() {
                menu = menu.label("Open Recent");
            }
            for path in &recent {
                let open = OpenRecent { path: path.clone() };
                menu = menu.menu(path.display().to_string(), Box::new(open));
            }
            menu.separator().menu("Clear Recent", Box::new(ClearRecent))
        })
}

fn nav_item(
    view: View,
    symbol: AnyElement,
    counts: &Counts,
    shown: &View,
    cx: &App,
) -> impl IntoElement {
    let active = view == *shown;
    let count = counts.get(&view);
    let id = SharedString::from(format!("view-{view:?}"));
    style::nav_item(id, active, cx)
        .child(style::nav_symbol().child(symbol))
        .child(
            div()
                .flex_1()
                .min_w_0()
                .overflow_hidden()
                .text_ellipsis()
                .child(view.title()),
        )
        .child(style::nav_count(active, cx).child(count.to_string()))
        .on_click(move |_, window, cx| {
            let select = SelectView { view: view.clone() };
            window.dispatch_action(Box::new(select), cx);
        })
}

/// "Saturday, Dec 19".
fn date_line(today: TodoDate) -> String {
    today
        .as_str()
        .parse::<jiff::civil::Date>()
        .map(|date| date.strftime("%A, %b %-d").to_string())
        .unwrap_or_default()
}

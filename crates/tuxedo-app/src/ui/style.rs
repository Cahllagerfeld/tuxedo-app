//! Every visual decision of the Postmark design: the light and dark palette, the type scale,
//! sizes and spacing. The other `ui` modules build structure and take their look from here.

use gpui_kit::base::{h_flex, v_flex};
use gpui_kit::component::ActiveTheme;
use gpui_kit::*;

mod palette;
mod rows;

pub use palette::{palette, sync_theme};
pub use rows::*;

// Sizes on the design's 4 px grid.
pub const SIDEBAR_WIDTH: Pixels = px(220.);
/// The sheet's inset from the window's top, right and bottom edges.
const INSET: Pixels = px(8.);
/// The sheet's horizontal page margin.
const GUTTER: Pixels = px(40.);
/// Every list row has this height, so the list lays rows out without measuring each one.
pub const ROW_HEIGHT: Pixels = px(40.);
/// Where the traffic lights sit on the frame.
pub const TRAFFIC_LIGHTS: Point<Pixels> = Point {
    x: px(20.),
    y: px(18.),
};
/// The draggable strip at the top of the sidebar, above the file switcher.
const TITLE_STRIP: Pixels = px(48.);
const PRIORITY_COLUMN: Pixels = px(12.);
const CHECKBOX: Pixels = px(17.);
/// The window's opening and minimum sizes.
pub const WINDOW_SIZE: Size<Pixels> = Size {
    width: px(1040.),
    height: px(760.),
};
pub const MIN_WINDOW_SIZE: Size<Pixels> = Size {
    width: px(640.),
    height: px(420.),
};
/// The file icon in the sidebar's switcher.
pub const FILE_ICON: Pixels = px(20.);

// The type scale.
const TITLE_SIZE: Pixels = px(31.);
const ROW_TEXT: Pixels = px(15.);
const SIDEBAR_TEXT: Pixels = px(14.);
const DETAIL_TEXT: Pixels = px(13.);
const SMALL_TEXT: Pixels = px(12.);

/// The window: the frame color, the ink and the system font.
pub fn window(root: Stateful<Div>, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    root.size_full()
        .relative()
        .flex()
        .bg(p.frame)
        .text_color(p.ink)
        .font_family(cx.theme().font_family.clone())
        .text_size(SIDEBAR_TEXT)
}

pub fn sidebar() -> Div {
    v_flex()
        .flex_none()
        .w(SIDEBAR_WIDTH)
        .h_full()
        .px(px(14.))
        .pb_2()
}

pub fn title_strip() -> Div {
    div().h(TITLE_STRIP).w_full().flex_none()
}

/// The strip along the top of the frame and the sheet, clear of the title and search field,
/// that moves the window.
pub fn top_strip() -> Div {
    div()
        .absolute()
        .top_0()
        .left(SIDEBAR_WIDTH)
        .right_0()
        .h(INSET + px(24.))
}

/// The box holding a draft that could not be saved because the file became unreadable.
pub fn lost_draft(cx: &App) -> Div {
    let p = palette(cx);
    v_flex()
        .items_start()
        .gap_2()
        .mt(px(16.))
        .p(px(12.))
        .max_w(px(520.))
        .rounded(px(8.))
        .border_1()
        .border_color(p.edge)
        .text_size(DETAIL_TEXT)
        .text_color(p.muted)
}

pub fn lost_draft_text(cx: &App) -> Div {
    div()
        .font_family(mono_font(cx))
        .text_size(MONO_SIZE)
        .text_color(palette(cx).ink)
}

/// The file switcher at the top of the sidebar.
pub fn file_switcher(cx: &App) -> Div {
    let p = palette(cx);
    h_flex()
        .w_full()
        .gap(px(9.))
        .px_2()
        .py(px(5.))
        .rounded(px(6.))
        .text_size(ROW_TEXT)
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(p.ink)
        .hover(move |style| style.bg(p.hover))
}

/// One sidebar entry; `active` for the shown view.
pub fn nav_item(id: impl Into<ElementId>, active: bool, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    let item = h_flex()
        .id(id)
        .flex_none()
        .h(px(34.))
        .px(px(12.))
        .gap(px(11.))
        .rounded(px(8.))
        .text_size(SIDEBAR_TEXT);
    if active {
        item.bg(p.selection)
            .text_color(p.accent)
            .font_weight(FontWeight(610.))
    } else {
        item.text_color(p.ink).hover(move |style| style.bg(p.hover))
    }
}

pub fn nav_count(active: bool, cx: &App) -> Div {
    let p = palette(cx);
    div()
        .ml_auto()
        .text_size(SMALL_TEXT)
        .text_color(if active { p.accent } else { p.muted })
}

pub fn nav_heading(cx: &App) -> Div {
    div()
        .flex_none()
        .mt(px(22.))
        .mb(px(6.))
        .mx(px(12.))
        .text_size(SMALL_TEXT)
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(palette(cx).soft)
}

/// A sidebar entry's 16 px icon, or its `+`/`@` glyph.
pub fn nav_symbol() -> Div {
    h_flex().w(px(18.)).flex_none().justify_center()
}

pub fn sidebar_footer(cx: &App) -> Div {
    let p = palette(cx);
    div()
        .flex_none()
        .pt(px(10.))
        .pl(px(6.))
        .border_t_1()
        .border_color(p.edge)
        .text_size(SMALL_TEXT)
        .text_color(p.muted)
}

/// The inset sheet.
pub fn sheet(cx: &App) -> Div {
    let p = palette(cx);
    v_flex()
        .flex_1()
        .min_w_0()
        .my(INSET)
        .mr(INSET)
        .bg(p.paper)
        .border_1()
        .border_color(p.edge)
        .rounded(px(10.))
        .overflow_hidden()
}

pub fn heading() -> Div {
    h_flex()
        .flex_none()
        .justify_between()
        .gap_4()
        .px(GUTTER)
        .pt(px(32.))
        .pb(px(22.))
}

pub fn title() -> Div {
    div()
        .min_w_0()
        .overflow_hidden()
        .whitespace_nowrap()
        .text_ellipsis()
        .text_size(TITLE_SIZE)
        .font_weight(FontWeight(690.))
}

/// The search field's frame; `invalid` while the Query cannot be applied.
pub fn search(focused: bool, invalid: bool, cx: &App) -> Div {
    let p = palette(cx);
    let frame = h_flex()
        .flex_none()
        .w(px(240.))
        .h(px(32.))
        .gap(px(7.))
        .pl(px(10.))
        .pr(px(8.))
        .rounded(px(8.))
        .border_1()
        .text_size(DETAIL_TEXT)
        .text_color(p.muted);
    match (invalid, focused) {
        (true, _) => frame.bg(p.paper).border_color(p.late),
        (false, true) => frame.bg(p.paper).border_color(p.focus),
        (false, false) => frame.bg(p.hover).border_color(transparent_black()),
    }
}

/// The "New item…" row.
pub fn add_row(focused: bool, cx: &App) -> Div {
    let p = palette(cx);
    h_flex()
        .flex_none()
        .h(px(42.))
        .mx(GUTTER - px(14.))
        .mb(px(12.))
        .px(px(13.))
        .gap(px(12.))
        .rounded(px(9.))
        .border_1()
        .text_size(ROW_TEXT)
        .bg(if focused { p.paper } else { p.hover })
        .border_color(if focused { p.focus } else { p.rule })
}

/// A shortcut hint such as ⌘N.
pub fn hint(cx: &App) -> Div {
    div()
        .flex_none()
        .text_size(SMALL_TEXT)
        .text_color(palette(cx).muted)
}

/// The list's padding inside the sheet.
pub fn list_area() -> Div {
    v_flex()
        .flex_1()
        .min_h_0()
        .w_full()
        .px(GUTTER - px(14.))
        .pb_2()
}

/// An empty state's centered message inside the sheet.
pub fn empty_state(cx: &App) -> Div {
    v_flex()
        .w_full()
        .items_center()
        .gap_3()
        .py(px(32.))
        .text_size(SIDEBAR_TEXT)
        .text_color(palette(cx).muted)
}

/// The empty states' call to action, filled with the accent.
pub fn primary_button(id: &'static str, cx: &App) -> Stateful<Div> {
    let p = palette(cx);
    div()
        .id(id)
        .h(px(32.))
        .px(px(14.))
        .flex()
        .items_center()
        .rounded(px(8.))
        .bg(p.accent)
        .text_color(p.paper)
        .text_size(DETAIL_TEXT)
        .font_weight(FontWeight::MEDIUM)
        .cursor_pointer()
        .hover(move |s| s.bg(p.focus))
}

/// The explanation under an empty state's title.
pub fn empty_reason() -> Div {
    div().max_w(px(420.)).text_center()
}

/// The scrolling list of views below the file switcher.
pub fn nav_list() -> Stateful<Div> {
    v_flex()
        .id("views")
        .flex_1()
        .min_h_0()
        .mt(px(14.))
        .overflow_y_scroll()
}

pub fn empty_title(cx: &App) -> Div {
    div()
        .text_size(px(17.))
        .font_weight(FontWeight::SEMIBOLD)
        .text_color(palette(cx).ink)
}

/// The notice line at the bottom of the sheet.
pub fn notice(cx: &App) -> Div {
    let p = palette(cx);
    h_flex()
        .flex_none()
        .h(px(34.))
        .px(GUTTER)
        .border_t_1()
        .border_color(p.rule)
        .text_size(DETAIL_TEXT)
        .text_color(p.muted)
}

pub fn icon_color(cx: &App) -> Hsla {
    palette(cx).muted
}

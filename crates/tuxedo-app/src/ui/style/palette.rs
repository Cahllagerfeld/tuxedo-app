//! The Postmark palette for light and dark, and the gpui-kit theme pointed at it.

use gpui_kit::component::{ActiveTheme, Theme};
use gpui_kit::*;

/// The design's colors for one appearance.
#[derive(Clone, Copy)]
pub struct Palette {
    /// The window frame around the sheet, behind the sidebar.
    pub frame: Hsla,
    /// The sheet holding the list.
    pub paper: Hsla,
    pub ink: Hsla,
    pub edge: Hsla,
    pub rule: Hsla,
    pub soft: Hsla,
    pub muted: Hsla,
    /// `+Project` names.
    pub tag: Hsla,
    pub accent: Hsla,
    pub focus: Hsla,
    pub selection: Hsla,
    pub hover: Hsla,
    pub late: Hsla,
    pub gold: Hsla,
    /// The checkbox outline.
    pub check_box: Hsla,
    /// The Upcoming icon.
    pub dusk: Hsla,
}

const LIGHT: [u32; 16] = [
    0xf5f3ed, 0xfffefa, 0x282d2a, 0xe0ded6, 0xeae8e0, 0x918f85, 0x746f65, 0x557b70, 0x23705d,
    0x589683, 0xdfede5, 0x000000, 0xbe533b, 0xab761e, 0xb1b5ab, 0x7b86ac,
];
const DARK: [u32; 16] = [
    0x202320, 0x292c29, 0xf1eee5, 0x393e38, 0x40443e, 0x9b9e95, 0xb3b4a9, 0x93b7ab, 0x95d8bc,
    0x6cb099, 0x30493e, 0x000000, 0xf28e78, 0xe7bc70, 0x5d625a, 0x9aa4c8,
];

impl Palette {
    fn from(colors: [u32; 16], hover: Hsla) -> Self {
        let c = |i: usize| rgb(colors[i]).into();
        Self {
            frame: c(0),
            paper: c(1),
            ink: c(2),
            edge: c(3),
            rule: c(4),
            soft: c(5),
            muted: c(6),
            tag: c(7),
            accent: c(8),
            focus: c(9),
            selection: c(10),
            hover,
            late: c(12),
            gold: c(13),
            check_box: c(14),
            dusk: c(15),
        }
    }
}

/// The palette for the current (system) appearance.
pub fn palette(cx: &App) -> Palette {
    if cx.theme().is_dark() {
        Palette::from(DARK, rgba(0xffffff08).into())
    } else {
        Palette::from(LIGHT, rgba(0x8477540e).into())
    }
}

/// Follows the system appearance and points gpui-kit's components (text fields, menus) at the
/// palette.
pub fn sync_theme(window: Option<&mut Window>, cx: &mut App) {
    Theme::sync_system_appearance(window, cx);
    let p = palette(cx);
    let theme = Theme::global_mut(cx);
    theme.background = p.paper;
    theme.foreground = p.ink;
    theme.muted_foreground = p.soft;
    theme.caret = p.accent;
    theme.border = p.edge;
    theme.input = p.edge;
    theme.ring = p.focus;
    theme.popover = p.paper;
    theme.popover_foreground = p.ink;
    theme.accent = p.selection;
    theme.accent_foreground = p.accent;
    theme.selection = p.selection;
}
